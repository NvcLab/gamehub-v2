use std::collections::HashSet;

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
    AROUND_ME_RADIUS, LeaderboardDeviceFilter, LeaderboardEntryDto, LeaderboardMeDto,
    LeaderboardQuery, LeaderboardResponse, LeaderboardScope, MAX_LEADERBOARD_LIMIT,
};
use crate::modules::leaderboards::keys::{format_period_key, leaderboard_key};
use crate::modules::leaderboards::repo::PvpRatingRow;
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
    let period_key = format_period_key(query.period, today);
    let cache_control = if auth_user.is_none() && query.scope == LeaderboardScope::All {
        PUBLIC_LEADERBOARD_CACHE_CONTROL
    } else {
        PRIVATE_LEADERBOARD_CACHE_CONTROL
    };

    let (total_players, entries, me) = resolve_leaderboard_data(
        &state, &game.slug, mode, season_id, &query, today, auth_user,
    )
    .await?;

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
            total_players,
            entries,
            me,
        }),
    ))
}

async fn resolve_leaderboard_data(
    state: &AppState,
    game_slug: &str,
    mode: &crate::modules::catalog::GameModeDto,
    season_id: i32,
    query: &LeaderboardQuery,
    today: chrono::NaiveDate,
    auth_user: Option<&UserRecord>,
) -> Result<(u64, Vec<LeaderboardEntryDto>, Option<LeaderboardMeDto>), AppError> {
    let limit = usize::try_from(query.limit).unwrap_or(50);

    if mode.rating_strategy != "none" {
        let pvp_rows = state
            .leaderboards
            .repo
            .fetch_pvp_ratings(game_slug, &mode.id, season_id)
            .await?;
        return build_pvp_leaderboard(state, pvp_rows, query.scope, auth_user, limit).await;
    }

    let key = leaderboard_key(
        game_slug,
        &mode.id,
        season_id,
        query.device,
        query.period,
        today,
    );
    let slice =
        fetch_leaderboard_slice(state, &key, query.scope, mode.sort_order, auth_user, limit)
            .await?;

    if slice.entries.is_empty() {
        let pvp_rows = state
            .leaderboards
            .repo
            .fetch_pvp_ratings(game_slug, &mode.id, season_id)
            .await?;
        if !pvp_rows.is_empty() {
            return build_pvp_leaderboard(state, pvp_rows, query.scope, auth_user, limit).await;
        }
    }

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

    let entries = enrich_entries(
        state,
        game_slug,
        &mode.id,
        season_id,
        query.device,
        mode.sort_order,
        slice.entries,
        auth_user.map(|u| u.id),
    )
    .await?;

    Ok((slice.total_players, entries, me))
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

#[allow(clippy::too_many_arguments)]
async fn enrich_entries(
    state: &AppState,
    game_slug: &str,
    mode_id: &str,
    season_id: i32,
    device: LeaderboardDeviceFilter,
    sort_order: ModeSortOrder,
    entries: Vec<crate::modules::leaderboards::store::RankedMember>,
    caller_id: Option<Uuid>,
) -> Result<Vec<LeaderboardEntryDto>, AppError> {
    let entry_user_ids: Vec<Uuid> = entries.iter().map(|entry| entry.user_id).collect();
    let profiles = state
        .leaderboards
        .repo
        .get_user_profiles(&entry_user_ids)
        .await?;
    let best_runs = state
        .leaderboards
        .repo
        .get_best_runs_for_users(
            game_slug,
            mode_id,
            season_id,
            device,
            sort_order,
            &entry_user_ids,
        )
        .await?;

    Ok(entries
        .into_iter()
        .map(|entry| {
            let profile = profiles.get(&entry.user_id);
            let run_meta = best_runs.get(&entry.user_id);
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
                run_id: run_meta.map(|m| m.run_id),
                device: run_meta.map(|m| m.device_type.as_str().to_owned()),
                rating: None,
                rating_rd: None,
            }
        })
        .collect())
}

