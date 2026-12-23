use std::fmt::Write as _;

use fred::clients::Client as ValkeyClient;
use fred::prelude::KeysInterface;
use fred::types::Expiration;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use crate::core::auth::{
    AuthFuture, MAX_PROFILE_JSON_DEPTH, UserRepository, VerifiedIdentity, WS_TICKET_KEY_PREFIX,
    WsTicketStore,
};
use crate::core::error::AppError;
use crate::core::models::{UserRecord, UserRole};

/// Maximum serialized size of a stored `profile_json` document (64 KiB).
const MAX_STORED_PROFILE_JSON_BYTES: usize = 64 * 1024;

const MAX_USERNAME_LEN: usize = 24;
const MIN_USERNAME_LEN: usize = 3;
const MAX_DISPLAY_NAME_LEN: usize = 64;
const MAX_USERNAME_INSERT_ATTEMPTS: usize = 6;
const PG_UNIQUE_VIOLATION_CODE: &str = "23505";

/// Production [`UserRepository`] backed by `PostgreSQL` 18 (`sqlx` runtime queries for offline builds).
#[derive(Clone)]
pub struct PgUserRepository {
    pg: PgPool,
}

impl PgUserRepository {
    pub const fn new(pg: PgPool) -> Self {
        Self { pg }
    }
}

impl UserRepository for PgUserRepository {
    fn upsert_from_identity<'a>(
        &'a self,
        identity: &'a VerifiedIdentity,
        resolved_role: UserRole,
    ) -> AuthFuture<'a, UserRecord> {
        Box::pin(async move {
            let clean_display_name = identity
                .display_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| truncate_chars(s, MAX_DISPLAY_NAME_LEN));
            let clean_avatar = identity
                .avatar_url
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let clean_username = sanitize_optional_username(identity.username.as_deref());
            let idwick_profile_patch = build_idwick_profile_patch(identity);
            let normalized_locale = normalize_supported_locale(identity.locale.as_deref());

            if let Some(user) = self
                .update_existing_user(
                    identity,
                    resolved_role,
                    clean_display_name.as_deref(),
                    clean_avatar,
                    clean_username.as_deref(),
                    idwick_profile_patch.as_ref(),
                    normalized_locale,
                )
                .await?
            {
                return Ok(user);
            }

            self.insert_new_user(
                identity,
                resolved_role,
                clean_display_name.as_deref(),
                clean_avatar,
                idwick_profile_patch.as_ref(),
                normalized_locale,
            )
            .await
        })
    }

    fn find_by_id(&self, user_id: Uuid) -> AuthFuture<'_, Option<UserRecord>> {
        Box::pin(async move {
            sqlx::query_as::<_, UserRecord>("SELECT * FROM users WHERE id = $1")
                .bind(user_id)
                .fetch_optional(&self.pg)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, user_id = %user_id, "failed to query user by id");
                    AppError::internal("Failed to query user")
                })
        })
    }

    fn patch_profile_json(&self, user_id: Uuid, patch: Value) -> AuthFuture<'_, UserRecord> {
        Box::pin(async move {
            let mut tx = self.pg.begin().await.map_err(|err| {
                tracing::error!(error = %err, "failed to start profile patch transaction");
                AppError::internal("Failed to update profile")
            })?;

            let current: Option<Value> = sqlx::query_scalar(
                "SELECT profile_json FROM users WHERE id = $1 FOR UPDATE",
            )
            .bind(user_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, user_id = %user_id, "failed to lock profile_json");
                AppError::internal("Failed to update profile")
            })?;

            let Some(mut merged) = current else {
                return Err(AppError::not_found("User not found"));
            };

            merge_profile_json(&mut merged, &patch)?;

            let updated: UserRecord = sqlx::query_as(
                "UPDATE users
                 SET profile_json = $2,
                     last_seen_at = now()
                 WHERE id = $1
                 RETURNING *",
            )
            .bind(user_id)
            .bind(&merged)
            .fetch_one(&mut *tx)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, user_id = %user_id, "failed to save profile_json");
                AppError::internal("Failed to update profile")
            })?;

            tx.commit().await.map_err(|err| {
                tracing::error!(error = %err, user_id = %user_id, "failed to commit profile_json");
                AppError::internal("Failed to update profile")
            })?;

            Ok(updated)
        })
    }
}

