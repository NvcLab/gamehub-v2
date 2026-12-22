use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD};
use chrono::{DateTime, NaiveDate, Utc};
use http::StatusCode;
use http::header::{CONTENT_TYPE, HeaderValue};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::core::auth::{AuthPrincipal, AuthUser, OptionalAuth};
use crate::core::error::{AppError, ErrorEnvelope};
use crate::core::events::DomainEvent;
use crate::core::models::UserRole;
use crate::core::models_runs::{AnticheatStatus, MAX_REPLAY_BLOB_BYTES};
use crate::core::state::AppState;
use crate::modules::achievements::{
    AchievementEvaluationSummary, RunAchievementInput, UnlockedAchievementDto,
    evaluate_run_achievements_for_state,
};
use crate::modules::anticheat::{
    AnticheatStrategy, MAX_DECODED_REPLAY_BYTES, ValidationInput, compress_zstd,
    decompress_zstd_bounded,
};
use crate::modules::catalog::GameCatalogDetail;
use crate::modules::leaderboards::RecordScoreParams;
use crate::modules::progression::{
    VerifiedRunXpParams, award_verified_run_xp, extract_min_score_for_xp,
};
use crate::modules::runs::dto::{
    PlaytimeResponse, RecordPlaytimeRequest, RunDetailResponse, StartRunRequest, StartRunResponse,
    SubmitRunRequest, SubmitRunResponse,
};
use crate::modules::runs::repo::InsertRunParams;
use crate::modules::runs::token_store::{
    MAX_PLAYTIME_DELTA_SEC, RUN_TOKEN_TTL_SECS, RunTokenPayload, derive_daily_seed,
    generate_run_seed, generate_run_token,
};

/// Maximum accepted raw JSON body size for `POST /api/v1/runs/submit` (256 KiB).
///
/// Accommodates either a 64 KiB zstd-compressed replay or a 128 KiB raw SDK `"GHR1"` replay
/// base64-encoded (~175 KiB) plus 32 KiB metadata while cleanly rejecting oversized bodies
/// with `413 payload_too_large`.
const MAX_SUBMIT_JSON_BODY_BYTES: usize = 256 * 1024;

/// Maximum serialized size of `metadata` attached to a run submission (32 KiB).
const MAX_RUN_METADATA_BYTES: usize = 32 * 1024;

/// Binary magic header emitted by `@gamehub/game-sdk`'s uncompressed `ReplayRecorder` (`"GHR1"`).
const GHR1_MAGIC: &[u8; 4] = b"GHR1";

/// Maximum base64 character length that can decode to `<= 128 KiB` (raw `"GHR1"` replay limit).
const MAX_REPLAY_B64_LEN: usize = MAX_DECODED_REPLAY_BYTES.div_ceil(3) * 4;

