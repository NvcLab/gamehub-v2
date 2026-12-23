use std::collections::{BTreeMap, HashSet};

use axum::extract::{Path, Query, State};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::FromRow;
use uuid::Uuid;

use crate::core::auth::{AdminUser, ModeratorUser};
use crate::core::error::AppError;
use crate::core::state::AppState;
use crate::modules::admin::settings::{
    CACHE_KEY_LEVEL_STATS, CACHE_KEY_PLATFORM_CONFIG, valkey_cache_del,
};
use crate::modules::admin::write_audit_log;
use crate::modules::daily::seed::derive_daily_seed;
use crate::modules::leaderboards::warmup_leaderboards;
use crate::modules::progression::xp::xp_for_level;
use crate::modules::pvp::engine::MatchmakingQueueEntry;

const LEVEL_PROGRESSION_KEY: &str = "level_progression";
const DEFAULT_LEVEL_COUNT: i32 = 50;
const MAX_LEVEL_TIERS: usize = 200;
const MAX_REWARDS_PER_LEVEL: usize = 10;
const MAX_ITEM_ID_CHARS: usize = 64;
const MAX_REWARD_LABEL_CHARS: usize = 120;
const DEFAULT_ANALYTICS_DAYS: i64 = 14;
const MIN_ANALYTICS_DAYS: i64 = 7;
const MAX_ANALYTICS_DAYS: i64 = 90;
const DEFAULT_LEADERBOARD_RUNS_LIMIT: i64 = 30;
const MAX_LEADERBOARD_RUNS_LIMIT: i64 = 100;
const DAILY_SCHEDULE_WINDOW_DAYS: i64 = 7;

