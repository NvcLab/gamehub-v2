use axum::Json;
use axum::extract::{Query, State};
use chrono::{DateTime, Utc};
use http::header::{CACHE_CONTROL, HeaderName, HeaderValue};
use uuid::Uuid;

use crate::core::auth::{AuthPrincipal, OptionalAuth};
use crate::core::error::{AppError, ErrorEnvelope};
use crate::core::events::DomainEvent;
use crate::core::models::platform_setting_keys;
use crate::core::state::AppState;
use crate::modules::catalog::ModeSortOrder;
use crate::modules::leaderboards::{MAX_LEADERBOARD_LIMIT, platform_season_xp_key};
use crate::modules::progression::dto::{
    SeasonLeaderboardEntryDto, SeasonLeaderboardMeDto, SeasonLeaderboardQuery,
    SeasonLeaderboardResponse,
};
use crate::modules::progression::repo::AwardXpOutcome;
use crate::modules::progression::xp::{
    GlobalSeasonConfig, RunXpInput, XpEventConfig, calculate_raw_run_xp, level_for_xp,
};

const PUBLIC_SEASON_LB_CACHE_CONTROL: HeaderValue =
    HeaderValue::from_static("public, s-maxage=15, stale-while-revalidate=30");
const PRIVATE_SEASON_LB_CACHE_CONTROL: HeaderValue = HeaderValue::from_static("private, no-store");

/// Parameters passed to [`award_verified_run_xp`] after a run passes anti-cheat verification.
#[derive(Debug, Clone, Copy)]
pub struct VerifiedRunXpParams {
    pub user_id: Uuid,
    pub duration_ms: i32,
    pub score: i64,
    pub min_score_for_xp: Option<i64>,
    pub is_new_best: bool,
    pub is_daily_completion: bool,
    pub streak_days: i32,
    pub leaderboard_banned: bool,
    pub now: DateTime<Utc>,
}

/// Computes, soft-caps, and persists Dual XP (eternal + seasonal) for a verified run, updates the
/// Valkey seasonal XP leaderboard ZSET, grants cosmetic 5-level unlocks, and emits
/// [`DomainEvent::LevelUp`] events on level increases.
pub async fn award_verified_run_xp(
    state: &AppState,
    params: VerifiedRunXpParams,
) -> Result<AwardXpOutcome, AppError> {
    let settings = state.catalog_repo.get_platform_settings().await?;
    let season_cfg = GlobalSeasonConfig::from_setting(
        settings.get(platform_setting_keys::CURRENT_GLOBAL_SEASON),
    );
    let xp_event_cfg =
        XpEventConfig::from_setting(settings.get(platform_setting_keys::XP_EVENT_CONFIG));
    let event_multiplier = xp_event_cfg.effective_multiplier(params.now);

    let raw_xp = calculate_raw_run_xp(&RunXpInput {
        duration_ms: params.duration_ms,
        score: params.score,
        min_score_for_xp: params.min_score_for_xp,
        is_new_best: params.is_new_best,
        is_daily_completion: params.is_daily_completion,
        streak_days: params.streak_days,
        event_multiplier,
    });

    let today_utc = params.now.date_naive();
    let xp_gained = if raw_xp > 0 {
        state
            .progression
            .daily_xp_cap
            .reserve_daily_xp(params.user_id, today_utc, raw_xp)
            .await?
    } else {
        0
    };

    if xp_gained == 0 {
        return Ok(AwardXpOutcome {
            xp_gained: 0,
            old_eternal_level: 0,
            new_eternal_level: 0,
            new_eternal_xp: 0,
            season_id: season_cfg.id,
            old_seasonal_level: 0,
            new_seasonal_level: 0,
            new_seasonal_xp: 0,
            new_unlocks: Vec::new(),
        });
    }

    let outcome = state
        .progression
        .repo
        .award_xp(params.user_id, season_cfg.id, xp_gained)
        .await?;

    if !params.leaderboard_banned && outcome.new_seasonal_xp > 0 {
        let season_key = platform_season_xp_key(outcome.season_id);
        state
            .leaderboards
            .store
            .upsert_key_scores(
                season_key,
                vec![(params.user_id, outcome.new_seasonal_xp)],
                ModeSortOrder::Desc,
                None,
            )
            .await?;
    }

    if outcome.new_eternal_level > outcome.old_eternal_level {
        state
            .event_bus
            .publish(DomainEvent::LevelUp {
                user_id: params.user_id,
                is_seasonal: false,
                season_id: None,
                old_level: outcome.old_eternal_level,
                new_level: outcome.new_eternal_level,
            })
            .await;
    }

    if outcome.new_seasonal_level > outcome.old_seasonal_level {
        state
            .event_bus
            .publish(DomainEvent::LevelUp {
                user_id: params.user_id,
                is_seasonal: true,
                season_id: Some(outcome.season_id),
                old_level: outcome.old_seasonal_level,
                new_level: outcome.new_seasonal_level,
            })
            .await;
    }

    Ok(outcome)
}