impl PgUserRepository {
    #[allow(clippy::too_many_arguments)]
    async fn update_existing_user(
        &self,
        identity: &VerifiedIdentity,
        resolved_role: UserRole,
        clean_display_name: Option<&str>,
        clean_avatar: Option<&str>,
        clean_username: Option<&str>,
        idwick_profile_patch: Option<&Value>,
        normalized_locale: Option<&str>,
    ) -> Result<Option<UserRecord>, AppError> {
        let updated_result: Result<Option<UserRecord>, sqlx::Error> = sqlx::query_as(
            "UPDATE users
             SET username = COALESCE($5, username),
                 display_name = COALESCE($2, display_name),
                 avatar_url = COALESCE($3, avatar_url),
                 role = CASE WHEN $4 = 'user'::user_role THEN users.role ELSE $4 END,
                 profile_json = CASE
                     WHEN $6::jsonb IS NOT NULL THEN
                         CASE
                             WHEN $7::text IS NOT NULL AND (
                                 NOT (users.profile_json ? 'locale')
                                 OR (users.profile_json->>'idwick_locale') IS DISTINCT FROM ($6->>'idwick_locale')
                             ) THEN (users.profile_json || $6::jsonb) || jsonb_build_object('locale', $7::text)
                             ELSE users.profile_json || $6::jsonb
                         END
                     ELSE users.profile_json
                 END,
                 last_seen_at = now()
             WHERE idwick_sub = $1
             RETURNING *",
        )
        .bind(&identity.sub)
        .bind(clean_display_name)
        .bind(clean_avatar)
        .bind(resolved_role)
        .bind(clean_username)
        .bind(idwick_profile_patch)
        .bind(normalized_locale)
        .fetch_optional(&self.pg)
        .await;

        match updated_result {
            Ok(record) => Ok(record),
            Err(err) if is_pg_unique_violation(&err) => {
                tracing::debug!(
                    sub = %identity.sub,
                    "username sync collided with existing user; keeping current username"
                );
                sqlx::query_as(
                    "UPDATE users
                     SET display_name = COALESCE($2, display_name),
                         avatar_url = COALESCE($3, avatar_url),
                         role = $4,
                         profile_json = CASE
                             WHEN $5::jsonb IS NOT NULL THEN
                                 CASE
                                     WHEN $6::text IS NOT NULL AND (
                                         NOT (users.profile_json ? 'locale')
                                         OR (users.profile_json->>'idwick_locale') IS DISTINCT FROM ($5->>'idwick_locale')
                                     ) THEN (users.profile_json || $5::jsonb) || jsonb_build_object('locale', $6::text)
                                     ELSE users.profile_json || $5::jsonb
                                 END
                             ELSE users.profile_json
                         END,
                         last_seen_at = now()
                     WHERE idwick_sub = $1
                     RETURNING *",
                )
                .bind(&identity.sub)
                .bind(clean_display_name)
                .bind(clean_avatar)
                .bind(resolved_role)
                .bind(idwick_profile_patch)
                .bind(normalized_locale)
                .fetch_optional(&self.pg)
                .await
                .map_err(|fallback_err| {
                    tracing::error!(error = %fallback_err, "failed to update user projection");
                    AppError::internal("Failed to persist user profile")
                })
            }
            Err(err) => {
                tracing::error!(error = %err, "failed to update user projection");
                Err(AppError::internal("Failed to persist user profile"))
            }
        }
    }