// ---------------------------------------------------------------------------
// 1. Level Progression & Rewards Editor
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LevelRewardConfig {
    pub kind: String,
    #[serde(default)]
    pub item_id: Option<String>,
    #[serde(default)]
    pub amount: Option<i32>,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LevelTierConfig {
    pub level: i32,
    pub xp_required: i64,
    #[serde(default)]
    pub rewards: Vec<LevelRewardConfig>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LevelProgressionConfig {
    pub levels: Vec<LevelTierConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncLevelProgressionResponse {
    pub updated_users: u64,
    pub granted_unlocks: u64,
}

/// Builds the default 50-level logarithmic progression curve with milestone rewards.
#[must_use]
pub fn default_level_progression() -> LevelProgressionConfig {
    let mut levels = Vec::with_capacity(usize::try_from(DEFAULT_LEVEL_COUNT).unwrap_or(50));
    for lvl in 1..=DEFAULT_LEVEL_COUNT {
        let mut rewards = Vec::new();
        match lvl {
            2 => rewards.push(LevelRewardConfig {
                kind: "frame".to_owned(),
                item_id: Some("frame:cobalt_ring".to_owned()),
                amount: None,
                label: "Кобальтовое кольцо".to_owned(),
            }),
            3 => rewards.push(LevelRewardConfig {
                kind: "background".to_owned(),
                item_id: Some("bg:midnight_grid".to_owned()),
                amount: None,
                label: "Ночная сетка".to_owned(),
            }),
            4 | 8 | 18 | 35 => rewards.push(LevelRewardConfig {
                kind: "streak_freeze".to_owned(),
                item_id: None,
                amount: Some(1),
                label: "Заморозка серии ×1".to_owned(),
            }),
            5 => rewards.push(LevelRewardConfig {
                kind: "frame".to_owned(),
                item_id: Some("level_5".to_owned()),
                amount: None,
                label: "Изумрудная рамка".to_owned(),
            }),
            7 => rewards.push(LevelRewardConfig {
                kind: "background".to_owned(),
                item_id: Some("bg:emerald_matrix".to_owned()),
                amount: None,
                label: "Изумрудная матрица".to_owned(),
            }),
            10 => rewards.push(LevelRewardConfig {
                kind: "badge".to_owned(),
                item_id: Some("veteran_10".to_owned()),
                amount: None,
                label: "Ветеран арены".to_owned(),
            }),
            12 => rewards.push(LevelRewardConfig {
                kind: "background".to_owned(),
                item_id: Some("bg:cyber_blocks".to_owned()),
                amount: None,
                label: "Кибер-блоки".to_owned(),
            }),
            15 => rewards.push(LevelRewardConfig {
                kind: "frame".to_owned(),
                item_id: Some("level_15".to_owned()),
                amount: None,
                label: "Золотой шестиугольник".to_owned(),
            }),
            20 => rewards.push(LevelRewardConfig {
                kind: "frame".to_owned(),
                item_id: Some("frame:frost_hex".to_owned()),
                amount: None,
                label: "Ледяной кристалл".to_owned(),
            }),
            25 => rewards.push(LevelRewardConfig {
                kind: "background".to_owned(),
                item_id: Some("bg:aurora_wave".to_owned()),
                amount: None,
                label: "Северное сияние".to_owned(),
            }),
            30 => rewards.push(LevelRewardConfig {
                kind: "title".to_owned(),
                item_id: Some("title:legend_30".to_owned()),
                amount: None,
                label: "Легенда арены".to_owned(),
            }),
            40 => rewards.push(LevelRewardConfig {
                kind: "frame".to_owned(),
                item_id: Some("frame:void_prism".to_owned()),
                amount: None,
                label: "Призма пустоты".to_owned(),
            }),
            50 => {
                rewards.push(LevelRewardConfig {
                    kind: "background".to_owned(),
                    item_id: Some("bg:crimson_nebula".to_owned()),
                    amount: None,
                    label: "Алая туманность".to_owned(),
                });
                rewards.push(LevelRewardConfig {
                    kind: "badge".to_owned(),
                    item_id: Some("badge:immortal_50".to_owned()),
                    amount: None,
                    label: "Бессмертный".to_owned(),
                });
            }
            _ => {}
        }
        levels.push(LevelTierConfig {
            level: lvl,
            xp_required: xp_for_level(lvl),
            rewards,
        });
    }
    LevelProgressionConfig { levels }
}

/// Registers admin v3 Part 2 routes (levels, analytics, leaderboards, daily, matchmaking).
pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/admin/level-progression",
            get(get_level_progression).put(update_level_progression),
        )
        .route(
            "/api/v1/admin/level-progression/sync",
            post(sync_level_progression),
        )
        .route("/api/v1/admin/analytics", get(get_analytics))
        .route(
            "/api/v1/admin/leaderboards/runs",
            get(list_leaderboard_runs),
        )
        .route(
            "/api/v1/admin/leaderboards/runs/{run_id}",
            delete(revoke_leaderboard_run),
        )
        .route(
            "/api/v1/admin/leaderboards/rebuild",
            post(rebuild_leaderboards),
        )
        .route("/api/v1/admin/daily", get(list_daily_schedule))
        .route("/api/v1/admin/daily/{date}", put(upsert_daily_challenge))
        .route(
            "/api/v1/admin/matchmaking",
            get(list_matchmaking_queue).delete(clear_matchmaking_queue),
        )
}

fn validate_level_reward(reward: &LevelRewardConfig) -> Result<LevelRewardConfig, AppError> {
    let kind = reward.kind.trim().to_ascii_lowercase();
    let label = reward.label.trim().to_owned();
    if label.is_empty() || label.chars().count() > MAX_REWARD_LABEL_CHARS {
        return Err(AppError::validation_failed(
            "reward label must be between 1 and 120 characters",
        ));
    }
    match kind.as_str() {
        "frame" | "background" | "badge" | "title" => {
            let item_id = reward
                .item_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    AppError::validation_failed(
                        "frame, background, badge, and title rewards require item_id",
                    )
                })?
                .to_owned();
            if item_id.chars().count() > MAX_ITEM_ID_CHARS {
                return Err(AppError::validation_failed(
                    "reward item_id must be at most 64 characters",
                ));
            }
            Ok(LevelRewardConfig {
                kind,
                item_id: Some(item_id),
                amount: None,
                label,
            })
        }
        "streak_freeze" => {
            let amount = reward.amount.unwrap_or(1);
            if !(1..=99).contains(&amount) {
                return Err(AppError::validation_failed(
                    "streak_freeze reward amount must be between 1 and 99",
                ));
            }
            Ok(LevelRewardConfig {
                kind,
                item_id: None,
                amount: Some(amount),
                label,
            })
        }
        _ => Err(AppError::validation_failed(
            "reward kind must be one of frame, badge, title, streak_freeze",
        )),
    }
}

