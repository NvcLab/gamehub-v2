use std::cmp::Ordering;
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;

use chrono::{DateTime, NaiveDate, Utc};
use fred::clients::Client as ValkeyClient;
use fred::prelude::LuaInterface;
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_runs::DeviceType;
use crate::modules::catalog::manifest::ModeSortOrder;
use crate::modules::leaderboards::dto::{LeaderboardDeviceFilter, LeaderboardPeriod};
use crate::modules::leaderboards::keys::{
    DAILY_LEADERBOARD_TTL_SECS, WEEKLY_LEADERBOARD_TTL_SECS, leaderboard_key,
};

const WARMUP_BATCH_CHUNK_SIZE: usize = 500;

/// Atomic Lua script that records a verified run across all 6 ZSET buckets
/// (`{device}` + `all` across `all_time`, `weekly`, and `daily`) using `GT` (`desc`) or
/// `LT` (`asc`) monotonicity, sets period TTLs, and returns exact 1-based rank + `ZCARD` +
/// best score on the primary `all:all_time` ZSET.
const RECORD_SCORE_LUA: &str = r"
local score = tonumber(ARGV[1])
local member = ARGV[2]
local mode_flag = ARGV[3]
local weekly_ttl = tonumber(ARGV[4])
local daily_ttl = tonumber(ARGV[5])
local is_desc = (ARGV[6] == 'desc')

redis.call('ZADD', KEYS[1], mode_flag, score, member)
redis.call('ZADD', KEYS[2], mode_flag, score, member)
redis.call('ZADD', KEYS[3], mode_flag, score, member)
redis.call('EXPIRE', KEYS[3], weekly_ttl)
redis.call('ZADD', KEYS[4], mode_flag, score, member)
redis.call('EXPIRE', KEYS[4], weekly_ttl)
redis.call('ZADD', KEYS[5], mode_flag, score, member)
redis.call('EXPIRE', KEYS[5], daily_ttl)
redis.call('ZADD', KEYS[6], mode_flag, score, member)
redis.call('EXPIRE', KEYS[6], daily_ttl)

local rank
if is_desc then
  rank = redis.call('ZREVRANK', KEYS[2], member)
else
  rank = redis.call('ZRANK', KEYS[2], member)
end
local total = redis.call('ZCARD', KEYS[2])
local best_score = redis.call('ZSCORE', KEYS[2], member)
if rank == false or rank == nil or best_score == false or best_score == nil then
  return { '-1', tostring(total), tostring(score) }
end
return { tostring(rank + 1), tostring(total), tostring(best_score) }
";

/// Atomic batched `ZADD ... GT/LT` Lua script used during idempotent cold-start warmups.
const BATCH_UPSERT_LUA: &str = r"
local mode_flag = ARGV[1]
local ttl = tonumber(ARGV[2])
local count = 0
for i = 3, #ARGV, 2 do
  local score = tonumber(ARGV[i])
  local member = ARGV[i + 1]
  redis.call('ZADD', KEYS[1], mode_flag, score, member)
  count = count + 1
end
if ttl and ttl > 0 then
  redis.call('EXPIRE', KEYS[1], ttl)
end
return count
";

/// Atomic 1-RTT top-N reader using `ZREVRANGE` (`desc`) or `ZRANGE` (`asc`) + `ZCARD`.
const TOP_ENTRIES_LUA: &str = r"
local is_desc = (ARGV[1] == 'desc')
local stop = tonumber(ARGV[2])
local total = redis.call('ZCARD', KEYS[1])
if total == 0 or stop < 0 then
  return { tostring(total) }
end
local raw
if is_desc then
  raw = redis.call('ZREVRANGE', KEYS[1], 0, stop, 'WITHSCORES')
else
  raw = redis.call('ZRANGE', KEYS[1], 0, stop, 'WITHSCORES')
