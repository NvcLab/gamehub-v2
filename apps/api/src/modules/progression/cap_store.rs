use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;

use chrono::NaiveDate;
use fred::clients::Client as ValkeyClient;
use fred::prelude::{KeysInterface, LuaInterface};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::modules::progression::xp::{
    DAILY_XP_CAP_TTL_SECS, DAILY_XP_FULL_CAP, DAILY_XP_HARD_CAP, apply_daily_soft_cap,
};

/// Boxed future alias for dyn-compatible async progression storage calls.
pub type ProgressionFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Atomic Lua script applying the daily XP soft-cap (`2,000` full, `2,000..5,000` at 25%, `> 5,000`
/// at 0%) and setting a 48-hour TTL on `xp:daily:{user_id}:{YYYY-MM-DD}`.
const RESERVE_DAILY_XP_LUA: &str = r"
local raw_xp = tonumber(ARGV[1])
local full_cap = tonumber(ARGV[2])
local hard_cap = tonumber(ARGV[3])
local ttl = tonumber(ARGV[4])
if raw_xp <= 0 then
  return 0
end

local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current >= hard_cap then
  return 0
end

local full_room = full_cap - current
if full_room < 0 then
  full_room = 0
end
local full_part = raw_xp
if full_part > full_room then
  full_part = full_room
end
local remaining_raw = raw_xp - full_part

local after_full = current + full_part
local reduced_room = hard_cap - after_full
if reduced_room < 0 then
  reduced_room = 0
end
local reduced_part = 0
if remaining_raw > 0 and reduced_room > 0 then
  reduced_part = math.floor(remaining_raw / 4)
  if reduced_part > reduced_room then
    reduced_part = reduced_room
  end
end

local credited = full_part + reduced_part
if credited > 0 then
  redis.call('INCRBY', KEYS[1], credited)
  redis.call('EXPIRE', KEYS[1], ttl)
end
return credited
";

/// Builds the canonical Valkey 9 key for per-user daily XP soft-cap tracking:
/// `xp:daily:{user_id}:{YYYY-MM-DD}`
pub fn daily_xp_cap_key(user_id: Uuid, date: NaiveDate) -> String {
    format!("xp:daily:{user_id}:{}", date.format("%Y-%m-%d"))
}

/// Atomic daily XP soft-cap tracker (`2,000` full, `2,000..5,000` at 25%, `> 5,000` at 0%).
pub trait DailyXpCapStore: Send + Sync {
    /// Atomically applies the daily soft-cap to `raw_xp`, increments the user's daily counter,
    /// and returns the actual credited XP amount.
    fn reserve_daily_xp(
        &self,
        user_id: Uuid,
        date: NaiveDate,
        raw_xp: i64,
    ) -> ProgressionFuture<'_, i64>;

    /// Reads the user's total XP already credited on `date` (UTC).
    fn get_daily_xp(&self, user_id: Uuid, date: NaiveDate) -> ProgressionFuture<'_, i64>;
}

/// Production [`DailyXpCapStore`] backed by `Valkey` 9 with an atomic Lua script and 48h TTL.
#[derive(Clone)]
pub struct ValkeyDailyXpCapStore {
    valkey: ValkeyClient,
}

impl ValkeyDailyXpCapStore {
    pub const fn new(valkey: ValkeyClient) -> Self {
        Self { valkey }
    }
}

impl DailyXpCapStore for ValkeyDailyXpCapStore {
    fn reserve_daily_xp(
        &self,
        user_id: Uuid,
        date: NaiveDate,
        raw_xp: i64,
    ) -> ProgressionFuture<'_, i64> {
        Box::pin(async move {
            if raw_xp <= 0 {
                return Ok(0);
            }
            let key = daily_xp_cap_key(user_id, date);
            let credited: i64 = self
                .valkey
                .eval(
                    RESERVE_DAILY_XP_LUA,
                    vec![key],
                    vec![
                        raw_xp,
                        DAILY_XP_FULL_CAP,
                        DAILY_XP_HARD_CAP,
                        DAILY_XP_CAP_TTL_SECS,
                    ],
                )
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, %user_id, "failed to reserve daily XP in Valkey");
                    AppError::service_unavailable("Progression store temporarily unavailable")
                })?;

            Ok(credited.max(0))
        })
    }

    fn get_daily_xp(&self, user_id: Uuid, date: NaiveDate) -> ProgressionFuture<'_, i64> {
        Box::pin(async move {
            let key = daily_xp_cap_key(user_id, date);
            let raw: Option<i64> = self.valkey.get(key).await.map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to read daily XP counter from Valkey");
                AppError::service_unavailable("Progression store temporarily unavailable")
            })?;
            Ok(raw.unwrap_or(0).max(0))
        })
    }
}

/// Deterministic in-memory [`DailyXpCapStore`] for unit and router tests.
#[derive(Default)]
pub struct InMemoryDailyXpCapStore {
    totals: Mutex<HashMap<(Uuid, NaiveDate), i64>>,
}

impl InMemoryDailyXpCapStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn seed_daily_xp(
        &self,
        user_id: Uuid,
        date: NaiveDate,
        amount: i64,
    ) -> Result<(), AppError> {
        self.totals
            .lock()
            .map_err(|_| AppError::internal("daily xp cap mutex poisoned"))?
            .insert((user_id, date), amount.max(0));
        Ok(())
    }
}

impl DailyXpCapStore for InMemoryDailyXpCapStore {
    fn reserve_daily_xp(
        &self,
        user_id: Uuid,
        date: NaiveDate,
        raw_xp: i64,
    ) -> ProgressionFuture<'_, i64> {
        Box::pin(async move {
            let mut guard = self
                .totals
                .lock()
                .map_err(|_| AppError::internal("daily xp cap mutex poisoned"))?;
            let entry = guard.entry((user_id, date)).or_insert(0);
            let credited = apply_daily_soft_cap(*entry, raw_xp);
            *entry = entry.saturating_add(credited);
            Ok(credited)
        })
    }

    fn get_daily_xp(&self, user_id: Uuid, date: NaiveDate) -> ProgressionFuture<'_, i64> {
        Box::pin(async move {
            let guard = self
                .totals
                .lock()
                .map_err(|_| AppError::internal("daily xp cap mutex poisoned"))?;
            Ok(guard.get(&(user_id, date)).copied().unwrap_or(0))
        })
    }
}
