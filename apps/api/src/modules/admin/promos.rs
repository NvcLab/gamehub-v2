use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::FromRow;
use uuid::Uuid;

use crate::core::auth::{AdminUser, AuthUser, ModeratorUser};
use crate::core::error::AppError;
use crate::core::models_progression::{NotificationKind, UnlockSource};
use crate::core::models_pvp::{ReportStatus, ReportTargetType};
use crate::core::models_runs::AnticheatStatus;
use crate::core::state::AppState;
use crate::modules::admin::{AdminLimitQuery, clamp_limit, write_audit_log};

const PROMO_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_PROMO_CODE_LEN: usize = 48;
const MAX_PROMO_USES: i32 = 1_000_000;
const MAX_XP_REWARD: i64 = 1_000_000;
const MAX_FREEZE_REWARD: i16 = 99;
const MAX_BROADCAST_USERS: i64 = 5_000;
const MAX_REPORT_REASON_CHARS: usize = 200;
const MAX_REPORT_DETAILS_CHARS: usize = 2_000;
const MAX_NOTIFICATION_TITLE_CHARS: usize = 160;
const MAX_NOTIFICATION_BODY_CHARS: usize = 2_000;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct PromoCodeRow {
    pub id: Uuid,
    pub code: String,
    pub reward_kind: String,
    pub reward_value: String,
    pub unlock_kind: Option<String>,
    pub max_uses: i32,
    pub used_count: i32,
    pub expires_at: Option<DateTime<Utc>>,
    pub is_active: bool,
    pub note: Option<String>,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromoCodesResponse {
    pub codes: Vec<PromoCodeRow>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreatePromoCodeRequest {
    pub code: Option<String>,
    pub reward_kind: String,
    pub reward_value: String,
    pub unlock_kind: Option<String>,
    pub max_uses: Option<i32>,
    pub expires_at: Option<DateTime<Utc>>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdatePromoCodeRequest {
    pub is_active: Option<bool>,
    pub max_uses: Option<i32>,
    pub expires_at: Option<Option<DateTime<Utc>>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RedeemPromoCodeRequest {
    pub code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedeemPromoCodeResponse {
    pub ok: bool,
    pub code: String,
    pub reward_kind: String,
    pub reward_value: String,
    pub unlock_kind: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct UserRecentRunRow {
    pub id: Uuid,
    pub game_slug: String,
    pub mode_id: String,
    pub score: i64,
    pub duration_ms: i32,
    pub anticheat_status: AnticheatStatus,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct UserUnlockRow {
    pub kind: String,
    pub item_id: String,
    pub source: UnlockSource,
    pub unlocked_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminUserDetailsResponse {
    pub recent_runs: Vec<UserRecentRunRow>,
    pub unlocks: Vec<UserUnlockRow>,
    pub saves_count: i64,
    pub save_slugs: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GrantUserUnlockRequest {
    pub kind: String,
    pub item_id: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateUserReportRequest {
    pub target_user_id: Uuid,
    pub room_code: Option<String>,
    pub reason: String,
    pub details: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AdminReportRow {
    pub id: Uuid,
    pub reporter_id: Uuid,
    pub reporter_username: String,
    pub target_type: ReportTargetType,
    pub target_id: String,
    pub target_username: Option<String>,
    pub room_code: Option<String>,
    pub reason: String,
    pub details: String,
    pub status: ReportStatus,
    pub resolved_by: Option<Uuid>,
    pub resolved_by_username: Option<String>,
    pub review_note: Option<String>,
    pub created_at: DateTime<Utc>,
    pub resolved_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminReportsResponse {
    pub reports: Vec<AdminReportRow>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReviewReportRequest {
    pub status: String,
    pub review_note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SendAdminNotificationRequest {
    pub target_user_id: Option<Uuid>,
    pub title: String,
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SendAdminNotificationResponse {
    pub sent_count: i64,
}

/// Normalizes a promo code to trimmed uppercase.
#[must_use]
pub fn normalize_promo_code(raw: &str) -> String {
    raw.trim().to_ascii_uppercase()
}

/// Generates an unambiguous promo code of the form `GH-XXXX-XXXX`.
#[must_use]
pub fn generate_promo_code() -> String {
    let mut bytes = [0u8; 8];
    if getrandom::fill(&mut bytes).is_err() {
        let fallback = Uuid::new_v4();
        let raw = fallback.as_bytes();
        bytes.copy_from_slice(&raw[..8]);
    }
    let mut out = String::with_capacity(12);
    out.push_str("GH-");
    for (idx, byte) in bytes.iter().enumerate() {
        if idx == 4 {
            out.push('-');
        }
        let ch = PROMO_ALPHABET[usize::from(*byte & 31)];
        out.push(char::from(ch));
    }
    out
}

/// Computes eternal level from total XP using the platform progression curve:
/// `level = max { L >= 1 : 100 * (L + 1) * (L + 2) / 2 <= xp }`, starting at level 1.
#[must_use]
pub fn compute_level_for_xp(xp: i64) -> i32 {
    let safe_xp = xp.max(0);
    let mut lvl: i64 = 1;
    loop {
        let threshold = 100_i64
            .saturating_mul(lvl.saturating_add(1))
            .saturating_mul(lvl.saturating_add(2))
            / 2;
        if threshold > safe_xp || lvl >= i64::from(i32::MAX) {
            break;
        }
        lvl += 1;
    }
    i32::try_from(lvl).unwrap_or(i32::MAX)
}

fn validate_promo_reward(
    reward_kind: &str,
    reward_value: &str,
    unlock_kind: Option<&str>,
) -> Result<(String, String, Option<String>), AppError> {
    let kind = reward_kind.trim().to_ascii_lowercase();
    let value = reward_value.trim().to_owned();

    match kind.as_str() {
        "xp" => {
            let amount: i64 = value
                .parse()
                .map_err(|_| AppError::validation_failed("XP reward_value must be an integer"))?;
            if !(1..=MAX_XP_REWARD).contains(&amount) {
                return Err(AppError::validation_failed(
                    "XP reward_value must be between 1 and 1000000",
                ));
            }
            Ok((kind, amount.to_string(), None))
        }
        "streak_freeze" => {
            let amount: i16 = value.parse().map_err(|_| {
                AppError::validation_failed("streak_freeze reward_value must be an integer")
            })?;
            if !(1..=MAX_FREEZE_REWARD).contains(&amount) {
                return Err(AppError::validation_failed(
                    "streak_freeze reward_value must be between 1 and 99",
                ));
            }
            Ok((kind, amount.to_string(), None))
        }
        "unlock" => {
            if value.is_empty() || value.chars().count() > 100 {
                return Err(AppError::validation_failed(
                    "unlock reward_value must be between 1 and 100 characters",
                ));
            }
            let ukind = unlock_kind
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "frame".to_owned());
            if !matches!(ukind.as_str(), "frame" | "badge" | "title") {
                return Err(AppError::validation_failed(
                    "unlock_kind must be one of frame, badge, title",
                ));
            }
            Ok((kind, value, Some(ukind)))
        }
        _ => Err(AppError::validation_failed(
            "reward_kind must be one of xp, streak_freeze, unlock",
        )),
    }
}

/// `GET /api/v1/admin/promo-codes` — lists promo codes ordered by `created_at DESC`.
pub async fn list_promo_codes(
    State(state): State<AppState>,
    AdminUser(_actor): AdminUser,
    Query(query): Query<AdminLimitQuery>,
) -> Result<Json<PromoCodesResponse>, AppError> {
    let limit = clamp_limit(query.limit);
    let codes = sqlx::query_as::<_, PromoCodeRow>(
        "SELECT id, code, reward_kind, reward_value, unlock_kind, max_uses, used_count,
                expires_at, is_active, note, created_by, created_at
         FROM redeem_codes
         ORDER BY created_at DESC
         LIMIT $1",
    )
    .bind(limit)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin list_promo_codes failed");
        AppError::internal("Failed to load promo codes")
    })?;

    Ok(Json(PromoCodesResponse { codes }))
}

/// `POST /api/v1/admin/promo-codes` — creates a promo code (auto-generating if code is blank).
pub async fn create_promo_code(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Json(req): Json<CreatePromoCodeRequest>,
) -> Result<Json<PromoCodeRow>, AppError> {
    let raw_code = req.code.as_deref().map(normalize_promo_code);
    let code = match raw_code {
        Some(c) if !c.is_empty() => c,
        _ => generate_promo_code(),
    };

    if code.len() > MAX_PROMO_CODE_LEN
        || !code
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
    {
        return Err(AppError::validation_failed(
            "code must be 1..=48 ASCII alphanumeric, '-', or '_' characters",
        ));
    }

    let (reward_kind, reward_value, unlock_kind) = validate_promo_reward(
        &req.reward_kind,
        &req.reward_value,
        req.unlock_kind.as_deref(),
    )?;

    let max_uses = req.max_uses.unwrap_or(1);
    if !(1..=MAX_PROMO_USES).contains(&max_uses) {
        return Err(AppError::validation_failed(
            "max_uses must be between 1 and 1000000",
        ));
    }

    let note = req
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    if let Some(ref n) = note
        && n.chars().count() > 240
    {
        return Err(AppError::validation_failed(
            "note must be at most 240 characters",
        ));
    }

    let created = sqlx::query_as::<_, PromoCodeRow>(
        "INSERT INTO redeem_codes
             (code, reward_kind, reward_value, unlock_kind, max_uses, expires_at, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, code, reward_kind, reward_value, unlock_kind, max_uses, used_count,
                   expires_at, is_active, note, created_by, created_at",
    )
    .bind(&code)
    .bind(&reward_kind)
    .bind(&reward_value)
    .bind(&unlock_kind)
    .bind(max_uses)
    .bind(req.expires_at)
    .bind(&note)
    .bind(actor.id)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        if let sqlx::Error::Database(db_err) = &err
            && db_err.code().as_deref() == Some("23505")
        {
            return AppError::new(
                StatusCode::CONFLICT,
                "PROMO_CODE_EXISTS",
                "A promo code with this code already exists",
            );
        }
        tracing::error!(error = %err, "admin create_promo_code failed");
        AppError::internal("Failed to create promo code")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "promo_code.created",
        "redeem_code",
        &created.id.to_string(),
        json!({
            "code": created.code,
            "reward_kind": created.reward_kind,
            "reward_value": created.reward_value,
            "unlock_kind": created.unlock_kind,
            "max_uses": created.max_uses,
        }),
    )
    .await?;

    Ok(Json(created))
}

/// `PATCH /api/v1/admin/promo-codes/{id}` — toggles `is_active` or updates `max_uses`/`expires_at`.
pub async fn update_promo_code(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdatePromoCodeRequest>,
) -> Result<Json<PromoCodeRow>, AppError> {
    let current = sqlx::query_as::<_, PromoCodeRow>(
        "SELECT id, code, reward_kind, reward_value, unlock_kind, max_uses, used_count,
                expires_at, is_active, note, created_by, created_at
         FROM redeem_codes WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %id, "admin fetch promo code failed");
        AppError::internal("Failed to load promo code")
    })?
    .ok_or_else(|| AppError::not_found("Promo code not found"))?;

    let next_active = req.is_active.unwrap_or(current.is_active);
    let next_max_uses = req.max_uses.unwrap_or(current.max_uses);
    if !(1..=MAX_PROMO_USES).contains(&next_max_uses) {
        return Err(AppError::validation_failed(
            "max_uses must be between 1 and 1000000",
        ));
    }
    let next_expires_at = match req.expires_at {
        Some(explicit) => explicit,
        None => current.expires_at,
    };

    let updated = sqlx::query_as::<_, PromoCodeRow>(
        "UPDATE redeem_codes
         SET is_active = $2, max_uses = $3, expires_at = $4
         WHERE id = $1
         RETURNING id, code, reward_kind, reward_value, unlock_kind, max_uses, used_count,
                   expires_at, is_active, note, created_by, created_at",
    )
    .bind(id)
    .bind(next_active)
    .bind(next_max_uses)
    .bind(next_expires_at)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %id, "admin update promo code failed");
        AppError::internal("Failed to update promo code")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "promo_code.updated",
        "redeem_code",
        &id.to_string(),
        json!({
            "code": updated.code,
            "is_active": updated.is_active,
            "max_uses": updated.max_uses,
            "expires_at": updated.expires_at,
        }),
    )
    .await?;

    Ok(Json(updated))
}

/// `DELETE /api/v1/admin/promo-codes/{id}` — deletes a promo code.
pub async fn delete_promo_code(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let deleted_code =
        sqlx::query_scalar::<_, String>("DELETE FROM redeem_codes WHERE id = $1 RETURNING code")
            .bind(id)
            .fetch_optional(&state.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %id, "admin delete promo code failed");
                AppError::internal("Failed to delete promo code")
            })?
            .ok_or_else(|| AppError::not_found("Promo code not found"))?;

    write_audit_log(
        &state,
        actor.id,
        "promo_code.deleted",
        "redeem_code",
        &id.to_string(),
        json!({ "code": deleted_code }),
    )
    .await?;

    Ok(Json(json!({ "deleted": true, "id": id })))
}

async fn apply_promo_reward(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: Uuid,
    promo: &PromoCodeRow,
) -> Result<(), AppError> {
    match promo.reward_kind.as_str() {
        "xp" => {
            let delta: i64 = promo.reward_value.parse().map_err(|_| {
                tracing::error!(code = %promo.code, "corrupt xp reward_value in redeem_codes");
                AppError::internal("Invalid promo reward configuration")
            })?;
            let current_xp: i64 =
                sqlx::query_scalar("SELECT xp FROM users WHERE id = $1 FOR UPDATE")
                    .bind(user_id)
                    .fetch_one(&mut **tx)
                    .await
                    .map_err(|err| {
                        tracing::error!(error = %err, "failed to fetch user xp for promo");
                        AppError::internal("Failed to apply XP reward")
                    })?;
            let next_xp = current_xp.saturating_add(delta.max(0));
            let next_level = compute_level_for_xp(next_xp);
            sqlx::query("UPDATE users SET xp = $2, level = $3 WHERE id = $1")
                .bind(user_id)
                .bind(next_xp)
                .bind(next_level)
                .execute(&mut **tx)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to update user xp from promo");
                    AppError::internal("Failed to apply XP reward")
                })?;
        }
        "streak_freeze" => {
            let delta: i16 = promo.reward_value.parse().map_err(|_| {
                tracing::error!(code = %promo.code, "corrupt streak_freeze reward_value");
                AppError::internal("Invalid promo reward configuration")
            })?;
            sqlx::query(
                "UPDATE users
                 SET streak_freezes_left = LEAST(99, streak_freezes_left + $2)
                 WHERE id = $1",
            )
            .bind(user_id)
            .bind(delta.max(0))
            .execute(&mut **tx)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to update streak_freezes_left from promo");
                AppError::internal("Failed to apply streak freeze reward")
            })?;
        }
        "unlock" => {
            let kind = promo.unlock_kind.as_deref().unwrap_or("frame");
            sqlx::query(
                "INSERT INTO user_unlocks (user_id, kind, item_id, source, metadata_json)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (user_id, kind, item_id) DO NOTHING",
            )
            .bind(user_id)
            .bind(kind)
            .bind(&promo.reward_value)
            .bind(UnlockSource::RedeemCode)
            .bind(json!({ "code": promo.code }))
            .execute(&mut **tx)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to grant unlock from promo");
                AppError::internal("Failed to apply unlock reward")
            })?;
        }
        _ => {
            return Err(AppError::internal("Unsupported promo reward kind"));
        }
    }
    Ok(())
}