/// Idempotently populates `lb:platform:season:{season_id}:xp` from `seasonal_xp` in `PostgreSQL`.
pub async fn warmup_seasonal_leaderboard(
    state: &AppState,
    season_id: i32,
) -> Result<usize, AppError> {
    let entries = state
        .progression
        .repo
        .fetch_seasonal_warmup_entries(season_id)
        .await?;
    if entries.is_empty() {
        return Ok(0);
    }
    let key = platform_season_xp_key(season_id);
    state
        .leaderboards
        .store
        .upsert_key_scores(key, entries, ModeSortOrder::Desc, None)
        .await
}

/// Returns the global seasonal XP & level leaderboard (`lb:platform:season:{season_id}:xp`) with
/// automatic cold-start warmup from `seasonal_xp` and optional caller standing.
#[utoipa::path(
    get,
    path = "/api/v1/leaderboards/platform/season",
    tag = "leaderboards",
    params(SeasonLeaderboardQuery),
    responses(
        (status = 200, description = "Global seasonal XP and level leaderboard", body = SeasonLeaderboardResponse),
        (status = 422, description = "Invalid query parameters", body = ErrorEnvelope),
        (status = 503, description = "Leaderboard store temporarily unavailable", body = ErrorEnvelope),
    )
)]
pub async fn get_season_leaderboard(
    State(state): State<AppState>,
    OptionalAuth(principal): OptionalAuth,
    Query(query): Query<SeasonLeaderboardQuery>,
) -> Result<
    (
        [(HeaderName, HeaderValue); 1],
        Json<SeasonLeaderboardResponse>,
    ),
    AppError,
> {
    if query.limit == 0 || query.limit > MAX_LEADERBOARD_LIMIT {
        return Err(AppError::validation_failed(format!(
            "limit must be between 1 and {MAX_LEADERBOARD_LIMIT}"
        )));
    }
    if let Some(season) = query.season
        && season < 1
    {
        return Err(AppError::validation_failed("season must be >= 1"));
    }

    let settings = state.catalog_repo.get_platform_settings().await?;
    let active_season = GlobalSeasonConfig::from_setting(
        settings.get(platform_setting_keys::CURRENT_GLOBAL_SEASON),
    );
    let season_id = query.season.unwrap_or(active_season.id);
    let season_name = if season_id == active_season.id {
        active_season.name
    } else {
        format!("Season {season_id}")
    };

    let auth_user = match &principal {
        AuthPrincipal::User(user) => Some(user.as_ref()),
        AuthPrincipal::Guest { .. } => None,
    };

    let key = platform_season_xp_key(season_id);
    let limit = usize::try_from(query.limit).unwrap_or(50);

    let mut slice = state
        .leaderboards
        .store
        .top_entries(&key, ModeSortOrder::Desc, limit)
        .await?;

    if slice.total_players == 0 {
        let warmed = warmup_seasonal_leaderboard(&state, season_id).await?;
        if warmed > 0 {
            slice = state
                .leaderboards
                .store
                .top_entries(&key, ModeSortOrder::Desc, limit)
                .await?;
        }
    }

    let me = if let Some(caller) = auth_user {
        state
            .leaderboards
            .store
            .member_rank(&key, caller.id, ModeSortOrder::Desc)
            .await?
            .map(|snap| SeasonLeaderboardMeDto {
                rank: snap.rank,
                total_players: snap.total_players,
                seasonal_xp: snap.score,
                seasonal_level: level_for_xp(snap.score),
            })
    } else {
        None
    };

    let user_ids: Vec<Uuid> = slice.entries.iter().map(|entry| entry.user_id).collect();
    let profiles = state.leaderboards.repo.get_user_profiles(&user_ids).await?;
    let caller_id = auth_user.map(|u| u.id);

    let entries: Vec<SeasonLeaderboardEntryDto> = slice
        .entries
        .into_iter()
        .map(|entry| {
            let profile = profiles.get(&entry.user_id);
            SeasonLeaderboardEntryDto {
                rank: entry.rank,
                user_id: entry.user_id,
                username: profile.map_or_else(|| "deleted".to_owned(), |p| p.username.clone()),
                display_name: profile
                    .map_or_else(|| "Deleted Player".to_owned(), |p| p.display_name.clone()),
                avatar_url: profile.and_then(|p| p.avatar_url.clone()),
                seasonal_xp: entry.score,
                seasonal_level: level_for_xp(entry.score),
                eternal_level: profile.map_or(1, |p| p.level),
                is_me: caller_id == Some(entry.user_id),
            }
        })
        .collect();

    let cache_control = if auth_user.is_none() {
        PUBLIC_SEASON_LB_CACHE_CONTROL
    } else {
        PRIVATE_SEASON_LB_CACHE_CONTROL
    };

    Ok((
        [(CACHE_CONTROL, cache_control)],
        Json(SeasonLeaderboardResponse {
            season_id,
            season_name,
            total_players: slice.total_players,
            entries,
            me,
        }),
    ))
}