end
local out = { tostring(total) }
for i = 1, #raw do
  out[#out + 1] = raw[i]
end
return out
";

/// Atomic 1-RTT `around_me` reader fetching `±radius` neighbors around a member's exact rank.
const AROUND_MEMBER_LUA: &str = r"
local is_desc = (ARGV[1] == 'desc')
local member = ARGV[2]
local radius = tonumber(ARGV[3])
local total = redis.call('ZCARD', KEYS[1])
local idx
if is_desc then
  idx = redis.call('ZREVRANK', KEYS[1], member)
else
  idx = redis.call('ZRANK', KEYS[1], member)
end
if idx == false or idx == nil then
  return { tostring(total), '-1' }
end
local start_idx = idx - radius
if start_idx < 0 then
  start_idx = 0
end
local stop_idx = idx + radius
local raw
if is_desc then
  raw = redis.call('ZREVRANGE', KEYS[1], start_idx, stop_idx, 'WITHSCORES')
else
  raw = redis.call('ZRANGE', KEYS[1], start_idx, stop_idx, 'WITHSCORES')
end
local out = { tostring(total), tostring(start_idx) }
for i = 1, #raw do
  out[#out + 1] = raw[i]
end
return out
";

/// Atomic 1-RTT reader returning exact 1-based rank, `ZCARD`, and score for a single member.
const MEMBER_RANK_LUA: &str = r"
local is_desc = (ARGV[1] == 'desc')
local member = ARGV[2]
local total = redis.call('ZCARD', KEYS[1])
local idx
if is_desc then
  idx = redis.call('ZREVRANK', KEYS[1], member)
else
  idx = redis.call('ZRANK', KEYS[1], member)
end
if idx == false or idx == nil then
  return { tostring(total) }
end
local score = redis.call('ZSCORE', KEYS[1], member)
if score == false or score == nil then
  return { tostring(total) }
end
return { tostring(total), tostring(idx + 1), tostring(score) }
";

/// Atomic 1-RTT reader fetching exact ranks and scores for a set of members (used by `scope=friends`).
const MEMBERS_SCORES_LUA: &str = r"
local is_desc = (ARGV[1] == 'desc')
local total = redis.call('ZCARD', KEYS[1])
local out = { tostring(total) }
for i = 2, #ARGV do
  local member = ARGV[i]
  local score = redis.call('ZSCORE', KEYS[1], member)
  if score ~= false and score ~= nil then
    local idx
    if is_desc then
      idx = redis.call('ZREVRANK', KEYS[1], member)
    else
      idx = redis.call('ZRANK', KEYS[1], member)
    end
    if idx ~= false and idx ~= nil then
      out[#out + 1] = member
      out[#out + 1] = tostring(idx + 1)
      out[#out + 1] = tostring(score)
    end
  end
end
return out
";

/// Boxed future alias for dyn-compatible async leaderboard store & repository methods.
pub type LeaderboardFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Parameters for recording a verified run into the leaderboard ZSET buckets.
#[derive(Debug, Clone)]
pub struct RecordScoreParams {
    pub game_slug: String,
    pub mode_id: String,
    pub season_id: i32,
    pub device_type: DeviceType,
    pub user_id: Uuid,
    pub score: i64,
    pub sort_order: ModeSortOrder,
    pub recorded_at: DateTime<Utc>,
    pub daily_date: Option<NaiveDate>,
}

/// Exact standing snapshot for a single player on a leaderboard ZSET.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RankSnapshot {
    pub rank: u64,
    pub total_players: u64,
    pub score: i64,
}

/// Raw ranked member returned by a [`LeaderboardStore`] read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RankedMember {
    pub user_id: Uuid,
    pub rank: u64,
    pub score: i64,
}

/// Ranked leaderboard slice paired with total player cardinality (`ZCARD`).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct BoardSlice {
    pub entries: Vec<RankedMember>,
    pub total_players: u64,
}

/// `O(log N)` Sorted Set store powering `GameHub` leaderboards.
pub trait LeaderboardStore: Send + Sync {
    /// Records a verified run across `{device}` and `all` ZSETs for `all_time`, `weekly`, and
    /// `daily` buckets while enforcing `GT` (`desc`) / `LT` (`asc`) score monotonicity.
    fn record_verified_score(
        &self,
        params: RecordScoreParams,
    ) -> LeaderboardFuture<'_, RankSnapshot>;

    /// Idempotently upserts a batch of `(user_id, score)` entries into a single ZSET key with
    /// `GT`/`LT` monotonicity and optional TTL (used by cold-start warmup).
    fn upsert_key_scores(
        &self,
        key: String,
        entries: Vec<(Uuid, i64)>,
        sort_order: ModeSortOrder,
        ttl_secs: Option<i64>,
    ) -> LeaderboardFuture<'_, usize>;

    /// Reads the top `limit` entries ordered by `sort_order`.
    fn top_entries<'a>(
        &'a self,
        key: &'a str,
        sort_order: ModeSortOrder,
        limit: usize,
    ) -> LeaderboardFuture<'a, BoardSlice>;

    /// Reads `±radius` neighbors centered around `user_id`'s exact rank.
    fn around_member<'a>(
        &'a self,
        key: &'a str,
        user_id: Uuid,
        sort_order: ModeSortOrder,
        radius: usize,
    ) -> LeaderboardFuture<'a, BoardSlice>;

    /// Reads exact 1-based rank, total player count, and best score for `user_id`.
    fn member_rank<'a>(
        &'a self,
        key: &'a str,
        user_id: Uuid,
        sort_order: ModeSortOrder,
    ) -> LeaderboardFuture<'a, Option<RankSnapshot>>;

    /// Reads exact ranks and scores for a subset of `user_ids` (used by `scope=friends`),
    /// sorted best-to-worst.
    fn members_scores<'a>(
        &'a self,
        key: &'a str,
        user_ids: &'a [Uuid],
        sort_order: ModeSortOrder,
    ) -> LeaderboardFuture<'a, BoardSlice>;
}