/// `POST /api/v1/promo-codes/redeem` — authenticated player endpoint to redeem a promo code.
pub async fn redeem_promo_code(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<RedeemPromoCodeRequest>,
) -> Result<Json<RedeemPromoCodeResponse>, AppError> {
    let code = normalize_promo_code(&req.code);
    if code.is_empty() || code.len() > MAX_PROMO_CODE_LEN {
        return Err(AppError::validation_failed("Invalid promo code"));
    }

    let mut tx = state.pg.begin().await.map_err(|err| {
        tracing::error!(error = %err, "failed to begin promo redeem transaction");
        AppError::internal("Failed to redeem promo code")
    })?;

    let promo = sqlx::query_as::<_, PromoCodeRow>(
        "SELECT id, code, reward_kind, reward_value, unlock_kind, max_uses, used_count,
                expires_at, is_active, note, created_by, created_at
         FROM redeem_codes
         WHERE code = $1
         FOR UPDATE",
    )
    .bind(&code)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to lock promo code row");
        AppError::internal("Failed to redeem promo code")
    })?
    .ok_or_else(|| AppError::not_found("Promo code not found"))?;

    if !promo.is_active {
        return Err(AppError::validation_failed(
            "Promo code is no longer active",
        ));
    }
    if let Some(expires_at) = promo.expires_at
        && expires_at <= Utc::now()
    {
        return Err(AppError::validation_failed("Promo code has expired"));
    }
    if promo.used_count >= promo.max_uses {
        return Err(AppError::validation_failed(
            "Promo code has reached its redemption limit",
        ));
    }

    let inserted_use = sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO redeem_code_uses (code_id, user_id)
         VALUES ($1, $2)
         ON CONFLICT (code_id, user_id) DO NOTHING
         RETURNING code_id",
    )
    .bind(promo.id)
    .bind(user.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to insert redeem_code_uses");
        AppError::internal("Failed to redeem promo code")
    })?;

    if inserted_use.is_none() {
        return Err(AppError::new(
            StatusCode::CONFLICT,
            "PROMO_ALREADY_REDEEMED",
            "You have already redeemed this promo code",
        ));
    }

    sqlx::query("UPDATE redeem_codes SET used_count = used_count + 1 WHERE id = $1")
        .bind(promo.id)
        .execute(&mut *tx)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "failed to increment promo used_count");
            AppError::internal("Failed to redeem promo code")
        })?;

    apply_promo_reward(&mut tx, user.id, &promo).await?;

    tx.commit().await.map_err(|err| {
        tracing::error!(error = %err, "failed to commit promo redeem transaction");
        AppError::internal("Failed to redeem promo code")
    })?;

    Ok(Json(RedeemPromoCodeResponse {
        ok: true,
        code: promo.code,
        reward_kind: promo.reward_kind,
        reward_value: promo.reward_value,
        unlock_kind: promo.unlock_kind,
    }))
}