/// Validates and normalizes a [`LevelProgressionConfig`] payload.
pub fn validate_level_progression(
    config: LevelProgressionConfig,
) -> Result<LevelProgressionConfig, AppError> {
    if config.levels.is_empty() || config.levels.len() > MAX_LEVEL_TIERS {
        return Err(AppError::validation_failed(
            "levels must contain between 1 and 200 entries",
        ));
    }

    let mut seen_levels = HashSet::with_capacity(config.levels.len());
    let mut prev_level: Option<i32> = None;
    let mut prev_xp: Option<i64> = None;
    let mut normalized = Vec::with_capacity(config.levels.len());

    for tier in config.levels {
        if tier.level < 1 {
            return Err(AppError::validation_failed("level must be >= 1"));
        }
        if !seen_levels.insert(tier.level) {
            return Err(AppError::validation_failed("levels must be unique"));
        }
        if let Some(prev) = prev_level
            && tier.level <= prev
        {
            return Err(AppError::validation_failed(
                "levels must be strictly sorted in ascending order",
            ));
        }
        if tier.xp_required < 0 {
            return Err(AppError::validation_failed("xp_required must be >= 0"));
        }
        if let Some(prev) = prev_xp
            && tier.xp_required < prev
        {
            return Err(AppError::validation_failed(
                "xp_required must be non-decreasing across levels",
            ));
        }
        if tier.rewards.len() > MAX_REWARDS_PER_LEVEL {
            return Err(AppError::validation_failed(
                "each level can have at most 10 rewards",
            ));
        }

        let mut clean_rewards = Vec::with_capacity(tier.rewards.len());
        for reward in &tier.rewards {
            clean_rewards.push(validate_level_reward(reward)?);
        }

        prev_level = Some(tier.level);
        prev_xp = Some(tier.xp_required);
        normalized.push(LevelTierConfig {
            level: tier.level,
            xp_required: tier.xp_required,
            rewards: clean_rewards,
        });
    }

    Ok(LevelProgressionConfig { levels: normalized })
}

/// Computes a player's level from `xp` using the configured progression table.
#[must_use]
pub fn compute_level_from_table(xp: i64, config: &LevelProgressionConfig) -> i32 {
    let mut reached = config.levels.first().map_or(1, |tier| tier.level);
    for tier in &config.levels {
        if xp >= tier.xp_required {
            reached = tier.level;
        } else {
            break;
        }
    }
    reached
}

/// Loads `level_progression` from `platform_settings` or returns the default 20-level curve.
pub(crate) async fn load_level_progression(
    state: &AppState,
) -> Result<LevelProgressionConfig, AppError> {
    let row =
        sqlx::query_scalar::<_, Value>("SELECT value_json FROM platform_settings WHERE key = $1")
            .bind(LEVEL_PROGRESSION_KEY)
            .fetch_optional(&state.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to load level_progression setting");
                AppError::internal("Failed to load level progression")
            })?;

    match row {
        Some(value) => Ok(
            serde_json::from_value::<LevelProgressionConfig>(value).unwrap_or_else(|err| {
                tracing::warn!(error = %err, "invalid level_progression JSON; using defaults");
                default_level_progression()
            }),
        ),
        None => Ok(default_level_progression()),
    }
}

/// `GET /api/v1/admin/level-progression` — reads the configured level progression & rewards table.
pub async fn get_level_progression(
    State(state): State<AppState>,
    AdminUser(_actor): AdminUser,
) -> Result<Json<LevelProgressionConfig>, AppError> {
    let config = load_level_progression(&state).await?;
    Ok(Json(config))
}

/// `PUT /api/v1/admin/level-progression` — validates and persists level progression & rewards.
pub async fn update_level_progression(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Json(req): Json<LevelProgressionConfig>,
) -> Result<Json<LevelProgressionConfig>, AppError> {
    let validated = validate_level_progression(req)?;
    let value_json = serde_json::to_value(&validated).map_err(|err| {
        tracing::error!(error = %err, "failed to serialize level_progression");
        AppError::internal("Failed to serialize level progression")
    })?;

    sqlx::query(
        "INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (key) DO UPDATE SET
             value_json = EXCLUDED.value_json,
             updated_by = EXCLUDED.updated_by,
             updated_at = now()",
    )
    .bind(LEVEL_PROGRESSION_KEY)
    .bind(&value_json)
    .bind(actor.id)
    .execute(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to save level_progression");
        AppError::internal("Failed to save level progression")
    })?;

    let reward_count: usize = validated.levels.iter().map(|tier| tier.rewards.len()).sum();
    write_audit_log(
        &state,
        actor.id,
        "level_progression.updated",
        "platform_settings",
        LEVEL_PROGRESSION_KEY,
        json!({
            "levels_count": validated.levels.len(),
            "rewards_count": reward_count,
        }),
    )
    .await?;

    valkey_cache_del(&state, CACHE_KEY_PLATFORM_CONFIG).await;
    valkey_cache_del(&state, CACHE_KEY_LEVEL_STATS).await;

    Ok(Json(validated))
}

#[derive(Debug, FromRow)]
struct UserXpLevelRow {
    id: Uuid,
    xp: i64,
    level: i32,
}