    async fn insert_new_user(
        &self,
        identity: &VerifiedIdentity,
        resolved_role: UserRole,
        clean_display_name: Option<&str>,
        clean_avatar: Option<&str>,
        idwick_profile_patch: Option<&Value>,
        normalized_locale: Option<&str>,
    ) -> Result<UserRecord, AppError> {
        let base_username = derive_base_username(identity);
        let insert_display_name = clean_display_name
            .map(str::to_owned)
            .or_else(|| {
                identity
                    .username
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| truncate_chars(s, MAX_DISPLAY_NAME_LEN))
            })
            .unwrap_or_else(|| base_username.clone());

        let mut initial_profile = Map::new();
        if let Some(Value::Object(map)) = idwick_profile_patch {
            for (k, v) in map {
                initial_profile.insert(k.clone(), v.clone());
            }
        }
        if let Some(loc) = normalized_locale {
            initial_profile.insert("locale".to_owned(), Value::String(loc.to_owned()));
        }
        let initial_profile_json = Value::Object(initial_profile);

        for attempt in 0..MAX_USERNAME_INSERT_ATTEMPTS {
            let candidate = candidate_username(&base_username, &identity.sub, attempt)?;
            let inserted: Result<UserRecord, sqlx::Error> = sqlx::query_as(
                "INSERT INTO users (idwick_sub, username, display_name, avatar_url, role, profile_json, last_seen_at)
                 VALUES ($1, $2, $3, $4, $5, $6, now())
                 ON CONFLICT (idwick_sub) DO UPDATE
                 SET display_name = COALESCE($7, users.display_name),
                     avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url),
                     role = EXCLUDED.role,
                     profile_json = users.profile_json || EXCLUDED.profile_json,
                     last_seen_at = now()
                 RETURNING *",
            )
            .bind(&identity.sub)
            .bind(&candidate)
            .bind(&insert_display_name)
            .bind(clean_avatar)
            .bind(resolved_role)
            .bind(&initial_profile_json)
            .bind(clean_display_name)
            .fetch_one(&self.pg)
            .await;

            match inserted {
                Ok(user) => return Ok(user),
                Err(err) if is_pg_unique_violation(&err) => {
                    tracing::debug!(
                        attempt,
                        candidate = %candidate,
                        "username collision during user upsert, retrying with suffix"
                    );
                }
                Err(err) => {
                    tracing::error!(error = %err, "failed to insert user projection");
                    return Err(AppError::internal("Failed to persist user profile"));
                }
            }
        }

        tracing::error!(sub = %identity.sub, "exhausted username collision retries");
        Err(AppError::internal("Failed to allocate unique username"))
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct StoredWsTicket {
    user_id: Uuid,
}

/// Production [`WsTicketStore`] backed by `Valkey` 9 (`SET EX 15` and atomic `GETDEL`).
#[derive(Clone)]
pub struct ValkeyWsTicketStore {
    valkey: ValkeyClient,
}

impl ValkeyWsTicketStore {
    pub const fn new(valkey: ValkeyClient) -> Self {
        Self { valkey }
    }

    fn key(ticket: &str) -> String {
        format!("{WS_TICKET_KEY_PREFIX}{ticket}")
    }
}