/// `GET /api/v1/admin/users/{id}/details` — returns recent runs, unlocks, and cloud save summary.
pub async fn get_user_details(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
    Path(target_id): Path<Uuid>,
) -> Result<Json<AdminUserDetailsResponse>, AppError> {
    let exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1")
        .bind(target_id)
        .fetch_optional(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %target_id, "admin user details exists check failed");
            AppError::internal("Failed to load user details")
        })?;
    if exists.is_none() {
        return Err(AppError::not_found("User not found"));
    }

    let recent_runs = sqlx::query_as::<_, UserRecentRunRow>(
        "SELECT id, game_slug, mode_id, score, duration_ms, anticheat_status, created_at
         FROM game_runs
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 10",
    )
    .bind(target_id)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin user recent runs failed");
        AppError::internal("Failed to load user details")
    })?;

    let unlocks = sqlx::query_as::<_, UserUnlockRow>(
        "SELECT kind, item_id, source, unlocked_at
         FROM user_unlocks
         WHERE user_id = $1
         ORDER BY unlocked_at DESC",
    )
    .bind(target_id)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin user unlocks failed");
        AppError::internal("Failed to load user details")
    })?;

    let save_slugs: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT game_slug FROM game_saves WHERE user_id = $1 ORDER BY game_slug",
    )
    .bind(target_id)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin user saves query failed");
        AppError::internal("Failed to load user details")
    })?;

    let saves_count = i64::try_from(save_slugs.len()).unwrap_or(0);

    Ok(Json(AdminUserDetailsResponse {
        recent_runs,
        unlocks,
        saves_count,
        save_slugs,
    }))
}

