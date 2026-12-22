use axum::Json;
use axum::extract::{Path, Query, State};
use chrono::Utc;
use http::header::{CACHE_CONTROL, HeaderName, HeaderValue};
use uuid::Uuid;

use crate::core::auth::{AuthPrincipal, OptionalAuth};
use crate::core::error::{AppError, ErrorEnvelope};
use crate::core::models::UserRecord;
use crate::core::state::AppState;
use crate::modules::catalog::{GameCatalogDetail, ModeSortOrder};
use crate::modules::leaderboards::dto::{
    AROUND_ME_RADIUS, LeaderboardEntryDto, LeaderboardMeDto, LeaderboardQuery, LeaderboardResponse,
    LeaderboardScope, MAX_LEADERBOARD_LIMIT,
};
use crate::modules::leaderboards::keys::{format_period_key, leaderboard_key};
use crate::modules::leaderboards::store::BoardSlice;

const PUBLIC_LEADERBOARD_CACHE_CONTROL: HeaderValue =
    HeaderValue::from_static("public, s-maxage=15, stale-while-revalidate=30");
const PRIVATE_LEADERBOARD_CACHE_CONTROL: HeaderValue =
    HeaderValue::from_static("private, no-store");

/// Returns ranked leaderboard entries for a game mode (`all_time`, `weekly`, or `daily`;
/// `all`, `desktop`, or `mobile`; `all`, `friends`, or `around_me`) backed by `O(log N)` Valkey 9
/// Sorted Sets.
#[utoipa::path(
    get,
    path = "/api/v1/leaderboards/{slug}/{mode}",
    tag = "leaderboards",
    params(
        ("slug" = String, Path, description = "Unique kebab-case game slug"),
        ("mode" = String, Path, description = "Mode identifier declared in game.json"),
        LeaderboardQuery,
    ),
    responses(
        (status = 200, description = "Ranked leaderboard slice", body = LeaderboardResponse),
        (status = 401, description = "Authentication required for around_me or friends scope", body = ErrorEnvelope),
        (status = 404, description = "Game or mode not found", body = ErrorEnvelope),
        (status = 422, description = "Invalid leaderboard query parameters", body = ErrorEnvelope),
        (status = 503, description = "Leaderboard store temporarily unavailable", body = ErrorEnvelope),
    )
)]
pub async fn get_leaderboard(
    State(state): State<AppState>,
    OptionalAuth(principal): OptionalAuth,
    Path((slug, mode_id)): Path<(String, String)>,
    Query(query): Query<LeaderboardQuery>,
) -> Result<([(HeaderName, HeaderValue); 1], Json<LeaderboardResponse>), AppError> {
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

    let auth_user = match &principal {
        AuthPrincipal::User(user) => Some(user.as_ref()),
        AuthPrincipal::Guest { .. } => None,
    };

    if matches!(
        query.scope,
        LeaderboardScope::AroundMe | LeaderboardScope::Friends
    ) && auth_user.is_none()
    {
        return Err(AppError::unauthorized(
            "Authentication required for personal leaderboard scope",
        ));
    }

    let game = state
        .catalog_repo
        .get_enabled_game(slug.trim())
        .await?
        .ok_or_else(|| AppError::not_found("Game not found or disabled"))?;

    let detail = GameCatalogDetail::from_record(&game);
    let mode = detail
        .modes
        .iter()
        .find(|m| m.id == mode_id.trim())
        .ok_or_else(|| AppError::not_found("Game mode not found or disabled"))?;

    let season_id = query.season.unwrap_or(game.current_season_id);
    let today = Utc::now().date_naive();
    let key = leaderboard_key(
        &game.slug,
        &mode.id,
        season_id,
        query.device,
        query.period,
        today,
    );
    let period_key = format_period_key(query.period, today);
    let limit = usize::try_from(query.limit).unwrap_or(50);
    let slice =
        fetch_leaderboard_slice(&state, &key, query.scope, mode.sort_order, auth_user, limit)
            .await?;

    let me = if let Some(caller) = auth_user {
        state
            .leaderboards
            .store
            .member_rank(&key, caller.id, mode.sort_order)
            .await?
            .map(|snap| LeaderboardMeDto {
                rank: snap.rank,
                total_players: snap.total_players,
                score: snap.score,
            })
    } else {
        None
    };

    let entries = enrich_entries(&state, slice.entries, auth_user.map(|u| u.id)).await?;
    let cache_control = if auth_user.is_none() && query.scope == LeaderboardScope::All {
        PUBLIC_LEADERBOARD_CACHE_CONTROL
    } else {
        PRIVATE_LEADERBOARD_CACHE_CONTROL
    };

    Ok((
        [(CACHE_CONTROL, cache_control)],
        Json(LeaderboardResponse {
            game_slug: game.slug,
            mode_id: mode.id.clone(),
            season_id,
            sort_order: mode.sort_order,
            device: query.device,
            period: query.period,
            period_key,
            scope: query.scope,
            total_players: slice.total_players,
            entries,
            me,
        }),
    ))
}

async fn fetch_leaderboard_slice(
    state: &AppState,
    key: &str,
    scope: LeaderboardScope,
    sort_order: ModeSortOrder,
    auth_user: Option<&UserRecord>,
    limit: usize,
) -> Result<BoardSlice, AppError> {
    match scope {
        LeaderboardScope::All => {
            state
                .leaderboards
                .store
                .top_entries(key, sort_order, limit)
                .await
        }
        LeaderboardScope::AroundMe => {
            let caller = auth_user
                .ok_or_else(|| AppError::unauthorized("Authentication required for around_me"))?;
            state
                .leaderboards
                .store
                .around_member(key, caller.id, sort_order, AROUND_ME_RADIUS)
                .await
        }
        LeaderboardScope::Friends => {
            let caller = auth_user
                .ok_or_else(|| AppError::unauthorized("Authentication required for friends"))?;
            let mut ids = state
                .leaderboards
                .repo
                .list_accepted_friend_ids(caller.id)
                .await?;
            if !ids.contains(&caller.id) {
                ids.push(caller.id);
            }
            let mut friends_slice = state
                .leaderboards
                .store
                .members_scores(key, &ids, sort_order)
                .await?;
            friends_slice.entries.truncate(limit);
            Ok(friends_slice)
        }
    }
}

async fn enrich_entries(
    state: &AppState,
    entries: Vec<crate::modules::leaderboards::store::RankedMember>,
    caller_id: Option<Uuid>,
) -> Result<Vec<LeaderboardEntryDto>, AppError> {
    let entry_user_ids: Vec<Uuid> = entries.iter().map(|entry| entry.user_id).collect();
    let profiles = state
        .leaderboards
        .repo
        .get_user_profiles(&entry_user_ids)
        .await?;

    Ok(entries
        .into_iter()
        .map(|entry| {
            let profile = profiles.get(&entry.user_id);
            LeaderboardEntryDto {
                rank: entry.rank,
                user_id: entry.user_id,
                username: profile.map_or_else(|| "deleted".to_owned(), |p| p.username.clone()),
                display_name: profile
                    .map_or_else(|| "Deleted Player".to_owned(), |p| p.display_name.clone()),
                avatar_url: profile.and_then(|p| p.avatar_url.clone()),
                level: profile.map_or(1, |p| p.level),
                score: entry.score,
                is_me: caller_id == Some(entry.user_id),
            }
        })
        .collect())
}
