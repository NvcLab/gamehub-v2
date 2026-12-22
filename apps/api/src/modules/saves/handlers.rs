use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use chrono::Utc;
use serde_json::{Value, json};

use crate::core::auth::AuthUser;
use crate::core::error::{AppError, ErrorEnvelope};
use crate::core::models_runs::MAX_GAME_SAVE_PAYLOAD_BYTES;
use crate::core::state::AppState;
use crate::modules::saves::dto::{
    DeleteGameSaveResponse, GameSaveResponse, MAX_DEVICE_LABEL_BYTES, PutGameSaveRequest,
};
use crate::modules::saves::repo::{SaveUpsertOutcome, UpsertSaveParams};

/// Maximum accepted raw HTTP request body size for `PUT /api/v1/games/{slug}/save` (384 KiB).
///
/// Gives enough headroom above the 256 KiB `payload_json` limit for envelope fields and
/// pretty-printed whitespace while rejecting abusive request bodies with `413 payload_too_large`.
const MAX_SAVE_HTTP_BODY_BYTES: usize = 384 * 1024;

/// Loads the authenticated user's cloud save for a game, including server-computed `elapsed_sec`
/// for offline progression.
#[utoipa::path(
    get,
    path = "/api/v1/games/{slug}/save",
    tag = "saves",
    params(
        ("slug" = String, Path, description = "Unique kebab-case game slug")
    ),
    responses(
        (status = 200, description = "Persisted cloud save with elapsed offline seconds", body = GameSaveResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 404, description = "Game or cloud save not found", body = ErrorEnvelope),
    )
)]
pub async fn get_game_save(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(slug): Path<String>,
) -> Result<Json<GameSaveResponse>, AppError> {
    let game = state
        .catalog_repo
        .get_enabled_game(slug.trim())
        .await?
        .ok_or_else(|| AppError::not_found("Game not found or disabled"))?;

    let save = state
        .saves_repo
        .get_save(user.id, &game.slug)
        .await?
        .ok_or_else(|| AppError::not_found("Cloud save not found"))?;

    Ok(Json(GameSaveResponse::from_record_at(save, Utc::now())))
}

/// Persists a cloud save with optimistic revision locking (`expected_revision`).
///
/// Returns `409 save_revision_conflict` containing server revision metadata and payload when the
/// server save has advanced past `expected_revision` and `force` is `false`.
#[utoipa::path(
    put,
    path = "/api/v1/games/{slug}/save",
    tag = "saves",
    params(
        ("slug" = String, Path, description = "Unique kebab-case game slug")
    ),
    request_body = PutGameSaveRequest,
    responses(
        (status = 200, description = "Cloud save stored with incremented revision", body = GameSaveResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 404, description = "Game not found or disabled", body = ErrorEnvelope),
        (status = 409, description = "Revision conflict with newer cloud save", body = ErrorEnvelope),
        (status = 413, description = "Cloud save payload exceeds 256 KiB limit", body = ErrorEnvelope),
        (status = 422, description = "Invalid cloud save request parameters", body = ErrorEnvelope),
    )
)]
pub async fn put_game_save(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(slug): Path<String>,
    body: Bytes,
) -> Result<Json<GameSaveResponse>, AppError> {
    if body.len() > MAX_SAVE_HTTP_BODY_BYTES {
        return Err(AppError::payload_too_large(
            "Cloud save payload exceeds 256 KiB limit",
        ));
    }

    let req: PutGameSaveRequest = serde_json::from_slice(&body)
        .map_err(|_| AppError::validation_failed("Request body must be valid JSON"))?;

    if req.schema_version < 1 {
        return Err(AppError::validation_failed("schema_version must be >= 1"));
    }
    if req.expected_revision < 0 {
        return Err(AppError::validation_failed(
            "expected_revision must be >= 0",
        ));
    }

    let device_label = req.device_label.trim().to_owned();
    if device_label.len() > MAX_DEVICE_LABEL_BYTES {
        return Err(AppError::validation_failed(format!(
            "device_label must not exceed {MAX_DEVICE_LABEL_BYTES} bytes"
        )));
    }

    let serialized_len = serde_json::to_vec(&req.payload_json)
        .map_err(|_| AppError::validation_failed("payload_json must be valid JSON"))?
        .len();
    if serialized_len > MAX_GAME_SAVE_PAYLOAD_BYTES {
        return Err(AppError::payload_too_large(
            "Cloud save payload exceeds 256 KiB limit",
        ));
    }

    let game = state
        .catalog_repo
        .get_enabled_game(slug.trim())
        .await?
        .ok_or_else(|| AppError::not_found("Game not found or disabled"))?;

    let outcome = state
        .saves_repo
        .upsert_save(UpsertSaveParams {
            user_id: user.id,
            game_slug: game.slug,
            schema_version: req.schema_version,
            expected_revision: req.expected_revision,
            device_label,
            payload_json: req.payload_json,
            force: req.force,
        })
        .await?;

    match outcome {
        SaveUpsertOutcome::Saved(saved) => Ok(Json(GameSaveResponse {
            schema_version: saved.schema_version,
            revision: saved.revision,
            device_label: saved.device_label,
            payload_json: saved.payload_json,
            updated_at: saved.updated_at,
            elapsed_sec: 0,
        })),
        SaveUpsertOutcome::Conflict(server) => Err(AppError::save_revision_conflict(json!({
            "server_revision": server.revision,
            "server_device": server.device_label,
            "server_updated_at": server.updated_at,
            "server_payload_json": server.payload_json,
        }))),
        SaveUpsertOutcome::ConflictMissing => Err(AppError::save_revision_conflict(json!({
            "server_revision": 0,
            "server_device": "",
            "server_updated_at": Value::Null,
            "server_payload_json": Value::Null,
        }))),
    }
}

/// Deletes the authenticated user's cloud save for a game.
#[utoipa::path(
    delete,
    path = "/api/v1/games/{slug}/save",
    tag = "saves",
    params(
        ("slug" = String, Path, description = "Unique kebab-case game slug")
    ),
    responses(
        (status = 200, description = "Cloud save deletion result", body = DeleteGameSaveResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 404, description = "Game not found or disabled", body = ErrorEnvelope),
    )
)]
pub async fn delete_game_save(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(slug): Path<String>,
) -> Result<Json<DeleteGameSaveResponse>, AppError> {
    let game = state
        .catalog_repo
        .get_enabled_game(slug.trim())
        .await?
        .ok_or_else(|| AppError::not_found("Game not found or disabled"))?;

    let deleted = state.saves_repo.delete_save(user.id, &game.slug).await?;
    Ok(Json(DeleteGameSaveResponse { deleted }))
}
