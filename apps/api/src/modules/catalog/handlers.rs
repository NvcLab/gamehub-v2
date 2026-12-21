use axum::Json;
use axum::extract::{Path, State};
use http::header::{CACHE_CONTROL, HeaderName, HeaderValue};

use crate::core::error::{AppError, ErrorEnvelope};
use crate::core::state::AppState;
use crate::modules::catalog::dto::{
    BootstrapResponse, GameCatalogDetail, GameCatalogItem, GamesListResponse, PublicOidcConfig,
};

const BOOTSTRAP_CACHE_CONTROL: HeaderValue =
    HeaderValue::from_static("public, s-maxage=15, stale-while-revalidate=30");
const GAMES_CACHE_CONTROL: HeaderValue = HeaderValue::from_static("public, s-maxage=30");

/// Returns public platform bootstrap metadata (maintenance status, feature flags, banner,
/// sanitized ads configuration, public OIDC config, current season ID, and WebSocket protocol
/// version).
#[utoipa::path(
    get,
    path = "/api/v1/bootstrap",
    tag = "catalog",
    responses(
        (status = 200, description = "Public platform bootstrap configuration", body = BootstrapResponse),
        (status = 500, description = "Internal error while loading platform settings", body = ErrorEnvelope),
    )
)]
pub async fn get_bootstrap(
    State(state): State<AppState>,
) -> Result<([(HeaderName, HeaderValue); 1], Json<BootstrapResponse>), AppError> {
    let settings = state.catalog_repo.get_platform_settings().await?;
    let oidc = PublicOidcConfig::from_config(&state.config);
    let payload = BootstrapResponse::from_platform_settings(&settings, oidc);
    Ok(([(CACHE_CONTROL, BOOTSTRAP_CACHE_CONTROL)], Json(payload)))
}

/// Lists all enabled games ordered by featured status, sort order, and slug, with admin-disabled
/// modes filtered out.
#[utoipa::path(
    get,
    path = "/api/v1/games",
    tag = "catalog",
    responses(
        (status = 200, description = "List of enabled games in the catalog", body = GamesListResponse),
        (status = 500, description = "Internal error while loading game catalog", body = ErrorEnvelope),
    )
)]
pub async fn list_games(
    State(state): State<AppState>,
) -> Result<([(HeaderName, HeaderValue); 1], Json<GamesListResponse>), AppError> {
    let records = state.catalog_repo.list_enabled_games().await?;
    let games = records.iter().map(GameCatalogItem::from_record).collect();
    Ok((
        [(CACHE_CONTROL, GAMES_CACHE_CONTROL)],
        Json(GamesListResponse { games }),
    ))
}

/// Returns the full catalog metadata and manifest for a single enabled game.
#[utoipa::path(
    get,
    path = "/api/v1/games/{slug}",
    tag = "catalog",
    params(
        ("slug" = String, Path, description = "Unique kebab-case game slug")
    ),
    responses(
        (status = 200, description = "Enabled game catalog details", body = GameCatalogDetail),
        (status = 404, description = "Game not found or disabled", body = ErrorEnvelope),
        (status = 500, description = "Internal error while loading game details", body = ErrorEnvelope),
    )
)]
pub async fn get_game(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<([(HeaderName, HeaderValue); 1], Json<GameCatalogDetail>), AppError> {
    let Some(record) = state.catalog_repo.get_enabled_game(&slug).await? else {
        return Err(AppError::not_found(format!("Game '{slug}' not found")));
    };
    let detail = GameCatalogDetail::from_record(&record);
    Ok(([(CACHE_CONTROL, GAMES_CACHE_CONTROL)], Json(detail)))
}