/// `POST /api/v1/admin/level-progression/sync` — recomputes all users' levels from XP and grants
/// cosmetic level rewards into `user_unlocks` (`source = 'level'`).
pub async fn sync_level_progression(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
) -> Result<Json<SyncLevelProgressionResponse>, AppError> {
    let config = load_level_progression(&state).await?;

    let users = sqlx::query_as::<_, UserXpLevelRow>("SELECT id, xp, level FROM users")
        .fetch_all(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "failed to load users for level sync");
            AppError::internal("Failed to load users for level sync")
        })?;

    let mut updated_users: u64 = 0;
    let mut granted_unlocks: u64 = 0;

    for user in users {
        let computed = compute_level_from_table(user.xp, &config);
        if computed != user.level {
            sqlx::query("UPDATE users SET level = $2 WHERE id = $1")
                .bind(user.id)
                .bind(computed)
                .execute(&state.pg)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, user_id = %user.id, "failed to update user level");
                    AppError::internal("Failed to sync user levels")
                })?;
            updated_users = updated_users.saturating_add(1);
        }

        for tier in &config.levels {
            if tier.level > computed {
                break;
            }
            for reward in &tier.rewards {
                if !matches!(
                    reward.kind.as_str(),
                    "frame" | "background" | "badge" | "title"
                ) {
                    continue;
                }
                let Some(item_id) = reward.item_id.as_deref() else {
                    continue;
                };
                let res = sqlx::query(
                    "INSERT INTO user_unlocks (user_id, kind, item_id, source, metadata_json)
                     VALUES ($1, $2, $3, 'level'::unlock_source, $4)
                     ON CONFLICT (user_id, kind, item_id) DO NOTHING",
                )
                .bind(user.id)
                .bind(&reward.kind)
                .bind(item_id)
                .bind(json!({ "level": tier.level, "label": reward.label }))
                .execute(&state.pg)
                .await
                .map_err(|err| {
                    tracing::error!(
                        error = %err,
                        user_id = %user.id,
                        item_id,
                        "failed to grant level unlock"
                    );
                    AppError::internal("Failed to grant level unlocks")
                })?;
                granted_unlocks = granted_unlocks.saturating_add(res.rows_affected());
            }
        }
    }

    write_audit_log(
        &state,
        actor.id,
        "level_progression.synced",
        "platform_settings",
        LEVEL_PROGRESSION_KEY,
        json!({
            "updated_users": updated_users,
            "granted_unlocks": granted_unlocks,
        }),
    )
    .await?;

    Ok(Json(SyncLevelProgressionResponse {
        updated_users,
        granted_unlocks,
    }))
}

// ---------------------------------------------------------------------------
// 2. Analytics Dashboard
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
pub struct AdminAnalyticsQuery {
    #[serde(default)]
    pub days: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct DailyActivityPoint {
    pub date: String,
    pub runs: i64,
    pub unique_players: i64,
    pub new_users: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct GameAnalyticsRow {
    pub game_slug: String,
    pub runs: i64,
    pub unique_players: i64,
    pub avg_duration_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct DeviceAnalyticsRow {
    pub device_type: String,
    pub runs: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct RetentionSummary {
    pub total_users: i64,
    pub active_7d: i64,
    pub streak_3_plus: i64,
    pub streak_7_plus: i64,
    pub streak_30_plus: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminAnalyticsResponse {
    pub days: i64,
    pub daily_activity: Vec<DailyActivityPoint>,
    pub by_game: Vec<GameAnalyticsRow>,
    pub by_device: Vec<DeviceAnalyticsRow>,
    pub retention: RetentionSummary,
}

/// `GET /api/v1/admin/analytics?days=14` — returns aggregated activity, game breakdown, device
/// split, and retention KPIs for staff dashboards.
pub async fn get_analytics(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
    Query(query): Query<AdminAnalyticsQuery>,
) -> Result<Json<AdminAnalyticsResponse>, AppError> {
    let days = query
        .days
        .unwrap_or(DEFAULT_ANALYTICS_DAYS)
        .clamp(MIN_ANALYTICS_DAYS, MAX_ANALYTICS_DAYS);
    let days_i32 = i32::try_from(days).unwrap_or(14);

    let daily_activity = sqlx::query_as::<_, DailyActivityPoint>(
        "WITH days AS (
             SELECT generate_series(
                 (current_date - ($1 - 1) * interval '1 day')::date,
                 current_date,
                 interval '1 day'
             )::date AS day
         ),
         run_stats AS (
             SELECT (created_at AT TIME ZONE 'UTC')::date AS day,
                    COUNT(*)::bigint AS runs,
                    COUNT(DISTINCT user_id)::bigint AS unique_players
             FROM game_runs
             WHERE created_at >= (current_date - ($1 - 1) * interval '1 day')
             GROUP BY 1
         ),
         user_stats AS (
             SELECT (created_at AT TIME ZONE 'UTC')::date AS day,
                    COUNT(*)::bigint AS new_users
             FROM users
             WHERE created_at >= (current_date - ($1 - 1) * interval '1 day')
             GROUP BY 1
         )
         SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
                COALESCE(r.runs, 0)::bigint AS runs,
                COALESCE(r.unique_players, 0)::bigint AS unique_players,
                COALESCE(u.new_users, 0)::bigint AS new_users
         FROM days d
         LEFT JOIN run_stats r ON r.day = d.day
         LEFT JOIN user_stats u ON u.day = d.day
         ORDER BY d.day ASC",
    )
    .bind(days_i32)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin analytics daily_activity failed");
        AppError::internal("Failed to load analytics")
    })?;

    let by_game = sqlx::query_as::<_, GameAnalyticsRow>(
        "SELECT game_slug,
                COUNT(*)::bigint AS runs,
                COUNT(DISTINCT user_id)::bigint AS unique_players,
                COALESCE(AVG(duration_ms)::bigint, 0) AS avg_duration_ms
         FROM game_runs
         WHERE created_at >= now() - ($1 * interval '1 day')
         GROUP BY game_slug
         ORDER BY runs DESC",
    )
    .bind(days_i32)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin analytics by_game failed");
        AppError::internal("Failed to load analytics")
    })?;