const fn sort_order_flag(sort_order: ModeSortOrder) -> &'static str {
    match sort_order {
        ModeSortOrder::Desc => "GT",
        ModeSortOrder::Asc => "LT",
    }
}

const fn sort_order_tag(sort_order: ModeSortOrder) -> &'static str {
    match sort_order {
        ModeSortOrder::Desc => "desc",
        ModeSortOrder::Asc => "asc",
    }
}

#[allow(clippy::cast_possible_truncation)]
fn parse_zset_score(raw: &str) -> Result<i64, AppError> {
    if let Ok(int_val) = raw.parse::<i64>() {
        return Ok(int_val);
    }
    let float_val = raw.parse::<f64>().map_err(|err| {
        tracing::error!(error = %err, raw_score = %raw, "invalid ZSET score string from Valkey");
        AppError::internal("Corrupted leaderboard score")
    })?;
    if !float_val.is_finite() {
        return Err(AppError::internal("Corrupted non-finite leaderboard score"));
    }
    Ok(float_val.round() as i64)
}

fn parse_u64(raw: &str, field: &str) -> Result<u64, AppError> {
    raw.parse::<u64>().map_err(|err| {
        tracing::error!(error = %err, field = %field, value = %raw, "invalid unsigned integer from Valkey");
        AppError::internal("Corrupted leaderboard metadata")
    })
}

fn parse_member_uuid(raw: &str) -> Result<Uuid, AppError> {
    Uuid::parse_str(raw).map_err(|err| {
        tracing::error!(error = %err, member = %raw, "invalid UUID member in leaderboard ZSET");
        AppError::internal("Corrupted leaderboard member")
    })
}

/// Production [`LeaderboardStore`] backed by `Valkey` 9 Sorted Sets and atomic Lua scripts.
#[derive(Clone)]
pub struct ValkeyLeaderboardStore {
    valkey: ValkeyClient,
}

impl ValkeyLeaderboardStore {
    pub const fn new(valkey: ValkeyClient) -> Self {
        Self { valkey }
    }
}

