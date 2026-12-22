use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, State};
use chrono::{NaiveDate, Utc};
use serde_json::json;

use crate::core::auth::{AuthPrincipal, OptionalAuth};
use crate::core::error::{AppError, ErrorEnvelope};
use crate::core::models::GameRecord;
use crate::core::models_progression::DailyChallengeRecord;
use crate::core::state::AppState;
use crate::modules::catalog::{GameCatalogDetail, ModeSortOrder};
use crate::modules::daily::dto::{
    DailyArchiveChallengeDto, DailyArchiveResponse, DailyChallengeItemDto, DailyTodayResponse,
};
use crate::modules::daily::repo::NewDailyChallenge;
use crate::modules::daily::seed::{daily_reset_window, derive_daily_seed, select_daily_candidates};
use crate::modules::daily::streak::{UserStreakState, effective_streak_summary};
use crate::modules::leaderboards::{LeaderboardDeviceFilter, LeaderboardPeriod, leaderboard_key};

/// Returns today's UTC Daily Challenges, UTC midnight reset countdown, caller's daily standing,
/// and streak/freeze summary.
#[utoipa::path(
    get,
    path = "/api/v1/daily/today",
    tag = "daily",
    responses(
        (status = 200, description = "Today's Daily Challenges and streak summary", body = DailyTodayResponse),
        (status = 503, description = "Backing store temporarily unavailable", body = ErrorEnvelope),
    )
)]
pub async fn get_daily_today(
    State(state): State<AppState>,
    OptionalAuth(principal): OptionalAuth,
) -> Result<Json<DailyTodayResponse>, AppError> {
    let now = Utc::now();
    let (today_utc, resets_at_utc, seconds_until_reset) = daily_reset_window(now);
    let enabled_games = state.catalog_repo.list_enabled_games().await?;

    let persisted = ensure_challenges_for_today(&state, &enabled_games, today_utc).await?;
    let game_meta = build_mode_lookup(&enabled_games);

    let auth_user = match &principal {
        AuthPrincipal::User(user) => Some(user.as_ref()),
        AuthPrincipal::Guest { .. } => None,
    };

    let mut challenges = Vec::with_capacity(persisted.len());
    for record in persisted {
        let (season_id, sort_order) = game_meta
            .get(&(record.game_slug.clone(), record.mode_id.clone()))
            .copied()
            .unwrap_or((1, ModeSortOrder::Desc));

        let lb_key = leaderboard_key(
            &record.game_slug,
            &record.mode_id,
            season_id,
            LeaderboardDeviceFilter::All,
            LeaderboardPeriod::Daily,
            today_utc,
        );

        let (user_best_score, user_rank, total_players) = if let Some(user) = auth_user {
            if let Some(snap) = state
                .leaderboards
                .store
                .member_rank(&lb_key, user.id, sort_order)
                .await?
            {
                (Some(snap.score), Some(snap.rank), snap.total_players)
            } else {
                let slice = state
                    .leaderboards
                    .store
                    .top_entries(&lb_key, sort_order, 0)
                    .await?;
                (None, None, slice.total_players)
            }
        } else {
            let slice = state
                .leaderboards
                .store
                .top_entries(&lb_key, sort_order, 0)
                .await?;
            (None, None, slice.total_players)
        };

        challenges.push(DailyChallengeItemDto {
            game_slug: record.game_slug,
            mode_id: record.mode_id,
            seed: record.seed,
            config: record.config_json,
            user_best_score,
            user_rank,
            total_players,
        });
    }

    let streak = if let Some(user) = auth_user {
        let state_row =
            state
                .daily
                .repo
                .get_user_streak(user.id)
                .await?
                .unwrap_or(UserStreakState {
                    daily_streak: user.daily_streak,
                    daily_last_completed: user.daily_last_completed,
                    streak_freezes_left: user.streak_freezes_left,
                    streak_freeze_reset_at: user.streak_freeze_reset_at,
                });
        Some(effective_streak_summary(state_row, today_utc))
    } else {
        None
    };

    Ok(Json(DailyTodayResponse {
        date: today_utc,
        resets_at_utc,
        seconds_until_reset,
        challenges,
        streak,
    }))
}