impl WsTicketStore for ValkeyWsTicketStore {
    fn store_ticket<'a>(
        &'a self,
        ticket: &'a str,
        user_id: Uuid,
        ttl_secs: u64,
    ) -> AuthFuture<'a, ()> {
        Box::pin(async move {
            let ttl_i64 = i64::try_from(ttl_secs).unwrap_or(15).max(1);
            let payload = serde_json::to_string(&StoredWsTicket { user_id }).map_err(|err| {
                tracing::error!(error = %err, "failed to serialize ws ticket payload");
                AppError::internal("Failed to issue WebSocket ticket")
            })?;
            let key = Self::key(ticket);

            self.valkey
                .set::<(), _, _>(key, payload, Some(Expiration::EX(ttl_i64)), None, false)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to store ws ticket in Valkey");
                    AppError::service_unavailable("Session store temporarily unavailable")
                })?;

            Ok(())
        })
    }

    fn consume_ticket<'a>(&'a self, ticket: &'a str) -> AuthFuture<'a, Option<Uuid>> {
        Box::pin(async move {
            let key = Self::key(ticket);
            let raw: Option<String> = self.valkey.getdel(key).await.map_err(|err| {
                tracing::error!(error = %err, "failed to consume ws ticket via GETDEL");
                AppError::service_unavailable("Session store temporarily unavailable")
            })?;

            let Some(json_payload) = raw else {
                return Ok(None);
            };

            let parsed: StoredWsTicket = serde_json::from_str(&json_payload).map_err(|err| {
                tracing::error!(error = %err, "corrupted ws ticket payload in Valkey");
                AppError::internal("Corrupted WebSocket ticket")
            })?;

            Ok(Some(parsed.user_id))
        })
    }
}

/// Validates and recursively merges a JSON object patch into an existing `profile_json` document.
pub fn merge_profile_json(target: &mut Value, patch: &Value) -> Result<(), AppError> {
    if !patch.is_object() {
        return Err(AppError::validation_failed(
            "Profile patch must be a JSON object",
        ));
    }
    if json_depth(patch) > MAX_PROFILE_JSON_DEPTH {
        return Err(AppError::validation_failed(format!(
            "Profile patch exceeds maximum nesting depth of {MAX_PROFILE_JSON_DEPTH}"
        )));
    }
    if !target.is_object() {
        *target = Value::Object(Map::new());
    }

    apply_json_merge(target, patch);

    let encoded_len = serde_json::to_vec(target)
        .map(|bytes| bytes.len())
        .map_err(|err| {
            tracing::error!(error = %err, "failed to measure merged profile_json size");
            AppError::internal("Failed to serialize profile")
        })?;
    if encoded_len > MAX_STORED_PROFILE_JSON_BYTES {
        return Err(AppError::payload_too_large(
            "Merged profile_json exceeds 64 KiB storage limit",
        ));
    }

    Ok(())
}

fn apply_json_merge(target: &mut Value, patch: &Value) {
    let (Some(target_map), Some(patch_map)) = (target.as_object_mut(), patch.as_object()) else {
        return;
    };

    for (key, value) in patch_map {
        if value.is_null() {
            target_map.remove(key);
        } else if value.is_object() {
            let entry = target_map
                .entry(key.clone())
                .or_insert_with(|| Value::Object(Map::new()));
            if !entry.is_object() {
                *entry = Value::Object(Map::new());
            }
            apply_json_merge(entry, value);
        } else {
            target_map.insert(key.clone(), value.clone());
        }
    }
}

fn json_depth(value: &Value) -> usize {
    match value {
        Value::Object(map) => 1 + map.values().map(json_depth).max().unwrap_or(0),
        Value::Array(items) => 1 + items.iter().map(json_depth).max().unwrap_or(0),
        _ => 1,
    }
}

fn sanitize_optional_username(raw: Option<&str>) -> Option<String> {
    let source = raw?.trim();
    let sanitized: String = source
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_' || *ch == '-')
        .map(|ch| ch.to_ascii_lowercase())
        .take(MAX_USERNAME_LEN)
        .collect();
    let trimmed = sanitized.trim_matches(|ch| ch == '_' || ch == '-');
    if trimmed.len() >= MIN_USERNAME_LEN {
        Some(trimmed.to_owned())
    } else {
        None
    }
}

fn normalize_supported_locale(raw: Option<&str>) -> Option<&'static str> {
    let trimmed = raw?.trim().to_ascii_lowercase();
    if trimmed == "ru" || trimmed.starts_with("ru-") || trimmed.starts_with("ru_") {
        return Some("ru");
    }
    if trimmed == "en" || trimmed.starts_with("en-") || trimmed.starts_with("en_") {
        return Some("en");
    }
    None
}