impl LeaderboardStore for ValkeyLeaderboardStore {
    fn record_verified_score(
        &self,
        params: RecordScoreParams,
    ) -> LeaderboardFuture<'_, RankSnapshot> {
        Box::pin(async move {
            let device_filter = LeaderboardDeviceFilter::from(params.device_type);
            let week_date = params.recorded_at.date_naive();
            let day_date = params.daily_date.unwrap_or(week_date);

            let keys = vec![
                leaderboard_key(
                    &params.game_slug,
                    &params.mode_id,
                    params.season_id,
                    device_filter,
                    LeaderboardPeriod::AllTime,
                    week_date,
                ),
                leaderboard_key(
                    &params.game_slug,
                    &params.mode_id,
                    params.season_id,
                    LeaderboardDeviceFilter::All,
                    LeaderboardPeriod::AllTime,
                    week_date,
                ),
                leaderboard_key(
                    &params.game_slug,
                    &params.mode_id,
                    params.season_id,
                    device_filter,
                    LeaderboardPeriod::Weekly,
                    week_date,
                ),
                leaderboard_key(
                    &params.game_slug,
                    &params.mode_id,
                    params.season_id,
                    LeaderboardDeviceFilter::All,
                    LeaderboardPeriod::Weekly,
                    week_date,
                ),
                leaderboard_key(
                    &params.game_slug,
                    &params.mode_id,
                    params.season_id,
                    device_filter,
                    LeaderboardPeriod::Daily,
                    day_date,
                ),
                leaderboard_key(
                    &params.game_slug,
                    &params.mode_id,
                    params.season_id,
                    LeaderboardDeviceFilter::All,
                    LeaderboardPeriod::Daily,
                    day_date,
                ),
            ];

            let args = vec![
                params.score.to_string(),
                params.user_id.to_string(),
                sort_order_flag(params.sort_order).to_owned(),
                WEEKLY_LEADERBOARD_TTL_SECS.to_string(),
                DAILY_LEADERBOARD_TTL_SECS.to_string(),
                sort_order_tag(params.sort_order).to_owned(),
            ];

            let raw: Vec<String> = self
                .valkey
                .eval(RECORD_SCORE_LUA, keys, args)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to record leaderboard score in Valkey");
                    AppError::service_unavailable("Leaderboard store temporarily unavailable")
                })?;

            if raw.len() < 3 {
                return Err(AppError::internal("Unexpected Valkey leaderboard response"));
            }

            let rank = parse_u64(&raw[0], "rank")?;
            let total_players = parse_u64(&raw[1], "total_players")?;
            let best_score = parse_zset_score(&raw[2])?;