    let by_device = sqlx::query_as::<_, DeviceAnalyticsRow>(
        "SELECT device_type::text AS device_type,
                COUNT(*)::bigint AS runs
         FROM game_runs
         WHERE created_at >= now() - ($1 * interval '1 day')
         GROUP BY device_type
         ORDER BY runs DESC",
    )
    .bind(days_i32)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin analytics by_device failed");
        AppError::internal("Failed to load analytics")
    })?;

    let retention = sqlx::query_as::<_, RetentionSummary>(
        "SELECT COUNT(*)::bigint AS total_users,
                COUNT(*) FILTER (WHERE last_seen_at >= now() - interval '7 days')::bigint AS active_7d,
                COUNT(*) FILTER (WHERE daily_streak >= 3)::bigint AS streak_3_plus,
                COUNT(*) FILTER (WHERE daily_streak >= 7)::bigint AS streak_7_plus,
                COUNT(*) FILTER (WHERE daily_streak >= 30)::bigint AS streak_30_plus
         FROM users",
    )
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin analytics retention failed");
        AppError::internal("Failed to load analytics")
    })?;

    Ok(Json(AdminAnalyticsResponse {
        days,
        daily_activity,
        by_game,
        by_device,
        retention,
    }))
}

// ---------------------------------------------------------------------------
// 3. Leaderboard & Valkey Ops
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
pub struct AdminLeaderboardRunsQuery {
    #[serde(default)]
    pub game_slug: Option<String>,
    #[serde(default)]
    pub mode_id: Option<String>,
    #[serde(default)]
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AdminLeaderboardRunRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub username: String,
    pub game_slug: String,
    pub mode_id: String,
    pub score: i64,
    pub duration_ms: i32,
    pub device_type: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminLeaderboardRunsResponse {
    pub runs: Vec<AdminLeaderboardRunRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LeaderboardRebuildResponse {
    pub keys_warmed: usize,
    pub all_time_entries: usize,
    pub weekly_entries: usize,
    pub daily_entries: usize,
}

/// `GET /api/v1/admin/leaderboards/runs` — lists top verified runs filtered by optional game/mode.
pub async fn list_leaderboard_runs(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
    Query(query): Query<AdminLeaderboardRunsQuery>,
) -> Result<Json<AdminLeaderboardRunsResponse>, AppError> {
    let limit = query
        .limit
        .unwrap_or(DEFAULT_LEADERBOARD_RUNS_LIMIT)
        .clamp(1, MAX_LEADERBOARD_RUNS_LIMIT);
    let game_slug = query
        .game_slug
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let mode_id = query
        .mode_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let runs = sqlx::query_as::<_, AdminLeaderboardRunRow>(
        "SELECT r.id, r.user_id, u.username, r.game_slug, r.mode_id,
                r.score, r.duration_ms, r.device_type::text AS device_type, r.created_at
         FROM game_runs r
         JOIN users u ON u.id = r.user_id
         WHERE r.anticheat_status = 'verified'
           AND ($1::text IS NULL OR r.game_slug = $1)
           AND ($2::text IS NULL OR r.mode_id = $2)
         ORDER BY r.score DESC, r.created_at ASC
         LIMIT $3",
    )
    .bind(game_slug)
    .bind(mode_id)
    .bind(limit)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin list_leaderboard_runs failed");
        AppError::internal("Failed to load leaderboard runs")
    })?;