/// Starts a solo or Daily run, returning a one-time 4-hour `run_token` and deterministic `seed`.
#[utoipa::path(
    post,
    path = "/api/v1/runs/start",
    tag = "runs",
    request_body = StartRunRequest,
    responses(
        (status = 200, description = "Run token and seed issued", body = StartRunResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 403, description = "Game is server-authoritative only or user is banned", body = ErrorEnvelope),
        (status = 404, description = "Game, mode, or challenge run not found", body = ErrorEnvelope),
        (status = 422, description = "Invalid run start parameters", body = ErrorEnvelope),
        (status = 503, description = "Session store temporarily unavailable", body = ErrorEnvelope),
    )
)]
pub async fn start_run(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<StartRunRequest>,
) -> Result<Json<StartRunResponse>, AppError> {
    let slug = req.game_slug.trim();
    let mode_id = req.mode_id.trim();
    if slug.is_empty() || mode_id.is_empty() {
        return Err(AppError::validation_failed(
            "game_slug and mode_id must not be empty",
        ));
    }

    let game = state
        .catalog_repo
        .get_enabled_game(slug)
        .await?
        .ok_or_else(|| AppError::not_found("Game not found or disabled"))?;

    let strategy = AnticheatStrategy::from_game_config(&game.config_json);
    if strategy == AnticheatStrategy::ServerAuthoritative {
        return Err(AppError::server_authoritative_only(
            "This game is server-authoritative and does not accept client solo runs",
        ));
    }

    let detail = GameCatalogDetail::from_record(&game);
    let mode = detail
        .modes
        .iter()
        .find(|m| m.id == mode_id)
        .ok_or_else(|| AppError::not_found("Game mode not found or disabled"))?;

    if req.is_daily && req.challenge_run_id.is_some() {
        return Err(AppError::validation_failed(
            "challenge_run_id cannot be combined with is_daily",
        ));
    }

    let now = Utc::now();
    let today_utc = now.date_naive();

    let (seed, daily_date) = if let Some(challenge_id) = req.challenge_run_id {
        let target = state
            .runs
            .repo
            .get_run_by_id(challenge_id)
            .await?
            .ok_or_else(|| AppError::not_found("Challenge run not found"))?;

        let is_owner = target.run.user_id == user.id;
        let is_staff = matches!(user.role, UserRole::Moderator | UserRole::Admin);
        if target.run.anticheat_status != AnticheatStatus::Verified
            || target.run.game_slug != game.slug
            || target.run.mode_id != mode.id
            || (!target.owner_runs_public && !is_owner && !is_staff)
        {
            return Err(AppError::not_found("Challenge run not found"));
        }
        (target.run.seed, None)
    } else if req.is_daily {
        if !mode.daily_eligible {
            return Err(AppError::validation_failed(
                "Selected game mode is not eligible for Daily Challenge",
            ));
        }
        let date = req.daily_date.unwrap_or(today_utc);
        if date != today_utc {
            return Err(AppError::validation_failed(
                "Daily runs may only be started for the current UTC date",
            ));
        }
        let daily_seed = derive_daily_seed(&state.config.daily_secret, &game.slug, &mode.id, date)?;
        (daily_seed, Some(date))
    } else {
        if req.daily_date.is_some() {
            return Err(AppError::validation_failed(
                "daily_date requires is_daily = true",
            ));
        }
        (generate_run_seed()?, None)
    };

    let run_token = generate_run_token()?;
    let payload = RunTokenPayload {
        user_id: user.id,
        game_slug: game.slug.clone(),
        mode_id: mode.id.clone(),
        engine_version: game.engine_version,
        season_id: game.current_season_id,
        seed: seed.clone(),
        is_daily: req.is_daily,
        daily_date,
        device_type: req.device_type,
        started_at: now,
    };

    state
        .runs
        .token_store
        .store_token(&run_token, &payload, RUN_TOKEN_TTL_SECS)
        .await?;

    Ok(Json(StartRunResponse {
        run_token,
        seed,
        engine_version: game.engine_version,
        expires_in_sec: RUN_TOKEN_TTL_SECS,
    }))
}