/// `POST /api/v1/admin/users/{id}/unlocks` — grants a cosmetic unlock to a user.
pub async fn grant_user_unlock(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(target_id): Path<Uuid>,
    Json(req): Json<GrantUserUnlockRequest>,
) -> Result<Json<UserUnlockRow>, AppError> {
    let kind = req.kind.trim().to_ascii_lowercase();
    let item_id = req.item_id.trim().to_owned();

    if !matches!(kind.as_str(), "frame" | "badge" | "title") {
        return Err(AppError::validation_failed(
            "kind must be one of frame, badge, title",
        ));
    }
    if item_id.is_empty() || item_id.chars().count() > 100 {
        return Err(AppError::validation_failed(
            "item_id must be between 1 and 100 characters",
        ));
    }

    let exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1")
        .bind(target_id)
        .fetch_optional(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %target_id, "admin grant unlock user lookup failed");
            AppError::internal("Failed to grant unlock")
        })?;
    if exists.is_none() {
        return Err(AppError::not_found("User not found"));
    }

    let row = sqlx::query_as::<_, UserUnlockRow>(
        "INSERT INTO user_unlocks (user_id, kind, item_id, source, metadata_json)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, kind, item_id) DO UPDATE SET
             metadata_json = EXCLUDED.metadata_json
         RETURNING kind, item_id, source, unlocked_at",
    )
    .bind(target_id)
    .bind(&kind)
    .bind(&item_id)
    .bind(UnlockSource::Admin)
    .bind(json!({ "granted_by": actor.id }))
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin grant unlock failed");
        AppError::internal("Failed to grant unlock")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "user.unlock.granted",
        "user",
        &target_id.to_string(),
        json!({ "kind": kind, "item_id": item_id }),
    )
    .await?;

    Ok(Json(row))
}