    Ok(Json(AdminLeaderboardRunsResponse { runs }))
}

#[derive(Debug, FromRow)]
struct RevokedRunMeta {
    user_id: Uuid,
    game_slug: String,
    mode_id: String,
    season_id: i32,
    device_type: String,
    score: i64,
}

/// `DELETE /api/v1/admin/leaderboards/runs/{run_id}` — revokes a verified run, updates
/// `best_scores`, rebuilds Valkey leaderboards, and logs the action.
pub async fn revoke_leaderboard_run(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(run_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let revoked = sqlx::query_as::<_, RevokedRunMeta>(
        "UPDATE game_runs
         SET anticheat_status = 'rejected',
             anticheat_reason = 'admin_revoked'
         WHERE id = $1
         RETURNING user_id, game_slug, mode_id, season_id,
                   device_type::text AS device_type, score",
    )
    .bind(run_id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %run_id, "admin revoke_leaderboard_run failed");
        AppError::internal("Failed to revoke run")
    })?
    .ok_or_else(|| AppError::not_found("Run not found"))?;

    // Remove stale best_scores pointer if this run was the user's recorded best.
    let deleted_best = sqlx::query("DELETE FROM best_scores WHERE best_run_id = $1")
        .bind(run_id)
        .execute(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %run_id, "failed to clean best_scores for revoked run");
            AppError::internal("Failed to update best scores")
        })?;

    if deleted_best.rows_affected() > 0 {
        // Restore the user's next-best verified run into best_scores if one exists.
        sqlx::query(
            "INSERT INTO best_scores (user_id, game_slug, mode_id, season_id, device_type, best_score, best_run_id)
             SELECT user_id, game_slug, mode_id, season_id, device_type, score, id
             FROM game_runs
             WHERE user_id = $1
               AND game_slug = $2
               AND mode_id = $3
               AND season_id = $4
               AND device_type::text = $5
               AND anticheat_status = 'verified'
             ORDER BY score DESC, created_at ASC
             LIMIT 1
             ON CONFLICT (user_id, game_slug, mode_id, season_id, device_type) DO UPDATE SET
                 best_score = EXCLUDED.best_score,
                 best_run_id = EXCLUDED.best_run_id,
                 updated_at = now()",
        )
        .bind(revoked.user_id)
        .bind(&revoked.game_slug)
        .bind(&revoked.mode_id)
        .bind(revoked.season_id)
        .bind(&revoked.device_type)
        .execute(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %run_id, "failed to backfill best_scores after revoke");
            AppError::internal("Failed to backfill best scores")
        })?;
    }

    if let Err(err) = warmup_leaderboards(
        state.leaderboards.repo.as_ref(),
        state.leaderboards.store.as_ref(),
        state.catalog_repo.as_ref(),
    )
    .await
    {
        tracing::warn!(error = ?err, %run_id, "leaderboard warmup after run revoke failed");
    }

    write_audit_log(
        &state,
        actor.id,
        "leaderboard.run_revoked",
        "game_run",
        &run_id.to_string(),
        json!({
            "user_id": revoked.user_id,
            "game_slug": revoked.game_slug,
            "mode_id": revoked.mode_id,
            "score": revoked.score,
        }),
    )
    .await?;

    Ok(Json(json!({
        "revoked": true,
        "run_id": run_id,
        "game_slug": revoked.game_slug,
        "mode_id": revoked.mode_id,
    })))
}

/// `POST /api/v1/admin/leaderboards/rebuild` — rebuilds all Valkey leaderboard ZSETs from Postgres.
pub async fn rebuild_leaderboards(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
) -> Result<Json<LeaderboardRebuildResponse>, AppError> {
    let summary = warmup_leaderboards(
        state.leaderboards.repo.as_ref(),
        state.leaderboards.store.as_ref(),
        state.catalog_repo.as_ref(),
    )
    .await?;

    write_audit_log(
        &state,
        actor.id,
        "leaderboard.rebuilt",
        "leaderboards",
        "valkey",
        json!({
            "keys_warmed": summary.keys_warmed,
            "all_time_entries": summary.all_time_entries,
            "weekly_entries": summary.weekly_entries,
            "daily_entries": summary.daily_entries,
        }),
    )
    .await?;

    Ok(Json(LeaderboardRebuildResponse {
        keys_warmed: summary.keys_warmed,
        all_time_entries: summary.all_time_entries,
        weekly_entries: summary.weekly_entries,
        daily_entries: summary.daily_entries,
    }))
}