/// Submits a completed solo/Daily run, atomically consuming `run_token` via `GETDEL`, running
/// bounded `zstd` decompression and `GameValidator` verification, and updating `best_scores`.
#[utoipa::path(
    post,
    path = "/api/v1/runs/submit",
    tag = "runs",
    request_body = SubmitRunRequest,
    responses(
        (status = 200, description = "Run validated and persisted", body = SubmitRunResponse),
        (status = 401, description = "Missing, expired, reused, or foreign run_token", body = ErrorEnvelope),
        (status = 403, description = "Game is server-authoritative only or user is banned", body = ErrorEnvelope),
        (status = 404, description = "Game or mode not found", body = ErrorEnvelope),
        (status = 413, description = "Replay exceeds 64 KiB compressed or 128 KiB decoded limit", body = ErrorEnvelope),
        (status = 422, description = "Invalid submission payload or duplicate replay", body = ErrorEnvelope),
        (status = 503, description = "Session store temporarily unavailable", body = ErrorEnvelope),
    )
)]
pub async fn submit_run(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    body: Bytes,
) -> Result<Json<SubmitRunResponse>, AppError> {
    let (req, metadata) = parse_submit_request(&body)?;
    let token_payload = consume_owned_run_token(&state, req.run_token.trim(), user.id).await?;

    let game = state
        .catalog_repo
        .get_enabled_game(&token_payload.game_slug)
        .await?
        .ok_or_else(|| AppError::not_found("Game not found or disabled"))?;

    let strategy = AnticheatStrategy::from_game_config(&game.config_json);
    if strategy == AnticheatStrategy::ServerAuthoritative {
        return Err(AppError::server_authoritative_only(
            "This game is server-authoritative and rejects client run submissions",
        ));
    }

    let detail = GameCatalogDetail::from_record(&game);
    let mode = detail
        .modes
        .iter()
        .find(|m| m.id == token_payload.mode_id)
        .ok_or_else(|| AppError::not_found("Game mode not found or disabled"))?;

    let compressed_replay = decode_replay_blob(req.replay_blob.as_deref())?;
    let replay_sha256 = compressed_replay
        .as_deref()
        .map(|bytes| Sha256::digest(bytes).to_vec());

    let verdict = verify_submitted_run(
        &state,
        &token_payload,
        &req,
        strategy,
        &metadata,
        &game.config_json,
        compressed_replay.clone(),
    )
    .await?;

    let effective_score = verdict.computed_score.unwrap_or(req.score);

    let persisted = state
        .runs
        .repo
        .insert_run(InsertRunParams {
            user_id: user.id,
            game_slug: token_payload.game_slug,
            mode_id: token_payload.mode_id,
            engine_version: token_payload.engine_version,
            season_id: token_payload.season_id,
            device_type: token_payload.device_type,
            score: effective_score,
            duration_ms: req.duration_ms,
            is_daily: token_payload.is_daily,
            daily_date: token_payload.daily_date,
            seed: token_payload.seed,
            metadata_json: metadata,
            replay_sha256,
            replay_blob: compressed_replay,
            anticheat_status: verdict.status,
            anticheat_reason: verdict.reason.clone(),
            sort_order: mode.sort_order,
            leaderboard_banned: user.leaderboard_banned,
        })
        .await?;

    let (is_new_best, rank, total_players) = record_verified_run_standing(
        &state,
        &persisted,
        verdict.status,
        user.leaderboard_banned,
        mode.sort_order,
    )
    .await?;

    let min_score_for_xp = extract_min_score_for_xp(&game.config_json, &mode.id);
    let progression_summary = apply_verified_run_progression(
        &state,
        &persisted,
        &user,
        verdict.status,
        is_new_best,
        min_score_for_xp,
    )
    .await?;

    Ok(Json(SubmitRunResponse {
        run_id: persisted.id,
        anticheat_status: persisted.anticheat_status,
        anticheat_reason: persisted.anticheat_reason,
        is_new_best,
        score: persisted.score,
        rank,
        total_players,
        xp_gained: progression_summary.xp_gained,
        eternal_level: progression_summary.eternal_level,
        seasonal_level: progression_summary.seasonal_level,
        new_unlocks: progression_summary.new_unlocks,
        daily_streak: progression_summary.daily_streak,
        freeze_consumed: progression_summary.freeze_consumed,
        unlocked_achievements: progression_summary.unlocked_achievements,
    }))
}

#[derive(Default)]
struct RunProgressionSummary {
    xp_gained: i64,
    eternal_level: Option<i32>,
    seasonal_level: Option<i32>,
    new_unlocks: Vec<String>,
    daily_streak: Option<i32>,
    freeze_consumed: Option<bool>,
    unlocked_achievements: Vec<UnlockedAchievementDto>,
}