/// `DELETE /api/v1/admin/users/{id}/unlocks/{item_id}` — revokes a user unlock by `item_id`.
pub async fn revoke_user_unlock(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path((target_id, item_id)): Path<(Uuid, String)>,
) -> Result<Json<Value>, AppError> {
    let deleted = sqlx::query_scalar::<_, String>(
        "DELETE FROM user_unlocks
         WHERE user_id = $1 AND item_id = $2
         RETURNING item_id",
    )
    .bind(target_id)
    .bind(&item_id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin revoke unlock failed");
        AppError::internal("Failed to revoke unlock")
    })?;

    if deleted.is_none() {
        return Err(AppError::not_found("Unlock not found"));
    }

    write_audit_log(
        &state,
        actor.id,
        "user.unlock.revoked",
        "user",
        &target_id.to_string(),
        json!({ "item_id": item_id }),
    )
    .await?;

    Ok(Json(json!({ "deleted": true, "item_id": item_id })))
}

/// `POST /api/v1/reports` — player endpoint to submit a user report.
pub async fn create_user_report(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<CreateUserReportRequest>,
) -> Result<Json<Value>, AppError> {
    if req.target_user_id == user.id {
        return Err(AppError::validation_failed("You cannot report yourself"));
    }

    let reason = req.reason.trim();
    if reason.is_empty() || reason.chars().count() > MAX_REPORT_REASON_CHARS {
        return Err(AppError::validation_failed(
            "reason must be between 1 and 200 characters",
        ));
    }

    let details = req.details.as_deref().map(str::trim).unwrap_or_default();
    if details.chars().count() > MAX_REPORT_DETAILS_CHARS {
        return Err(AppError::validation_failed(
            "details must be at most 2000 characters",
        ));
    }

    let room_code = req
        .room_code
        .as_deref()
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty() && s.len() <= 32);

    let target_exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1")
        .bind(req.target_user_id)
        .fetch_optional(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "report target user check failed");
            AppError::internal("Failed to submit report")
        })?;
    if target_exists.is_none() {
        return Err(AppError::not_found("Target user not found"));
    }

    let report_id: Uuid = sqlx::query_scalar(
        "INSERT INTO user_reports
             (reporter_id, target_type, target_id, room_code, reason, details, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id",
    )
    .bind(user.id)
    .bind(ReportTargetType::User)
    .bind(req.target_user_id.to_string())
    .bind(&room_code)
    .bind(reason)
    .bind(details)
    .bind(ReportStatus::Open)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to insert user_report");
        AppError::internal("Failed to submit report")
    })?;

    Ok(Json(json!({ "id": report_id, "status": "open" })))
}