// ---------------------------------------------------------------------------
// 4. Daily Challenges Manager
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AdminDailyChallengeRow {
    pub daily_date: String,
    pub game_slug: String,
    pub mode_id: String,
    pub seed: String,
    pub completions: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminDailyScheduleDay {
    pub date: String,
    pub challenges: Vec<AdminDailyChallengeRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminDailyScheduleResponse {
    pub days: Vec<AdminDailyScheduleDay>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpsertDailyChallengeRequest {
    pub game_slug: String,
    pub mode_id: String,
    #[serde(default)]
    pub seed: Option<String>,
}

/// `GET /api/v1/admin/daily` — returns today + next 7 days of daily challenge schedules and
/// completion counts from `game_runs`.
pub async fn list_daily_schedule(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
) -> Result<Json<AdminDailyScheduleResponse>, AppError> {
    let today = Utc::now().date_naive();
    let end_date = today + Duration::days(DAILY_SCHEDULE_WINDOW_DAYS);

    let rows = sqlx::query_as::<_, AdminDailyChallengeRow>(
        "SELECT to_char(dc.daily_date, 'YYYY-MM-DD') AS daily_date,
                dc.game_slug,
                dc.mode_id,
                dc.seed,
                COALESCE(c.completions, 0)::bigint AS completions
         FROM daily_challenges dc
         LEFT JOIN (
             SELECT daily_date, game_slug, mode_id, COUNT(*)::bigint AS completions
             FROM game_runs
             WHERE is_daily = true
               AND anticheat_status = 'verified'
               AND daily_date >= $1
               AND daily_date <= $2
             GROUP BY daily_date, game_slug, mode_id
         ) c ON c.daily_date = dc.daily_date
            AND c.game_slug = dc.game_slug
            AND c.mode_id = dc.mode_id
         WHERE dc.daily_date >= $1 AND dc.daily_date <= $2
         ORDER BY dc.daily_date ASC, dc.game_slug ASC, dc.mode_id ASC",
    )
    .bind(today)
    .bind(end_date)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin list_daily_schedule failed");
        AppError::internal("Failed to load daily schedule")
    })?;

    let mut by_date: BTreeMap<String, Vec<AdminDailyChallengeRow>> = BTreeMap::new();
    for offset in 0..=DAILY_SCHEDULE_WINDOW_DAYS {
        let day = today + Duration::days(offset);
        by_date.insert(day.format("%Y-%m-%d").to_string(), Vec::new());
    }
    for row in rows {
        by_date.entry(row.daily_date.clone()).or_default().push(row);
    }

    let days = by_date
        .into_iter()
        .map(|(date, challenges)| AdminDailyScheduleDay { date, challenges })
        .collect();

    Ok(Json(AdminDailyScheduleResponse { days }))
}

/// `PUT /api/v1/admin/daily/{date}` — upserts a daily challenge for `YYYY-MM-DD`, deriving a
/// deterministic HMAC seed if omitted.
pub async fn upsert_daily_challenge(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(date_str): Path<String>,
    Json(req): Json<UpsertDailyChallengeRequest>,
) -> Result<Json<AdminDailyChallengeRow>, AppError> {
    let daily_date = NaiveDate::parse_from_str(date_str.trim(), "%Y-%m-%d")
        .map_err(|_| AppError::validation_failed("date must be in YYYY-MM-DD format"))?;

    let game_slug = req.game_slug.trim().to_owned();
    let mode_id = req.mode_id.trim().to_owned();
    if game_slug.is_empty() || mode_id.is_empty() {
        return Err(AppError::validation_failed(
            "game_slug and mode_id are required",
        ));
    }

    let exists: Option<String> = sqlx::query_scalar("SELECT slug FROM games WHERE slug = $1")
        .bind(&game_slug)
        .fetch_optional(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %game_slug, "failed to verify game_slug for daily");
            AppError::internal("Failed to verify game")
        })?;
    if exists.is_none() {
        return Err(AppError::not_found("Game not found"));
    }

    let seed = match req.seed.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => {
            if custom.chars().count() > 128 {
                return Err(AppError::validation_failed(
                    "seed must be at most 128 characters",
                ));
            }
            custom.to_owned()
        }
        None => derive_daily_seed(&state.config.daily_secret, daily_date, &game_slug, &mode_id)?,
    };

    sqlx::query(
        "INSERT INTO daily_challenges (daily_date, game_slug, mode_id, seed, config_json)
         VALUES ($1, $2, $3, $4, '{}'::jsonb)
         ON CONFLICT (daily_date, game_slug, mode_id) DO UPDATE SET
             seed = EXCLUDED.seed",
    )
    .bind(daily_date)
    .bind(&game_slug)
    .bind(&mode_id)
    .bind(&seed)
    .execute(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %daily_date, %game_slug, "admin upsert_daily_challenge failed");
        AppError::internal("Failed to upsert daily challenge")
    })?;

    let formatted_date = daily_date.format("%Y-%m-%d").to_string();
    write_audit_log(
        &state,
        actor.id,
        "daily.upserted",
        "daily_challenge",
        &format!("{formatted_date}:{game_slug}:{mode_id}"),
        json!({
            "daily_date": formatted_date,
            "game_slug": game_slug,
            "mode_id": mode_id,
            "seed": seed,
        }),
    )
    .await?;

    Ok(Json(AdminDailyChallengeRow {
        daily_date: formatted_date,
        game_slug,
        mode_id,
        seed,
        completions: 0,
    }))
}