#[allow(clippy::cast_possible_truncation)]
fn rating_to_score(rating: f64) -> i64 {
    rating.round() as i64
}

async fn build_pvp_leaderboard(
    state: &AppState,
    all_rows: Vec<PvpRatingRow>,
    scope: LeaderboardScope,
    auth_user: Option<&UserRecord>,
    limit: usize,
) -> Result<(u64, Vec<LeaderboardEntryDto>, Option<LeaderboardMeDto>), AppError> {
    let total_players = u64::try_from(all_rows.len()).unwrap_or(u64::MAX);
    let caller_id = auth_user.map(|u| u.id);

    let me = caller_id.and_then(|uid| {
        all_rows.iter().position(|r| r.user_id == uid).map(|idx| {
            let row = &all_rows[idx];
            LeaderboardMeDto {
                rank: u64::try_from(idx + 1).unwrap_or(u64::MAX),
                total_players,
                score: rating_to_score(row.rating),
            }
        })
    });

    let selected: Vec<(u64, PvpRatingRow)> = match scope {
        LeaderboardScope::All => all_rows
            .into_iter()
            .enumerate()
            .take(limit)
            .map(|(idx, row)| (u64::try_from(idx + 1).unwrap_or(u64::MAX), row))
            .collect(),
        LeaderboardScope::AroundMe => {
            let Some(uid) = caller_id else {
                return Err(AppError::unauthorized(
                    "Authentication required for around_me",
                ));
            };
            if let Some(pos) = all_rows.iter().position(|r| r.user_id == uid) {
                let start = pos.saturating_sub(AROUND_ME_RADIUS);
                let end = (pos + AROUND_ME_RADIUS + 1).min(all_rows.len());
                all_rows[start..end]
                    .iter()
                    .enumerate()
                    .map(|(offset, row)| {
                        (
                            u64::try_from(start + offset + 1).unwrap_or(u64::MAX),
                            row.clone(),
                        )
                    })
                    .collect()
            } else {
                Vec::new()
            }
        }
        LeaderboardScope::Friends => {
            let Some(uid) = caller_id else {
                return Err(AppError::unauthorized(
                    "Authentication required for friends",
                ));
            };
            let mut friend_ids: HashSet<Uuid> = state
                .leaderboards
                .repo
                .list_accepted_friend_ids(uid)
                .await?
                .into_iter()
                .collect();
            friend_ids.insert(uid);
            all_rows
                .into_iter()
                .filter(|r| friend_ids.contains(&r.user_id))
                .enumerate()
                .take(limit)
                .map(|(idx, row)| (u64::try_from(idx + 1).unwrap_or(u64::MAX), row))
                .collect()
        }
    };

    let selected_ids: Vec<Uuid> = selected.iter().map(|(_, r)| r.user_id).collect();
    let profiles = state
        .leaderboards
        .repo
        .get_user_profiles(&selected_ids)
        .await?;

    let effective_total = if scope == LeaderboardScope::Friends {
        u64::try_from(selected.len()).unwrap_or(u64::MAX)
    } else {
        total_players
    };

    let entries = selected
        .into_iter()
        .map(|(rank, row)| {
            let profile = profiles.get(&row.user_id);
            LeaderboardEntryDto {
                rank,
                user_id: row.user_id,
                username: profile.map_or_else(|| "deleted".to_owned(), |p| p.username.clone()),
                display_name: profile
                    .map_or_else(|| "Deleted Player".to_owned(), |p| p.display_name.clone()),
                avatar_url: profile.and_then(|p| p.avatar_url.clone()),
                level: profile.map_or(1, |p| p.level),
                score: rating_to_score(row.rating),
                is_me: caller_id == Some(row.user_id),
                run_id: None,
                device: None,
                rating: Some(row.rating),
                rating_rd: Some(row.rating_rd),
            }
        })
        .collect();

    Ok((effective_total, entries, me))
}