/// `GET /api/v1/admin/reports` — lists user reports with reporter and target usernames.
pub async fn list_admin_reports(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
    Query(query): Query<AdminLimitQuery>,
) -> Result<Json<AdminReportsResponse>, AppError> {
    let limit = clamp_limit(query.limit);
    let reports = sqlx::query_as::<_, AdminReportRow>(
        "SELECT r.id,
                r.reporter_id,
                ru.username AS reporter_username,
                r.target_type,
                r.target_id,
                tu.username AS target_username,
                r.room_code,
                r.reason,
                r.details,
                r.status,
                r.resolved_by,
                rev.username AS resolved_by_username,
                r.review_note,
                r.created_at,
                r.resolved_at
         FROM user_reports r
         JOIN users ru ON ru.id = r.reporter_id
         LEFT JOIN users tu ON r.target_type = 'user' AND tu.id::text = r.target_id
         LEFT JOIN users rev ON rev.id = r.resolved_by
         ORDER BY CASE WHEN r.status = 'open' THEN 0 ELSE 1 END, r.created_at DESC
         LIMIT $1",
    )
    .bind(limit)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin list_admin_reports failed");
        AppError::internal("Failed to load reports")
    })?;

    Ok(Json(AdminReportsResponse { reports }))
}

/// `PATCH /api/v1/admin/reports/{id}` — resolves or dismisses a user report.
pub async fn review_admin_report(
    State(state): State<AppState>,
    ModeratorUser(actor): ModeratorUser,
    Path(report_id): Path<Uuid>,
    Json(req): Json<ReviewReportRequest>,
) -> Result<Json<Value>, AppError> {
    let next_status = match req.status.trim().to_ascii_lowercase().as_str() {
        "resolved" => ReportStatus::Resolved,
        "dismissed" => ReportStatus::Dismissed,
        _ => {
            return Err(AppError::validation_failed(
                "status must be 'resolved' or 'dismissed'",
            ));
        }
    };

    let review_note = req
        .review_note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let updated = sqlx::query_scalar::<_, Uuid>(
        "UPDATE user_reports
         SET status = $2,
             resolved_by = $3,
             review_note = $4,
             resolved_at = now()
         WHERE id = $1
         RETURNING id",
    )
    .bind(report_id)
    .bind(next_status)
    .bind(actor.id)
    .bind(&review_note)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %report_id, "admin review report failed");
        AppError::internal("Failed to review report")
    })?;

    if updated.is_none() {
        return Err(AppError::not_found("Report not found"));
    }

    write_audit_log(
        &state,
        actor.id,
        "report.reviewed",
        "user_report",
        &report_id.to_string(),
        json!({
            "status": next_status.as_str(),
            "review_note": review_note,
        }),
    )
    .await?;

    Ok(Json(json!({
        "id": report_id,
        "status": next_status.as_str(),
    })))
}