async fn apply_verified_run_progression(
    state: &AppState,
    persisted: &crate::core::models_runs::GameRunRecord,
    user: &crate::core::models::UserRecord,
    status: AnticheatStatus,
    is_new_best: bool,
    min_score_for_xp: Option<i64>,
) -> Result<RunProgressionSummary, AppError> {
    if status != AnticheatStatus::Verified {
        return Ok(RunProgressionSummary::default());
    }

    let (is_daily_first_completion, streak_days, daily_streak, freeze_consumed) =
        if persisted.is_daily {
            let daily_date = persisted
                .daily_date
                .unwrap_or_else(|| persisted.created_at.date_naive());
            let streak_outcome = state
                .daily
                .repo
                .complete_daily_for_user(user.id, daily_date)
                .await?;
            (
                streak_outcome.completed_first_today,
                streak_outcome.state.daily_streak,
                Some(streak_outcome.state.daily_streak),
                Some(streak_outcome.freeze_consumed),
            )
        } else {
            (false, user.daily_streak, None, None)
        };

    let xp_outcome = award_verified_run_xp(
        state,
        VerifiedRunXpParams {
            user_id: user.id,
            duration_ms: persisted.duration_ms,
            score: persisted.score,
            min_score_for_xp,
            is_new_best,
            is_daily_completion: is_daily_first_completion,
            streak_days,
            leaderboard_banned: user.leaderboard_banned,
            now: persisted.created_at,
        },
    )
    .await?;

    let ach_summary = evaluate_run_achievements_best_effort(
        state,
        persisted,
        user.leaderboard_banned,
        is_new_best,
        streak_days,
        (xp_outcome.xp_gained > 0).then_some(xp_outcome.new_eternal_xp),
    )
    .await;

    state
        .event_bus
        .publish(DomainEvent::RunVerified {
            run_id: persisted.id,
            user_id: persisted.user_id,
            game_slug: persisted.game_slug.clone(),
            mode_id: persisted.mode_id.clone(),
            season_id: persisted.season_id,
            score: persisted.score,
            duration_ms: persisted.duration_ms,
            is_daily: persisted.is_daily,
            daily_date: persisted.daily_date,
            is_new_best,
            metadata: persisted.metadata_json.clone(),
        })
        .await;

    let total_xp_gained = xp_outcome
        .xp_gained
        .saturating_add(ach_summary.total_xp_awarded);
    let eternal_level = ach_summary
        .new_eternal_level
        .or_else(|| (xp_outcome.xp_gained > 0).then_some(xp_outcome.new_eternal_level));
    let seasonal_level = ach_summary
        .new_seasonal_level
        .or_else(|| (xp_outcome.xp_gained > 0).then_some(xp_outcome.new_seasonal_level));
    let mut new_unlocks = xp_outcome.new_unlocks;
    new_unlocks.extend(ach_summary.new_unlocks);

    Ok(RunProgressionSummary {
        xp_gained: total_xp_gained,
        eternal_level,
        seasonal_level,
        new_unlocks,
        daily_streak,
        freeze_consumed,
        unlocked_achievements: ach_summary.unlocked,
    })
}

async fn evaluate_run_achievements_best_effort(
    state: &AppState,
    persisted: &crate::core::models_runs::GameRunRecord,
    leaderboard_banned: bool,
    is_new_best: bool,
    streak_days: i32,
    override_total_xp: Option<i64>,
) -> AchievementEvaluationSummary {
    match evaluate_run_achievements_for_state(
        state,
        RunAchievementInput {
            run_id: persisted.id,
            user_id: persisted.user_id,
            game_slug: persisted.game_slug.clone(),
            mode_id: persisted.mode_id.clone(),
            season_id: persisted.season_id,
            score: persisted.score,
            duration_ms: persisted.duration_ms,
            is_daily: persisted.is_daily,
            daily_date: persisted.daily_date,
            is_new_best,
            metadata: persisted.metadata_json.clone(),
            occurred_at: persisted.created_at,
            leaderboard_banned,
            override_total_runs: None,
            override_total_xp,
            override_daily_streak: Some(streak_days),
        },
    )
    .await
    {
        Ok(summary) => summary,
        Err(err) => {
            tracing::warn!(
                error = %err,
                run_id = %persisted.id,
                user_id = %persisted.user_id,
                "achievement evaluation failed during run submission; continuing"
            );
            AchievementEvaluationSummary::default()
        }
    }
}