/// Returns practice-only deterministic seeds for a strictly past UTC date (`date < today_utc`).
///
/// Today's live seeds and future dates are rejected with `422 validation_failed`.
#[utoipa::path(
    get,
    path = "/api/v1/daily/{date}/archive",
    tag = "daily",
    params(
        ("date" = String, Path, description = "Past UTC date in YYYY-MM-DD format (must be strictly before today UTC)")
    ),
    responses(
        (status = 200, description = "Past Daily Challenge practice seeds", body = DailyArchiveResponse),
        (status = 422, description = "Invalid date format, today's date, or future date", body = ErrorEnvelope),
    )
)]
pub async fn get_daily_archive(
    State(state): State<AppState>,
    OptionalAuth(_principal): OptionalAuth,
    Path(raw_date): Path<String>,
) -> Result<Json<DailyArchiveResponse>, AppError> {
    let archive_date = NaiveDate::parse_from_str(raw_date.trim(), "%Y-%m-%d").map_err(|_| {
        AppError::validation_failed("date must be a valid UTC calendar date in YYYY-MM-DD format")
    })?;

    let today_utc = Utc::now().date_naive();
    if archive_date >= today_utc {
        return Err(AppError::validation_failed(
            "Daily archive is only available for strictly past UTC dates",
        ));
    }

    let stored = state
        .daily
        .repo
        .list_challenges_for_date(archive_date)
        .await?;
    let challenges = if stored.is_empty() {
        let enabled_games = state.catalog_repo.list_enabled_games().await?;
        let candidates = select_daily_candidates(&enabled_games, archive_date);
        let mut reconstructed = Vec::with_capacity(candidates.len());
        for candidate in candidates {
            let seed = derive_daily_seed(
                &state.config.daily_secret,
                archive_date,
                &candidate.game_slug,
                &candidate.mode_id,
            )?;
            reconstructed.push(DailyArchiveChallengeDto {
                game_slug: candidate.game_slug,
                mode_id: candidate.mode_id,
                seed,
                config: json!({}),
                is_practice: true,
            });
        }
        reconstructed
    } else {
        stored
            .into_iter()
            .map(|record| DailyArchiveChallengeDto {
                game_slug: record.game_slug,
                mode_id: record.mode_id,
                seed: record.seed,
                config: record.config_json,
                is_practice: true,
            })
            .collect()
    };

    Ok(Json(DailyArchiveResponse {
        date: archive_date,
        is_practice: true,
        challenges,
    }))
}

async fn ensure_challenges_for_today(
    state: &AppState,
    enabled_games: &[GameRecord],
    today_utc: NaiveDate,
) -> Result<Vec<DailyChallengeRecord>, AppError> {
    let existing = state.daily.repo.list_challenges_for_date(today_utc).await?;
    if !existing.is_empty() {
        return Ok(existing);
    }

    let candidates = select_daily_candidates(enabled_games, today_utc);
    if candidates.is_empty() {
        return Ok(Vec::new());
    }

    let mut new_challenges = Vec::with_capacity(candidates.len());
    for candidate in candidates {
        let seed = derive_daily_seed(
            &state.config.daily_secret,
            today_utc,
            &candidate.game_slug,
            &candidate.mode_id,
        )?;
        new_challenges.push(NewDailyChallenge {
            daily_date: today_utc,
            game_slug: candidate.game_slug,
            mode_id: candidate.mode_id,
            seed,
            config_json: json!({}),
        });
    }

    state
        .daily
        .repo
        .upsert_challenges(today_utc, &new_challenges)
        .await
}

fn build_mode_lookup(games: &[GameRecord]) -> HashMap<(String, String), (i32, ModeSortOrder)> {
    let mut map = HashMap::new();
    for game in games {
        let detail = GameCatalogDetail::from_record(game);
        for mode in detail.modes {
            map.insert(
                (game.slug.clone(), mode.id),
                (game.current_season_id, mode.sort_order),
            );
        }
    }
    map
}