/// `POST /api/v1/admin/notifications/send` — sends a direct or broadcast system notification.
pub async fn send_admin_notification(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Json(req): Json<SendAdminNotificationRequest>,
) -> Result<Json<SendAdminNotificationResponse>, AppError> {
    let title = req.title.trim();
    let body = req.body.trim();

    if title.is_empty() || title.chars().count() > MAX_NOTIFICATION_TITLE_CHARS {
        return Err(AppError::validation_failed(
            "title must be between 1 and 160 characters",
        ));
    }
    if body.is_empty() || body.chars().count() > MAX_NOTIFICATION_BODY_CHARS {
        return Err(AppError::validation_failed(
            "body must be between 1 and 2000 characters",
        ));
    }

    let payload = json!({
        "title": title,
        "body": body,
    });

    let sent_count: i64 = if let Some(target_user_id) = req.target_user_id {
        let exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1")
            .bind(target_user_id)
            .fetch_optional(&state.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %target_user_id, "admin notification user check failed");
                AppError::internal("Failed to send notification")
            })?;
        if exists.is_none() {
            return Err(AppError::not_found("Target user not found"));
        }

        let res = sqlx::query(
            "INSERT INTO notifications (user_id, kind, payload_json)
             VALUES ($1, $2, $3)",
        )
        .bind(target_user_id)
        .bind(NotificationKind::System)
        .bind(&payload)
        .execute(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %target_user_id, "admin direct notification insert failed");
            AppError::internal("Failed to send notification")
        })?;
        i64::try_from(res.rows_affected()).unwrap_or(1)
    } else {
        let res = sqlx::query(
            "INSERT INTO notifications (user_id, kind, payload_json)
             SELECT id, $1, $2
             FROM users
             WHERE is_banned = false
             ORDER BY last_seen_at DESC
             LIMIT $3",
        )
        .bind(NotificationKind::System)
        .bind(&payload)
        .bind(MAX_BROADCAST_USERS)
        .execute(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "admin broadcast notification insert failed");
            AppError::internal("Failed to send broadcast notification")
        })?;
        i64::try_from(res.rows_affected()).unwrap_or(0)
    };

    write_audit_log(
        &state,
        actor.id,
        "notification.sent",
        if req.target_user_id.is_some() {
            "user"
        } else {
            "broadcast"
        },
        &req.target_user_id
            .map_or_else(|| "all".to_owned(), |id| id.to_string()),
        json!({
            "title": title,
            "sent_count": sent_count,
        }),
    )
    .await?;

    Ok(Json(SendAdminNotificationResponse { sent_count }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_promo_code_trims_and_uppercases() {
        assert_eq!(normalize_promo_code("  gh-ab12-cd34 \n"), "GH-AB12-CD34");
        assert_eq!(normalize_promo_code("welcome2026"), "WELCOME2026");
        assert_eq!(normalize_promo_code("   "), "");
    }

    #[test]
    fn generate_promo_code_matches_format_and_unambiguous_alphabet() {
        for _ in 0..32 {
            let code = generate_promo_code();
            assert_eq!(code.len(), 12);
            assert!(code.starts_with("GH-"));
            assert_eq!(code.as_bytes()[7], b'-');
            for (idx, byte) in code.bytes().enumerate() {
                if idx < 3 || idx == 7 {
                    continue;
                }
                assert!(
                    PROMO_ALPHABET.contains(&byte),
                    "unexpected char {} in generated code {code}",
                    char::from(byte)
                );
            }
        }
    }

    #[test]
    fn compute_level_for_xp_follows_progression_curve() {
        assert_eq!(compute_level_for_xp(-100), 1);
        assert_eq!(compute_level_for_xp(0), 1);
        assert_eq!(compute_level_for_xp(299), 1);
        // 100 * (1+1) * (1+2) / 2 = 300 -> level 2
        assert_eq!(compute_level_for_xp(300), 2);
        assert_eq!(compute_level_for_xp(599), 2);
        // 100 * (2+1) * (2+2) / 2 = 600 -> level 3
        assert_eq!(compute_level_for_xp(600), 3);
        // 100 * (3+1) * (3+2) / 2 = 1000 -> level 4
        assert_eq!(compute_level_for_xp(1000), 4);
    }

    #[test]
    fn validate_promo_reward_handles_all_kinds() {
        assert!(validate_promo_reward("xp", "500", None).is_ok());
        assert!(validate_promo_reward("xp", "0", None).is_err());
        assert!(validate_promo_reward("streak_freeze", "3", None).is_ok());
        assert!(validate_promo_reward("streak_freeze", "100", None).is_err());
        assert_eq!(
            validate_promo_reward("unlock", "frame:neon_gold", None).ok(),
            Some((
                "unlock".to_owned(),
                "frame:neon_gold".to_owned(),
                Some("frame".to_owned())
            ))
        );
        assert!(validate_promo_reward("unlock", "badge:vip", Some("badge")).is_ok());
        assert!(validate_promo_reward("unlock", "x", Some("invalid")).is_err());
        assert!(validate_promo_reward("coins", "10", None).is_err());
    }
}