async fn verify_submitted_run(
    state: &AppState,
    token_payload: &RunTokenPayload,
    req: &SubmitRunRequest,
    strategy: AnticheatStrategy,
    metadata: &Value,
    game_config: &Value,
    compressed_replay: Option<Vec<u8>>,
) -> Result<crate::modules::anticheat::ValidationVerdict, AppError> {
    let validation_input = ValidationInput {
        game_slug: token_payload.game_slug.clone(),
        mode_id: token_payload.mode_id.clone(),
        engine_version: token_payload.engine_version,
        seed: token_payload.seed.clone(),
        claimed_score: req.score,
        duration_ms: req.duration_ms,
        is_daily: token_payload.is_daily,
        device_type: token_payload.device_type,
        strategy,
        metadata: metadata.clone(),
        decoded_replay: None,
        replay_log: None,
        game_config: game_config.clone(),
    };
    state
        .runs
        .anticheat
        .verify_submission(validation_input, compressed_replay)
        .await
}

async fn record_verified_run_standing(
    state: &AppState,
    persisted: &crate::core::models_runs::GameRunRecord,
    status: AnticheatStatus,
    leaderboard_banned: bool,
    sort_order: crate::modules::catalog::ModeSortOrder,
) -> Result<(bool, Option<u64>, Option<u64>), AppError> {
    if status != AnticheatStatus::Verified || leaderboard_banned {
        return Ok((false, None, None));
    }

    let is_new_best = state
        .runs
        .repo
        .upsert_best_score(persisted, sort_order)
        .await?;
    let snapshot = state
        .leaderboards
        .store
        .record_verified_score(RecordScoreParams {
            game_slug: persisted.game_slug.clone(),
            mode_id: persisted.mode_id.clone(),
            season_id: persisted.season_id,
            device_type: persisted.device_type,
            user_id: persisted.user_id,
            score: persisted.score,
            sort_order,
            recorded_at: persisted.created_at,
            daily_date: persisted.daily_date,
        })
        .await?;

    Ok((
        is_new_best,
        Some(snapshot.rank),
        Some(snapshot.total_players),
    ))
}

fn parse_submit_request(body: &[u8]) -> Result<(SubmitRunRequest, Value), AppError> {
    if body.len() > MAX_SUBMIT_JSON_BODY_BYTES {
        return Err(AppError::payload_too_large(
            "Run submission payload exceeds maximum size limit",
        ));
    }

    let req: SubmitRunRequest = serde_json::from_slice(body)
        .map_err(|_| AppError::validation_failed("Request body must be valid JSON"))?;

    if req.run_token.trim().is_empty() {
        return Err(AppError::validation_failed("run_token must not be empty"));
    }
    if req.duration_ms < 0 {
        return Err(AppError::validation_failed(
            "duration_ms must be non-negative",
        ));
    }

    let metadata = normalize_run_metadata(req.metadata.clone())?;
    Ok((req, metadata))
}

async fn consume_owned_run_token(
    state: &AppState,
    token: &str,
    user_id: Uuid,
) -> Result<RunTokenPayload, AppError> {
    let payload = state
        .runs
        .token_store
        .consume_token(token)
        .await?
        .ok_or_else(|| AppError::unauthorized("Invalid, expired, or already used run_token"))?;

    if payload.user_id != user_id {
        return Err(AppError::unauthorized(
            "run_token does not belong to the authenticated user",
        ));
    }

    Ok(payload)
}

/// Returns public details for a verified run, enforcing owner privacy preferences.
#[utoipa::path(
    get,
    path = "/api/v1/runs/{run_id}",
    tag = "runs",
    params(
        ("run_id" = Uuid, Path, description = "Unique run identifier (UUIDv7)")
    ),
    responses(
        (status = 200, description = "Verified run details", body = RunDetailResponse),
        (status = 404, description = "Run not found, unverified, or private", body = ErrorEnvelope),
    )
)]
pub async fn get_run(
    State(state): State<AppState>,
    OptionalAuth(principal): OptionalAuth,
    Path(run_id): Path<Uuid>,
) -> Result<Json<RunDetailResponse>, AppError> {
    let found = state
        .runs
        .repo
        .get_run_by_id(run_id)
        .await?
        .ok_or_else(|| AppError::not_found("Run not found"))?;

    let (caller_id, is_staff) = principal_identity(&principal);
    let is_owner = caller_id == Some(found.run.user_id);

    if found.run.anticheat_status != AnticheatStatus::Verified
        || (!found.owner_runs_public && !is_owner && !is_staff)
    {
        return Err(AppError::not_found("Run not found"));
    }

    Ok(Json(RunDetailResponse::from(found.run)))
}

