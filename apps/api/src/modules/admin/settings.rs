use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderValue, header};
use axum::response::IntoResponse;
use chrono::{DateTime, Utc};
use fred::prelude::KeysInterface;
use fred::types::Expiration;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

use crate::core::auth::{AdminUser, ModeratorUser};
use crate::core::error::AppError;
use crate::core::state::AppState;
use crate::modules::admin::ops::{LevelProgressionConfig, load_level_progression};
use crate::modules::admin::{AnnouncementRow, write_audit_log};
use crate::modules::pvp::engine::RoomSummary;

const GLOBAL_SETTINGS_KEY: &str = "global";
pub(crate) const CACHE_KEY_PLATFORM_CONFIG: &str = "cache:platform:config";
pub(crate) const CACHE_KEY_COSMETICS_PUBLIC: &str = "cache:cosmetics:public";
pub(crate) const CACHE_KEY_LEVEL_STATS: &str = "cache:platform:level_stats";
const PLATFORM_CONFIG_CACHE_TTL_SECS: i64 = 30;
const PUBLIC_CACHE_CONTROL: &str = "public, max-age=15, stale-while-revalidate=45";
const MAX_MAINTENANCE_MESSAGE_CHARS: usize = 500;
const MAX_BANNED_WORDS: usize = 200;
const MAX_BANNED_WORD_CHARS: usize = 64;

/// Best-effort JSON read from Valkey cache (fails open on any error).
pub(crate) async fn valkey_cache_get<T: DeserializeOwned>(
    state: &AppState,
    key: &str,
) -> Option<T> {
    let raw: Option<String> = state.valkey.get(key).await.ok()?;
    raw.and_then(|s| serde_json::from_str::<T>(&s).ok())
}

/// Best-effort JSON write to Valkey cache with TTL in seconds (fails open on any error).
pub(crate) async fn valkey_cache_set<T: Serialize>(
    state: &AppState,
    key: &str,
    value: &T,
    ttl_secs: i64,
) {
    if let Ok(encoded) = serde_json::to_string(value) {
        let _: Result<(), _> = state
            .valkey
            .set(key, encoded, Some(Expiration::EX(ttl_secs)), None, false)
            .await;
    }
}

/// Best-effort Valkey cache invalidation (fails open on any error).
pub(crate) async fn valkey_cache_del(state: &AppState, key: &str) {
    let _: Result<i64, _> = state.valkey.del(key).await;
}

/// Attaches a public short-lived `Cache-Control` header to a JSON response.
pub(crate) fn with_public_cache_control<T: Serialize>(payload: T) -> impl IntoResponse {
    (
        [(
            header::CACHE_CONTROL,
            HeaderValue::from_static(PUBLIC_CACHE_CONTROL),
        )],
        Json(payload),
    )
}

#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlatformFeatureFlags {
    pub guest_play: bool,
    pub pvp_rooms: bool,
    pub quick_match: bool,
    pub room_chat: bool,
    pub daily_challenges: bool,
    pub replays: bool,
}