// ---------------------------------------------------------------------------
// 5. Quick Match Queue Ops
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminMatchmakingQueueResponse {
    pub entries: Vec<MatchmakingQueueEntry>,
}

/// `GET /api/v1/admin/matchmaking` — lists players currently waiting in the Quick Match queue.
pub async fn list_matchmaking_queue(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
) -> Result<Json<AdminMatchmakingQueueResponse>, AppError> {
    let entries = state.pvp.rooms.list_matchmaking_queue().await;
    Ok(Json(AdminMatchmakingQueueResponse { entries }))
}

/// `DELETE /api/v1/admin/matchmaking` — clears all waiting Quick Match queue tickets.
pub async fn clear_matchmaking_queue(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
) -> Result<Json<Value>, AppError> {
    let cleared = state.pvp.rooms.clear_matchmaking_queue().await;
    write_audit_log(
        &state,
        actor.id,
        "matchmaking.cleared",
        "matchmaking_queue",
        "all",
        json!({ "cleared": cleared }),
    )
    .await?;
    Ok(Json(json!({ "cleared": cleared })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_level_progression_has_50_tiers_and_milestone_rewards() {
        let cfg = default_level_progression();
        assert_eq!(cfg.levels.len(), 50);
        assert_eq!(cfg.levels[0].level, 1);
        assert_eq!(cfg.levels[0].xp_required, 0);
        assert_eq!(cfg.levels[4].level, 5);
        assert_eq!(cfg.levels[4].rewards.len(), 1);
        assert_eq!(cfg.levels[4].rewards[0].kind, "frame");
        assert_eq!(cfg.levels[4].rewards[0].item_id.as_deref(), Some("level_5"));
        assert_eq!(cfg.levels[9].rewards[0].kind, "badge");
        assert_eq!(
            cfg.levels[9].rewards[0].item_id.as_deref(),
            Some("veteran_10")
        );
        assert_eq!(cfg.levels[14].rewards[0].kind, "frame");
        assert_eq!(
            cfg.levels[14].rewards[0].item_id.as_deref(),
            Some("level_15")
        );
    }

    #[test]
    fn validate_level_progression_rejects_unsorted_or_decreasing_xp() {
        let unsorted = LevelProgressionConfig {
            levels: vec![
                LevelTierConfig {
                    level: 2,
                    xp_required: 100,
                    rewards: vec![],
                },
                LevelTierConfig {
                    level: 1,
                    xp_required: 200,
                    rewards: vec![],
                },
            ],
        };
        assert!(validate_level_progression(unsorted).is_err());

        let decreasing_xp = LevelProgressionConfig {
            levels: vec![
                LevelTierConfig {
                    level: 1,
                    xp_required: 200,
                    rewards: vec![],
                },
                LevelTierConfig {
                    level: 2,
                    xp_required: 100,
                    rewards: vec![],
                },
            ],
        };
        assert!(validate_level_progression(decreasing_xp).is_err());
    }

    #[test]
    fn compute_level_from_table_matches_thresholds() {
        let cfg = default_level_progression();
        assert_eq!(compute_level_from_table(0, &cfg), 1);
        assert_eq!(compute_level_from_table(99, &cfg), 1);
        assert_eq!(compute_level_from_table(100, &cfg), 2);
        assert_eq!(compute_level_from_table(710, &cfg), 5);
        assert_eq!(compute_level_from_table(4_915, &cfg), 10);
    }
}