/// Streams decompressed raw replay bytes (`application/octet-stream`) for a run.
///
/// Stored blobs are normalized to `zstd` and decompressed with a strict 128 KiB cap before
/// streaming. Legacy or pre-decoded `"GHR1"` blobs are returned as-is.
/// Other users' Daily Challenge replays are hidden until `00:00 UTC` of the following day.
#[utoipa::path(
    get,
    path = "/api/v1/runs/{run_id}/replay",
    tag = "runs",
    params(
        ("run_id" = Uuid, Path, description = "Unique run identifier (UUIDv7)")
    ),
    responses(
        (status = 200, description = "Decompressed raw GHR1 replay payload", content_type = "application/octet-stream"),
        (status = 403, description = "Daily replay is hidden until 00:00 UTC the next day", body = ErrorEnvelope),
        (status = 404, description = "Run or replay not found", body = ErrorEnvelope),
    )
)]
pub async fn get_run_replay(
    State(state): State<AppState>,
    OptionalAuth(principal): OptionalAuth,
    Path(run_id): Path<Uuid>,
) -> Result<Response, AppError> {
    let found = state
        .runs
        .repo
        .get_run_by_id(run_id)
        .await?
        .ok_or_else(|| AppError::not_found("Run not found"))?;

    let (caller_id, is_staff) = principal_identity(&principal);
    let is_owner = caller_id == Some(found.run.user_id);

    if !is_staff {
        if found.run.anticheat_status != AnticheatStatus::Verified {
            return Err(AppError::not_found("Run not found"));
        }
        if !found.owner_runs_public && !is_owner {
            return Err(AppError::not_found("Run not found"));
        }
    }

    if found.run.is_daily && !is_owner && !is_staff {
        let now = Utc::now();
        let unlock_at = found.run.daily_date.and_then(daily_replay_unlock_at);
        if unlock_at.is_none_or(|ts| now < ts) {
            let mut err =
                AppError::forbidden("Daily run replay is hidden until 00:00 UTC the next day");
            if let Some(available_at) = unlock_at {
                err = err.with_details(json!({ "available_at": available_at.to_rfc3339() }));
            }
            return Err(err);
        }
    }

    let blob = found
        .run
        .replay_blob
        .ok_or_else(|| AppError::not_found("Replay blob is not available for this run"))?;

    let raw_replay = if blob.starts_with(GHR1_MAGIC) {
        blob
    } else {
        decompress_zstd_bounded(&blob, MAX_DECODED_REPLAY_BYTES)?
    };

    let mut response = (StatusCode::OK, raw_replay).into_response();
    response.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    Ok(response)
}

/// Records active playtime for an authenticated user in `user_game_stats`, enforcing
/// `1 <= delta_sec <= 60` and `delta_sec <= wall_clock_elapsed` (max once per 60s).
#[utoipa::path(
    post,
    path = "/api/v1/games/{slug}/playtime",
    tag = "runs",
    params(
        ("slug" = String, Path, description = "Unique game slug")
    ),
    request_body = RecordPlaytimeRequest,
    responses(
        (status = 200, description = "Playtime recorded", body = PlaytimeResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 403, description = "Account is banned", body = ErrorEnvelope),
        (status = 404, description = "Game not found or disabled", body = ErrorEnvelope),
        (status = 422, description = "delta_sec out of allowed range (1..=60)", body = ErrorEnvelope),
        (status = 429, description = "Playtime delta exceeds wall-clock elapsed or reporting rate limit", body = ErrorEnvelope),
    )
)]
pub async fn record_playtime(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(slug): Path<String>,
    Json(req): Json<RecordPlaytimeRequest>,
) -> Result<Json<PlaytimeResponse>, AppError> {
    let clean_slug = slug.trim();
    if clean_slug.is_empty() {
        return Err(AppError::not_found("Game not found"));
    }
    if req.delta_sec <= 0 || req.delta_sec > MAX_PLAYTIME_DELTA_SEC {
        return Err(AppError::validation_failed(format!(
            "delta_sec must be between 1 and {MAX_PLAYTIME_DELTA_SEC}"
        )));
    }

    let game = state
        .catalog_repo
        .get_enabled_game(clean_slug)
        .await?
        .ok_or_else(|| AppError::not_found("Game not found or disabled"))?;

    state
        .runs
        .playtime_tracker
        .check_and_record(user.id, &game.slug, req.delta_sec, Utc::now())
        .await?;

    let updated_stats = state
        .runs
        .repo
        .record_playtime(user.id, &game.slug, req.delta_sec)
        .await?;

    Ok(Json(PlaytimeResponse::from(updated_stats)))
}