fn build_idwick_profile_patch(identity: &VerifiedIdentity) -> Option<Value> {
    let mut map = Map::new();
    if let Some(locale) = identity
        .locale
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        map.insert("idwick_locale".to_owned(), Value::String(locale.to_owned()));
    }
    if let Some(zoneinfo) = identity
        .zoneinfo
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        map.insert("zoneinfo".to_owned(), Value::String(zoneinfo.to_owned()));
    }
    if map.is_empty() {
        None
    } else {
        Some(Value::Object(map))
    }
}

fn derive_base_username(identity: &VerifiedIdentity) -> String {
    let source = identity
        .username
        .as_deref()
        .or(identity.display_name.as_deref())
        .unwrap_or("");

    let sanitized: String = source
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_' || *ch == '-')
        .map(|ch| ch.to_ascii_lowercase())
        .take(MAX_USERNAME_LEN)
        .collect();
    let trimmed = sanitized.trim_matches(|ch| ch == '_' || ch == '-');

    if trimmed.len() >= MIN_USERNAME_LEN {
        return trimmed.to_owned();
    }

    format!("player_{}", short_sub_hash(&identity.sub, 8))
}

fn candidate_username(base: &str, sub: &str, attempt: usize) -> Result<String, AppError> {
    if attempt == 0 {
        return Ok(base.to_owned());
    }

    let suffix = if attempt == 1 {
        short_sub_hash(sub, 4)
    } else {
        random_hex_suffix(3)?
    };

    let prefix_limit = MAX_USERNAME_LEN.saturating_sub(suffix.len() + 1);
    let prefix = truncate_chars(base, prefix_limit);
    Ok(format!("{prefix}_{suffix}"))
}

fn short_sub_hash(sub: &str, hex_len: usize) -> String {
    let digest = Sha256::digest(sub.as_bytes());
    let mut out = String::with_capacity(hex_len);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
        if out.len() >= hex_len {
            out.truncate(hex_len);
            break;
        }
    }
    out
}

fn random_hex_suffix(byte_len: usize) -> Result<String, AppError> {
    let mut bytes = vec![0_u8; byte_len];
    getrandom::fill(&mut bytes).map_err(|err| {
        tracing::error!(error = %err, "CSPRNG failure while generating username suffix");
        AppError::internal("Failed to allocate unique username")
    })?;
    let mut out = String::with_capacity(byte_len * 2);
    for byte in bytes {
        let _ = write!(&mut out, "{byte:02x}");
    }
    Ok(out)
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    input.chars().take(max_chars).collect()
}

fn is_pg_unique_violation(err: &sqlx::Error) -> bool {
    err.as_database_error()
        .and_then(sqlx::error::DatabaseError::code)
        .is_some_and(|code| code == PG_UNIQUE_VIOLATION_CODE)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn merges_profile_json_recursively_and_rejects_non_object()
    -> Result<(), Box<dyn std::error::Error>> {
        let mut current = json!({
            "theme": "dark",
            "controls": { "das_ms": 133, "arr_ms": 33 },
            "legacy": true
        });
        let patch = json!({
            "controls": { "arr_ms": 16, "sdf": 20 },
            "legacy": null,
            "favorites": ["tetris", "snake"]
        });

        merge_profile_json(&mut current, &patch)?;
        assert_eq!(
            current,
            json!({
                "theme": "dark",
                "controls": { "das_ms": 133, "arr_ms": 16, "sdf": 20 },
                "favorites": ["tetris", "snake"]
            })
        );

        let non_obj = merge_profile_json(&mut current, &json!(["not", "an", "object"]));
        assert!(matches!(non_obj, Err(err) if err.code() == "validation_failed"));
        Ok(())
    }
}
