use std::sync::Arc;

use axum::Extension;
use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use http::header::{CACHE_CONTROL, CONTENT_TYPE, HeaderValue};
use uuid::Uuid;

use crate::core::error::{AppError, ErrorEnvelope};
use crate::modules::og::{OG_CACHE_TTL_SECS, OgServices};

const OG_IMAGE_CACHE_CONTROL: &str = "public, max-age=86400, immutable";
const PNG_CONTENT_TYPE: &str = "image/png";

/// Returns a dynamically rendered 1200x630 PNG `OpenGraph` card for a verified public game run.
///
/// Callers request `/api/v1/og/run/{run_id}.png` (the `.png` suffix is validated by the handler).
#[utoipa::path(
    get,
    path = "/api/v1/og/run/{run_id}",
    tag = "og",
    params(
        ("run_id" = String, Path, description = "Verified run identifier with `.png` suffix (e.g. `{uuid}.png`)")
    ),
    responses(
        (status = 200, description = "Rendered 1200x630 PNG OpenGraph card", content_type = "image/png"),
        (status = 404, description = "Run not found, unverified, or private", body = ErrorEnvelope),
    )
)]
pub async fn get_run_og_card(
    Extension(og): Extension<Arc<OgServices>>,
    Path(raw_run_id): Path<String>,
) -> Result<Response, AppError> {
    let raw_uuid = raw_run_id
        .trim()
        .strip_suffix(".png")
        .ok_or_else(|| AppError::not_found("Run OG card not found"))?;
    let run_id =
        Uuid::parse_str(raw_uuid).map_err(|_| AppError::not_found("Run OG card not found"))?;
    let cache_key = format!("cache:og:run:{run_id}");
    if let Some(cached) = og.cache.get(&cache_key).await? {
        return Ok(png_response(cached));
    }

    let data = og
        .repo
        .get_run_card_data(run_id)
        .await?
        .ok_or_else(|| AppError::not_found("Run OG card not found"))?;

    let renderer = Arc::clone(&og.renderer);
    let png = tokio::task::spawn_blocking(move || renderer.render_run_card(&data))
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %run_id, "OG run card render task failed");
            AppError::internal("Failed to render OG card")
        })?
        .map_err(|err| {
            tracing::error!(error = %err, %run_id, "resvg failed to render run OG card");
            AppError::internal("Failed to render OG card")
        })?;

    og.cache.set(&cache_key, &png, OG_CACHE_TTL_SECS).await?;
    Ok(png_response(png))
}

/// Returns a dynamically rendered 1200x630 PNG `OpenGraph` card for an enabled game.
///
/// Callers request `/api/v1/og/game/{slug}.png` (the `.png` suffix is validated by the handler).
#[utoipa::path(
    get,
    path = "/api/v1/og/game/{slug}",
    tag = "og",
    params(
        ("slug" = String, Path, description = "Unique game slug with `.png` suffix (e.g. `snake.png`)")
    ),
    responses(
        (status = 200, description = "Rendered 1200x630 PNG OpenGraph card", content_type = "image/png"),
        (status = 404, description = "Game not found or disabled", body = ErrorEnvelope),
    )
)]
pub async fn get_game_og_card(
    Extension(og): Extension<Arc<OgServices>>,
    Path(raw_slug): Path<String>,
) -> Result<Response, AppError> {
    let clean_slug = raw_slug
        .trim()
        .strip_suffix(".png")
        .ok_or_else(|| AppError::not_found("Game OG card not found"))?;
    if !is_safe_path_segment(clean_slug) {
        return Err(AppError::not_found("Game OG card not found"));
    }

    let cache_key = format!("cache:og:game:{clean_slug}");
    if let Some(cached) = og.cache.get(&cache_key).await? {
        return Ok(png_response(cached));
    }

    let data = og
        .repo
        .get_game_card_data(clean_slug)
        .await?
        .ok_or_else(|| AppError::not_found("Game OG card not found"))?;

    let renderer = Arc::clone(&og.renderer);
    let slug_owned = clean_slug.to_owned();
    let png = tokio::task::spawn_blocking(move || renderer.render_game_card(&data))
        .await
        .map_err(|err| {
            tracing::error!(error = %err, slug = %slug_owned, "OG game card render task failed");
            AppError::internal("Failed to render OG card")
        })?
        .map_err(|err| {
            tracing::error!(error = %err, "resvg failed to render game OG card");
            AppError::internal("Failed to render OG card")
        })?;

    og.cache.set(&cache_key, &png, OG_CACHE_TTL_SECS).await?;
    Ok(png_response(png))
}

/// Returns a dynamically rendered 1200x630 PNG `OpenGraph` card for a public player profile.
///
/// Callers request `/api/v1/og/profile/{username}.png` (the `.png` suffix is validated by the handler).
#[utoipa::path(
    get,
    path = "/api/v1/og/profile/{username}",
    tag = "og",
    params(
        ("username" = String, Path, description = "Public player username with `.png` suffix (e.g. `alex.png`)")
    ),
    responses(
        (status = 200, description = "Rendered 1200x630 PNG OpenGraph card", content_type = "image/png"),
        (status = 404, description = "Player profile not found or private", body = ErrorEnvelope),
    )
)]
pub async fn get_profile_og_card(
    Extension(og): Extension<Arc<OgServices>>,
    Path(raw_username): Path<String>,
) -> Result<Response, AppError> {
    let clean_username = raw_username
        .trim()
        .strip_suffix(".png")
        .ok_or_else(|| AppError::not_found("Profile OG card not found"))?;
    if !is_safe_path_segment(clean_username) {
        return Err(AppError::not_found("Profile OG card not found"));
    }

    let normalized = clean_username.to_ascii_lowercase();
    let cache_key = format!("cache:og:profile:{normalized}");
    if let Some(cached) = og.cache.get(&cache_key).await? {
        return Ok(png_response(cached));
    }

    let data = og
        .repo
        .get_profile_card_data(clean_username)
        .await?
        .ok_or_else(|| AppError::not_found("Profile OG card not found"))?;

    let renderer = Arc::clone(&og.renderer);
    let png = tokio::task::spawn_blocking(move || renderer.render_profile_card(&data))
        .await
        .map_err(|err| {
            tracing::error!(error = %err, username = %normalized, "OG profile card render task failed");
            AppError::internal("Failed to render OG card")
        })?
        .map_err(|err| {
            tracing::error!(error = %err, "resvg failed to render profile OG card");
            AppError::internal("Failed to render OG card")
        })?;

    og.cache.set(&cache_key, &png, OG_CACHE_TTL_SECS).await?;
    Ok(png_response(png))
}

fn png_response(bytes: Vec<u8>) -> Response {
    let mut response = (StatusCode::OK, bytes).into_response();
    response
        .headers_mut()
        .insert(CONTENT_TYPE, HeaderValue::from_static(PNG_CONTENT_TYPE));
    response.headers_mut().insert(
        CACHE_CONTROL,
        HeaderValue::from_static(OG_IMAGE_CACHE_CONTROL),
    );
    response
}

fn is_safe_path_segment(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.')
        && !value.contains("..")
}