/// Computes `00:00:00 UTC` on the day immediately following `daily_date`.
pub fn daily_replay_unlock_at(daily_date: NaiveDate) -> Option<DateTime<Utc>> {
    let next_day = daily_date.succ_opt()?;
    let naive_midnight = next_day.and_hms_opt(0, 0, 0)?;
    Some(DateTime::from_naive_utc_and_offset(naive_midnight, Utc))
}

fn principal_identity(principal: &AuthPrincipal) -> (Option<Uuid>, bool) {
    match principal {
        AuthPrincipal::User(user) => (
            Some(user.id),
            matches!(user.role, UserRole::Moderator | UserRole::Admin),
        ),
        AuthPrincipal::Guest { .. } => (None, false),
    }
}

fn normalize_run_metadata(metadata: Value) -> Result<Value, AppError> {
    let normalized = match metadata {
        Value::Null => json!({}),
        Value::Object(map) => Value::Object(map),
        _ => {
            return Err(AppError::validation_failed(
                "metadata must be a JSON object",
            ));
        }
    };

    let encoded_len = serde_json::to_vec(&normalized)
        .map(|bytes| bytes.len())
        .map_err(|_| AppError::internal("Failed to serialize run metadata"))?;
    if encoded_len > MAX_RUN_METADATA_BYTES {
        return Err(AppError::payload_too_large("metadata exceeds 32 KiB limit"));
    }

    Ok(normalized)
}

fn decode_replay_blob(encoded: Option<&str>) -> Result<Option<Vec<u8>>, AppError> {
    let Some(raw) = encoded.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };

    if raw.len() > MAX_REPLAY_B64_LEN {
        return Err(AppError::payload_too_large(
            "Replay blob exceeds maximum allowed size",
        ));
    }

    let decoded = STANDARD
        .decode(raw)
        .or_else(|_| URL_SAFE_NO_PAD.decode(raw))
        .or_else(|_| URL_SAFE.decode(raw))
        .or_else(|_| STANDARD_NO_PAD.decode(raw))
        .map_err(|_| AppError::validation_failed("replay_blob must be valid base64"))?;

    // Browser `@gamehub/game-sdk` emits raw uncompressed `"GHR1"` binary replays.
    // Enforce the 128 KiB decoded cap and normalize to zstd so stored blobs and
    // `GET /api/v1/runs/{run_id}/replay` are uniformly zstd-compressed.
    if decoded.starts_with(GHR1_MAGIC) {
        if decoded.len() > MAX_DECODED_REPLAY_BYTES {
            return Err(AppError::payload_too_large(
                "Replay blob exceeds 128 KiB decoded limit",
            ));
        }
        let compressed = compress_zstd(&decoded, 3)?;
        if compressed.len() > MAX_REPLAY_BLOB_BYTES {
            return Err(AppError::payload_too_large(
                "Replay blob exceeds 64 KiB compressed limit",
            ));
        }
        return Ok(Some(compressed));
    }

    if decoded.len() > MAX_REPLAY_BLOB_BYTES {
        return Err(AppError::payload_too_large(
            "Replay blob exceeds 64 KiB compressed limit",
        ));
    }

    Ok(Some(decoded))
}