impl Default for PlatformFeatureFlags {
    fn default() -> Self {
        Self {
            guest_play: true,
            pvp_rooms: true,
            quick_match: true,
            room_chat: true,
            daily_challenges: true,
            replays: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlatformLimits {
    pub max_active_rooms_per_user: u32,
    pub chat_cooldown_ms: u32,
    pub max_chat_length: u32,
}

impl Default for PlatformLimits {
    fn default() -> Self {
        Self {
            max_active_rooms_per_user: 3,
            chat_cooldown_ms: 1500,
            max_chat_length: 240,
        }
    }
}

impl PlatformLimits {
    #[must_use]
    pub fn clamped(self) -> Self {
        Self {
            max_active_rooms_per_user: self.max_active_rooms_per_user.clamp(1, 20),
            chat_cooldown_ms: self.chat_cooldown_ms.clamp(200, 30_000),
            max_chat_length: self.max_chat_length.clamp(20, 1000),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct GameHintLimits {
    pub enabled: bool,
    pub free: u32,
    pub rewarded: u32,
}

impl Default for GameHintLimits {
    fn default() -> Self {
        Self {
            enabled: true,
            free: 2,
            rewarded: 3,
        }
    }
}

impl GameHintLimits {
    #[must_use]
    pub fn clamped(self) -> Self {
        Self {
            enabled: self.enabled,
            free: self.free.min(20),
            rewarded: self.rewarded.min(20),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlatformHintsConfig {
    pub enabled: bool,
    pub per_game: BTreeMap<String, GameHintLimits>,
}

impl Default for PlatformHintsConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            per_game: BTreeMap::new(),
        }
    }
}

impl PlatformHintsConfig {
    #[must_use]
    pub fn normalized(self) -> Self {
        let mut per_game = BTreeMap::new();
        for (slug, cfg) in self.per_game {
            let clean = slug.trim().to_lowercase();
            if !clean.is_empty() && clean.len() <= 64 {
                per_game.insert(clean, cfg.clamped());
            }
        }
        Self {
            enabled: self.enabled,
            per_game,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct PlatformSettingsConfig {
    pub maintenance_mode: bool,
    pub maintenance_message: String,
    pub feature_flags: PlatformFeatureFlags,
    pub limits: PlatformLimits,
    pub chat_banned_words: Vec<String>,
    pub hints: PlatformHintsConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminSettingsResponse {
    pub maintenance_mode: bool,
    pub maintenance_message: String,
    pub feature_flags: PlatformFeatureFlags,
    pub limits: PlatformLimits,
    pub chat_banned_words: Vec<String>,
    pub hints: PlatformHintsConfig,
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformPublicConfigResponse {
    pub maintenance_mode: bool,
    pub maintenance_message: String,
    pub feature_flags: PlatformFeatureFlags,
    pub limits: PlatformLimits,
    pub hints: PlatformHintsConfig,
    pub announcements: Vec<AnnouncementRow>,
    pub level_progression: LevelProgressionConfig,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdatePlatformSettingsRequest {
    pub maintenance_mode: Option<bool>,
    pub maintenance_message: Option<String>,
    pub feature_flags: Option<PlatformFeatureFlags>,
    pub limits: Option<PlatformLimits>,
    pub chat_banned_words: Option<Vec<String>>,
    pub hints: Option<PlatformHintsConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminRoomsResponse {
    pub rooms: Vec<RoomSummary>,
}

async fn load_global_settings(
    state: &AppState,
) -> Result<(PlatformSettingsConfig, Option<DateTime<Utc>>), AppError> {
    let row = sqlx::query_as::<_, (Value, DateTime<Utc>)>(
        "SELECT value_json, updated_at FROM platform_settings WHERE key = $1",
    )
    .bind(GLOBAL_SETTINGS_KEY)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to load global platform_settings");
        AppError::internal("Failed to load platform settings")
    })?;

    match row {
        Some((value, updated_at)) => {
            let parsed = serde_json::from_value::<PlatformSettingsConfig>(value).unwrap_or_else(
                |err| {
                    tracing::warn!(error = %err, "invalid global platform_settings JSON; using defaults");
                    PlatformSettingsConfig::default()
                },
            );
            Ok((parsed, Some(updated_at)))
        }
        None => Ok((PlatformSettingsConfig::default(), None)),
    }
}

fn normalize_banned_words(words: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    for raw in words {
        let cleaned = raw.trim().to_lowercase();
        if cleaned.is_empty() || cleaned.chars().count() > MAX_BANNED_WORD_CHARS {
            continue;
        }
        if !out.contains(&cleaned) {
            out.push(cleaned);
            if out.len() >= MAX_BANNED_WORDS {
                break;
            }
        }
    }
    out
}

/// Checks whether a chat message contains any configured banned word (case-insensitive substring).
#[must_use]
pub fn contains_banned_word(text: &str, banned_words: &[String]) -> bool {
    if banned_words.is_empty() {
        return false;
    }
    let lowered = text.to_lowercase();
    banned_words
        .iter()
        .any(|word| !word.is_empty() && lowered.contains(word))
}

/// Loads configured chat banned words from `platform_settings` (returns empty on error).
pub(crate) async fn load_chat_banned_words(state: &AppState) -> Vec<String> {
    match load_global_settings(state).await {
        Ok((settings, _)) => settings.chat_banned_words,
        Err(_) => Vec::new(),
    }
}

fn merge_settings(
    current: PlatformSettingsConfig,
    req: UpdatePlatformSettingsRequest,
) -> Result<PlatformSettingsConfig, AppError> {
    let maintenance_message = match req.maintenance_message {
        Some(msg) => {
            let trimmed = msg.trim().to_owned();
            if trimmed.chars().count() > MAX_MAINTENANCE_MESSAGE_CHARS {
                return Err(AppError::validation_failed(
                    "maintenance_message must be at most 500 characters",
                ));
            }
            trimmed
        }
        None => current.maintenance_message,
    };

    let chat_banned_words = match req.chat_banned_words {
        Some(words) => normalize_banned_words(words),
        None => current.chat_banned_words,
    };

    Ok(PlatformSettingsConfig {
        maintenance_mode: req.maintenance_mode.unwrap_or(current.maintenance_mode),
        maintenance_message,
        feature_flags: req.feature_flags.unwrap_or(current.feature_flags),
        limits: req.limits.unwrap_or(current.limits).clamped(),
        chat_banned_words,
        hints: req.hints.unwrap_or(current.hints).normalized(),
    })
}

/// `GET /api/v1/platform/config` — public platform maintenance state, feature flags, limits, and active announcements.
pub async fn get_public_platform_config(
    State(state): State<AppState>,
) -> Result<impl IntoResponse, AppError> {
    if let Some(cached) =
        valkey_cache_get::<PlatformPublicConfigResponse>(&state, CACHE_KEY_PLATFORM_CONFIG).await
    {
        return Ok(with_public_cache_control(cached));
    }

    let (settings, _) = load_global_settings(&state).await?;

    let announcements = sqlx::query_as::<_, AnnouncementRow>(
        "SELECT id, title, body, kind, is_active, starts_at, ends_at, created_at
         FROM platform_announcements
         WHERE is_active = true
           AND starts_at <= now()
           AND (ends_at IS NULL OR ends_at > now())
         ORDER BY starts_at DESC
         LIMIT 10",
    )
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to load active platform announcements");
        AppError::internal("Failed to load platform config")
    })?;

    let level_progression = load_level_progression(&state).await?;

    let response = PlatformPublicConfigResponse {
        maintenance_mode: settings.maintenance_mode,
        maintenance_message: settings.maintenance_message,
        feature_flags: settings.feature_flags,
        limits: settings.limits,
        hints: settings.hints,
        announcements,
        level_progression,
    };

    valkey_cache_set(
        &state,
        CACHE_KEY_PLATFORM_CONFIG,
        &response,
        PLATFORM_CONFIG_CACHE_TTL_SECS,
    )
    .await;

    Ok(with_public_cache_control(response))
}

/// `GET /api/v1/admin/settings` — reads global platform settings for administrators.
pub async fn get_admin_settings(
    State(state): State<AppState>,
    AdminUser(_actor): AdminUser,
) -> Result<Json<AdminSettingsResponse>, AppError> {
    let (settings, updated_at) = load_global_settings(&state).await?;

    valkey_cache_del(&state, CACHE_KEY_PLATFORM_CONFIG).await;

    Ok(Json(AdminSettingsResponse {
        maintenance_mode: settings.maintenance_mode,
        maintenance_message: settings.maintenance_message,
        feature_flags: settings.feature_flags,
        limits: settings.limits,
        chat_banned_words: settings.chat_banned_words,
        hints: settings.hints,
        updated_at,
    }))
}

/// `PATCH /api/v1/admin/settings` — updates global platform settings and records an audit log entry.
pub async fn update_admin_settings(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Json(req): Json<UpdatePlatformSettingsRequest>,
) -> Result<Json<AdminSettingsResponse>, AppError> {
    let (current, _) = load_global_settings(&state).await?;
    let next = merge_settings(current, req)?;

    let value_json = serde_json::to_value(&next).map_err(|err| {
        tracing::error!(error = %err, "failed to serialize platform_settings");
        AppError::internal("Failed to serialize platform settings")
    })?;

    let updated_at: DateTime<Utc> = sqlx::query_scalar(
        "INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (key) DO UPDATE SET
             value_json = EXCLUDED.value_json,
             updated_by = EXCLUDED.updated_by,
             updated_at = now()
         RETURNING updated_at",
    )
    .bind(GLOBAL_SETTINGS_KEY)
    .bind(&value_json)
    .bind(actor.id)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to update global platform_settings");
        AppError::internal("Failed to update platform settings")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "platform.settings.updated",
        "platform_settings",
        GLOBAL_SETTINGS_KEY,
        value_json,
    )
    .await?;

    valkey_cache_del(&state, CACHE_KEY_PLATFORM_CONFIG).await;

    Ok(Json(AdminSettingsResponse {
        maintenance_mode: next.maintenance_mode,
        maintenance_message: next.maintenance_message,
        feature_flags: next.feature_flags,
        limits: next.limits,
        chat_banned_words: next.chat_banned_words,
        hints: next.hints,
        updated_at: Some(updated_at),
    }))
}

/// `GET /api/v1/admin/rooms` — lists all active `PvP` rooms (public and private) for staff.
pub async fn list_admin_rooms(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
) -> Result<Json<AdminRoomsResponse>, AppError> {
    let rooms = state.pvp.rooms.list_all_rooms().await;
    Ok(Json(AdminRoomsResponse { rooms }))
}

/// `DELETE /api/v1/admin/rooms/{code}` — force-closes an active `PvP` room and logs the action.
pub async fn force_close_admin_room(
    State(state): State<AppState>,
    ModeratorUser(actor): ModeratorUser,
    Path(code): Path<String>,
) -> Result<Json<Value>, AppError> {
    let normalized = code.trim().to_ascii_uppercase();
    let Some(closed) = state.pvp.rooms.force_close_room(&normalized).await else {
        return Err(AppError::not_found("Room not found"));
    };

    write_audit_log(
        &state,
        actor.id,
        "room.force_closed",
        "pvp_room",
        &closed.code,
        json!({
            "game_slug": closed.game_slug,
            "mode_id": closed.mode_id,
            "player_count": closed.player_count,
            "spectator_count": closed.spectator_count,
        }),
    )
    .await?;

    Ok(Json(json!({
        "closed": true,
        "code": closed.code,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn platform_limits_clamps_out_of_bounds_values() {
        let clamped = PlatformLimits {
            max_active_rooms_per_user: 0,
            chat_cooldown_ms: 50,
            max_chat_length: 9999,
        }
        .clamped();

        assert_eq!(clamped.max_active_rooms_per_user, 1);
        assert_eq!(clamped.chat_cooldown_ms, 200);
        assert_eq!(clamped.max_chat_length, 1000);
    }

    #[test]
    fn merge_settings_preserves_unspecified_fields_and_trims_message() {
        let current = PlatformSettingsConfig::default();
        let merged = merge_settings(
            current,
            UpdatePlatformSettingsRequest {
                maintenance_mode: Some(true),
                maintenance_message: Some("  Scheduled deploy  ".to_owned()),
                feature_flags: None,
                limits: None,
                chat_banned_words: Some(vec![
                    " Spam ".to_owned(),
                    "spam".to_owned(),
                    "BADWORD".to_owned(),
                ]),
                hints: None,
            },
        );
        assert!(merged.is_ok());
        if let Ok(next) = merged {
            assert!(next.maintenance_mode);
            assert_eq!(next.maintenance_message, "Scheduled deploy");
            assert!(next.feature_flags.guest_play);
            assert_eq!(next.limits.max_active_rooms_per_user, 3);
            assert_eq!(next.chat_banned_words, vec!["spam", "badword"]);
        }
    }

    #[test]
    fn contains_banned_word_matches_case_insensitively() {
        let words = vec!["spam".to_owned(), "cheat".to_owned()];
        assert!(contains_banned_word("Stop SPAMMING here", &words));
        assert!(contains_banned_word("nice Cheat!", &words));
        assert!(!contains_banned_word("Good game everyone!", &words));
        assert!(!contains_banned_word("anything", &[]));
    }

    #[test]
    fn merge_settings_rejects_excessively_long_message() {
        let current = PlatformSettingsConfig::default();
        let merged = merge_settings(
            current,
            UpdatePlatformSettingsRequest {
                maintenance_mode: None,
                maintenance_message: Some("x".repeat(MAX_MAINTENANCE_MESSAGE_CHARS + 1)),
                feature_flags: None,
                limits: None,
                chat_banned_words: None,
                hints: None,
            },
        );
        assert!(merged.is_err());
    }
}