            Ok(RankSnapshot {
                rank,
                total_players,
                score: best_score,
            })
        })
    }

    fn upsert_key_scores(
        &self,
        key: String,
        entries: Vec<(Uuid, i64)>,
        sort_order: ModeSortOrder,
        ttl_secs: Option<i64>,
    ) -> LeaderboardFuture<'_, usize> {
        Box::pin(async move {
            if entries.is_empty() {
                return Ok(0);
            }

            let flag = sort_order_flag(sort_order).to_owned();
            let ttl_arg = ttl_secs.unwrap_or(0).to_string();
            let mut total_written = 0_usize;

            for chunk in entries.chunks(WARMUP_BATCH_CHUNK_SIZE) {
                let mut args = Vec::with_capacity(2 + chunk.len() * 2);
                args.push(flag.clone());
                args.push(ttl_arg.clone());
                for (user_id, score) in chunk {
                    args.push(score.to_string());
                    args.push(user_id.to_string());
                }

                let written: i64 = self
                    .valkey
                    .eval(BATCH_UPSERT_LUA, vec![key.clone()], args)
                    .await
                    .map_err(|err| {
                        tracing::error!(error = %err, key = %key, "failed to warm leaderboard ZSET");
                        AppError::service_unavailable("Leaderboard store temporarily unavailable")
                    })?;

                total_written += usize::try_from(written.max(0)).unwrap_or(0);
            }

            Ok(total_written)
        })
    }

    fn top_entries<'a>(
        &'a self,
        key: &'a str,
        sort_order: ModeSortOrder,
        limit: usize,
    ) -> LeaderboardFuture<'a, BoardSlice> {
        let key_owned = key.to_owned();
        Box::pin(async move {
            let stop = i64::try_from(limit).unwrap_or(100) - 1;
            let raw: Vec<String> = self
                .valkey
                .eval(
                    TOP_ENTRIES_LUA,
                    vec![key_owned],
                    vec![sort_order_tag(sort_order).to_owned(), stop.to_string()],
                )
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to read top leaderboard entries");
                    AppError::service_unavailable("Leaderboard store temporarily unavailable")
                })?;

            let Some(total_raw) = raw.first() else {
                return Ok(BoardSlice::default());
            };
            let total_players = parse_u64(total_raw, "total_players")?;
            let (pairs, _) = raw[1..].as_chunks::<2>();
            let mut entries = Vec::with_capacity(pairs.len());

            for (offset, pair) in pairs.iter().enumerate() {
                let user_id = parse_member_uuid(&pair[0])?;
                let score = parse_zset_score(&pair[1])?;
                let rank = u64::try_from(offset).unwrap_or(u64::MAX).saturating_add(1);
                entries.push(RankedMember {
                    user_id,
                    rank,
                    score,
                });
            }

            Ok(BoardSlice {
                entries,
                total_players,
            })
        })
    }

    fn around_member<'a>(
        &'a self,
        key: &'a str,
        user_id: Uuid,
        sort_order: ModeSortOrder,
        radius: usize,
    ) -> LeaderboardFuture<'a, BoardSlice> {
        let key_owned = key.to_owned();
        Box::pin(async move {
            let raw: Vec<String> = self
                .valkey
                .eval(
                    AROUND_MEMBER_LUA,
                    vec![key_owned],
                    vec![
                        sort_order_tag(sort_order).to_owned(),
                        user_id.to_string(),
                        radius.to_string(),
                    ],
                )
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to read around_me leaderboard entries");
                    AppError::service_unavailable("Leaderboard store temporarily unavailable")
                })?;

            if raw.len() < 2 {
                return Ok(BoardSlice::default());
            }

            let total_players = parse_u64(&raw[0], "total_players")?;
            let start_idx_signed = raw[1].parse::<i64>().unwrap_or(-1);
            if start_idx_signed < 0 {
                return Ok(BoardSlice {
                    entries: Vec::new(),
                    total_players,
                });
            }
            let start_idx = u64::try_from(start_idx_signed).unwrap_or(0);
            let (pairs, _) = raw[2..].as_chunks::<2>();
            let mut entries = Vec::with_capacity(pairs.len());

            for (offset, pair) in pairs.iter().enumerate() {
                let member_id = parse_member_uuid(&pair[0])?;
                let score = parse_zset_score(&pair[1])?;
                let rank = start_idx
                    .saturating_add(u64::try_from(offset).unwrap_or(u64::MAX))
                    .saturating_add(1);
                entries.push(RankedMember {
                    user_id: member_id,
                    rank,
                    score,
                });
            }

            Ok(BoardSlice {
                entries,
                total_players,
            })
        })
    }

    fn member_rank<'a>(
        &'a self,
        key: &'a str,
        user_id: Uuid,
        sort_order: ModeSortOrder,
    ) -> LeaderboardFuture<'a, Option<RankSnapshot>> {
        let key_owned = key.to_owned();
        Box::pin(async move {
            let raw: Vec<String> = self
                .valkey
                .eval(
                    MEMBER_RANK_LUA,
                    vec![key_owned],
                    vec![sort_order_tag(sort_order).to_owned(), user_id.to_string()],
                )
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to read member rank from Valkey");
                    AppError::service_unavailable("Leaderboard store temporarily unavailable")
                })?;

            if raw.len() < 3 {
                return Ok(None);
            }

            let total_players = parse_u64(&raw[0], "total_players")?;
            let rank = parse_u64(&raw[1], "rank")?;
            let score = parse_zset_score(&raw[2])?;

            Ok(Some(RankSnapshot {
                rank,
                total_players,
                score,
            }))
        })
    }

    fn members_scores<'a>(
        &'a self,
        key: &'a str,
        user_ids: &'a [Uuid],
        sort_order: ModeSortOrder,
    ) -> LeaderboardFuture<'a, BoardSlice> {
        let key_owned = key.to_owned();
        let ids: Vec<Uuid> = user_ids.to_vec();
        Box::pin(async move {
            let mut args = Vec::with_capacity(1 + ids.len());
            args.push(sort_order_tag(sort_order).to_owned());
            for id in &ids {
                args.push(id.to_string());
            }

            let raw: Vec<String> = self
                .valkey
                .eval(MEMBERS_SCORES_LUA, vec![key_owned], args)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to read friends leaderboard entries");
                    AppError::service_unavailable("Leaderboard store temporarily unavailable")
                })?;

            let Some(total_raw) = raw.first() else {
                return Ok(BoardSlice::default());
            };
            let total_players = parse_u64(total_raw, "total_players")?;
            let (triples, _) = raw[1..].as_chunks::<3>();
            let mut entries = Vec::with_capacity(triples.len());

            for chunk in triples {
                let member_id = parse_member_uuid(&chunk[0])?;
                let rank = parse_u64(&chunk[1], "rank")?;
                let score = parse_zset_score(&chunk[2])?;
                entries.push(RankedMember {
                    user_id: member_id,
                    rank,
                    score,
                });
            }

            entries.sort_by_key(|entry| (entry.rank, entry.user_id));

            Ok(BoardSlice {
                entries,
                total_players,
            })
        })
    }
}

/// Deterministic in-memory [`LeaderboardStore`] matching Valkey 9 `ZSET` monotonicity
/// (`GT`/`LT`) and tie-breaking rules, intended for fast router unit tests.
#[derive(Debug, Default)]
pub struct InMemoryLeaderboardStore {
    boards: Mutex<HashMap<String, HashMap<Uuid, i64>>>,
    ttls: Mutex<HashMap<String, i64>>,
}

impl InMemoryLeaderboardStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns the stored TTL for a key if set (useful for verifying period TTL behavior in tests).
    pub fn key_ttl(&self, key: &str) -> Option<i64> {
        self.ttls.lock().ok().and_then(|map| map.get(key).copied())
    }

    fn apply_monotonic_insert(
        board: &mut HashMap<Uuid, i64>,
        user_id: Uuid,
        score: i64,
        sort_order: ModeSortOrder,
    ) {
        match board.get(&user_id).copied() {
            None => {
                board.insert(user_id, score);
            }
            Some(existing) => {
                let improved = match sort_order {
                    ModeSortOrder::Desc => score > existing,
                    ModeSortOrder::Asc => score < existing,
                };
                if improved {
                    board.insert(user_id, score);
                }
            }
        }
    }

    fn sorted_members(board: &HashMap<Uuid, i64>, sort_order: ModeSortOrder) -> Vec<(Uuid, i64)> {
        let mut items: Vec<(Uuid, i64)> = board.iter().map(|(&id, &score)| (id, score)).collect();
        items.sort_by(|(id_a, score_a), (id_b, score_b)| match sort_order {
            ModeSortOrder::Desc => score_b
                .cmp(score_a)
                .then_with(|| id_b.to_string().cmp(&id_a.to_string())),
            ModeSortOrder::Asc => score_a
                .cmp(score_b)
                .then_with(|| id_a.to_string().cmp(&id_b.to_string())),
        });
        items
    }

    fn find_rank(sorted: &[(Uuid, i64)], user_id: Uuid) -> Option<(usize, i64)> {
        sorted
            .iter()
            .enumerate()
            .find_map(|(idx, &(id, score))| (id == user_id).then_some((idx, score)))
    }
}

fn record_key_specs(params: &RecordScoreParams) -> [(String, Option<i64>); 6] {
    let device_filter = LeaderboardDeviceFilter::from(params.device_type);
    let week_date = params.recorded_at.date_naive();
    let day_date = params.daily_date.unwrap_or(week_date);
    let key = |device, period, date| {
        leaderboard_key(
            &params.game_slug,
            &params.mode_id,
            params.season_id,
            device,
            period,
            date,
        )
    };

    [
        (
            key(device_filter, LeaderboardPeriod::AllTime, week_date),
            None,
        ),
        (
            key(
                LeaderboardDeviceFilter::All,
                LeaderboardPeriod::AllTime,
                week_date,
            ),
            None,
        ),
        (
            key(device_filter, LeaderboardPeriod::Weekly, week_date),
            Some(WEEKLY_LEADERBOARD_TTL_SECS),
        ),
        (
            key(
                LeaderboardDeviceFilter::All,
                LeaderboardPeriod::Weekly,
                week_date,
            ),
            Some(WEEKLY_LEADERBOARD_TTL_SECS),
        ),
        (
            key(device_filter, LeaderboardPeriod::Daily, day_date),
            Some(DAILY_LEADERBOARD_TTL_SECS),
        ),
        (
            key(
                LeaderboardDeviceFilter::All,
                LeaderboardPeriod::Daily,
                day_date,
            ),
            Some(DAILY_LEADERBOARD_TTL_SECS),
        ),
    ]
}

impl LeaderboardStore for InMemoryLeaderboardStore {
    fn record_verified_score(
        &self,
        params: RecordScoreParams,
    ) -> LeaderboardFuture<'_, RankSnapshot> {
        Box::pin(async move {
            let key_specs = record_key_specs(&params);

            let mut boards = self
                .boards
                .lock()
                .map_err(|_| AppError::internal("in-memory leaderboard lock poisoned"))?;
            let mut ttls = self
                .ttls
                .lock()
                .map_err(|_| AppError::internal("in-memory leaderboard ttl lock poisoned"))?;

            for (key, ttl) in &key_specs {
                let board = boards.entry(key.clone()).or_default();
                Self::apply_monotonic_insert(
                    board,
                    params.user_id,
                    params.score,
                    params.sort_order,
                );
                if let Some(ttl_secs) = ttl {
                    ttls.insert(key.clone(), *ttl_secs);
                }
            }

            let primary_key = &key_specs[1].0;
            let primary_board = boards
                .get(primary_key)
                .ok_or_else(|| AppError::internal("missing primary leaderboard board"))?;
            let sorted = Self::sorted_members(primary_board, params.sort_order);
            let total_players = u64::try_from(sorted.len()).unwrap_or(u64::MAX);
            let (idx, best_score) = Self::find_rank(&sorted, params.user_id)
                .ok_or_else(|| AppError::internal("recorded user missing from leaderboard"))?;

            Ok(RankSnapshot {
                rank: u64::try_from(idx).unwrap_or(u64::MAX).saturating_add(1),
                total_players,
                score: best_score,
            })
        })
    }

    fn upsert_key_scores(
        &self,
        key: String,
        entries: Vec<(Uuid, i64)>,
        sort_order: ModeSortOrder,
        ttl_secs: Option<i64>,
    ) -> LeaderboardFuture<'_, usize> {
        Box::pin(async move {
            let count = entries.len();
            let mut boards = self
                .boards
                .lock()
                .map_err(|_| AppError::internal("in-memory leaderboard lock poisoned"))?;
            let board = boards.entry(key.clone()).or_default();
            for (user_id, score) in entries {
                Self::apply_monotonic_insert(board, user_id, score, sort_order);
            }
            if let Some(ttl) = ttl_secs {
                let mut ttls = self
                    .ttls
                    .lock()
                    .map_err(|_| AppError::internal("in-memory leaderboard ttl lock poisoned"))?;
                ttls.insert(key, ttl);
            }
            Ok(count)
        })
    }

    fn top_entries<'a>(
        &'a self,
        key: &'a str,
        sort_order: ModeSortOrder,
        limit: usize,
    ) -> LeaderboardFuture<'a, BoardSlice> {
        let key_owned = key.to_owned();
        Box::pin(async move {
            let boards = self
                .boards
                .lock()
                .map_err(|_| AppError::internal("in-memory leaderboard lock poisoned"))?;
            let Some(board) = boards.get(&key_owned) else {
                return Ok(BoardSlice::default());
            };
            let sorted = Self::sorted_members(board, sort_order);
            let total_players = u64::try_from(sorted.len()).unwrap_or(u64::MAX);
            let entries = sorted
                .into_iter()
                .take(limit)
                .enumerate()
                .map(|(idx, (user_id, score))| RankedMember {
                    user_id,
                    rank: u64::try_from(idx).unwrap_or(u64::MAX).saturating_add(1),
                    score,
                })
                .collect();

            Ok(BoardSlice {
                entries,
                total_players,
            })
        })
    }

    fn around_member<'a>(
        &'a self,
        key: &'a str,
        user_id: Uuid,
        sort_order: ModeSortOrder,
        radius: usize,
    ) -> LeaderboardFuture<'a, BoardSlice> {
        let key_owned = key.to_owned();
        Box::pin(async move {
            let boards = self
                .boards
                .lock()
                .map_err(|_| AppError::internal("in-memory leaderboard lock poisoned"))?;
            let Some(board) = boards.get(&key_owned) else {
                return Ok(BoardSlice::default());
            };
            let sorted = Self::sorted_members(board, sort_order);
            let total_players = u64::try_from(sorted.len()).unwrap_or(u64::MAX);
            let Some((idx, _)) = Self::find_rank(&sorted, user_id) else {
                return Ok(BoardSlice {
                    entries: Vec::new(),
                    total_players,
                });
            };

            let start = idx.saturating_sub(radius);
            let end = (idx + radius + 1).min(sorted.len());
            let entries = sorted[start..end]
                .iter()
                .enumerate()
                .map(|(offset, &(member_id, score))| RankedMember {
                    user_id: member_id,
                    rank: u64::try_from(start + offset)
                        .unwrap_or(u64::MAX)
                        .saturating_add(1),
                    score,
                })
                .collect();

            Ok(BoardSlice {
                entries,
                total_players,
            })
        })
    }

    fn member_rank<'a>(
        &'a self,
        key: &'a str,
        user_id: Uuid,
        sort_order: ModeSortOrder,
    ) -> LeaderboardFuture<'a, Option<RankSnapshot>> {
        let key_owned = key.to_owned();
        Box::pin(async move {
            let boards = self
                .boards
                .lock()
                .map_err(|_| AppError::internal("in-memory leaderboard lock poisoned"))?;
            let Some(board) = boards.get(&key_owned) else {
                return Ok(None);
            };
            let sorted = Self::sorted_members(board, sort_order);
            let total_players = u64::try_from(sorted.len()).unwrap_or(u64::MAX);
            let Some((idx, score)) = Self::find_rank(&sorted, user_id) else {
                return Ok(None);
            };
            Ok(Some(RankSnapshot {
                rank: u64::try_from(idx).unwrap_or(u64::MAX).saturating_add(1),
                total_players,
                score,
            }))
        })
    }

    fn members_scores<'a>(
        &'a self,
        key: &'a str,
        user_ids: &'a [Uuid],
        sort_order: ModeSortOrder,
    ) -> LeaderboardFuture<'a, BoardSlice> {
        let key_owned = key.to_owned();
        let wanted: Vec<Uuid> = user_ids.to_vec();
        Box::pin(async move {
            let boards = self
                .boards
                .lock()
                .map_err(|_| AppError::internal("in-memory leaderboard lock poisoned"))?;
            let Some(board) = boards.get(&key_owned) else {
                return Ok(BoardSlice::default());
            };
            let sorted = Self::sorted_members(board, sort_order);
            let total_players = u64::try_from(sorted.len()).unwrap_or(u64::MAX);

            let mut entries = Vec::new();
            for (idx, &(member_id, score)) in sorted.iter().enumerate() {
                if wanted.contains(&member_id) {
                    entries.push(RankedMember {
                        user_id: member_id,
                        rank: u64::try_from(idx).unwrap_or(u64::MAX).saturating_add(1),
                        score,
                    });
                }
            }

            entries.sort_by(|a, b| match a.rank.cmp(&b.rank) {
                Ordering::Equal => a.user_id.cmp(&b.user_id),
                other => other,
            });

            Ok(BoardSlice {
                entries,
                total_players,
            })
        })
    }
}
