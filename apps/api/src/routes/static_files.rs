use std::path::Path;

use axum::Router;
use axum::extract::Request;
use axum::middleware::{self, Next};
use axum::response::Response;
use http::HeaderValue;
use http::header::{CACHE_CONTROL, CONTENT_TYPE};
use tower_http::services::{ServeDir, ServeFile};

const IMMUTABLE_ASSETS_CACHE: &str = "public, max-age=31536000, immutable";
const INDEX_NO_CACHE: &str = "no-cache";

/// Builds the pre-compressed (`.br` / `.gz`) static file service with SPA fallback to `index.html`
/// and `Cache-Control` headers tailored for Vite hashed `/assets/*` bundles vs `index.html`.
///
/// Missing `/assets/*` files intentionally return `404 Not Found` (not `index.html`) so browsers
/// never fail with a `text/html` MIME error on stale hashed chunks after a deployment.
pub fn service(static_dir: &Path) -> Router {
    let assets_dir = static_dir.join("assets");
    let serve_assets = ServeDir::new(assets_dir)
        .precompressed_br()
        .precompressed_gzip();

    let index_path = static_dir.join("index.html");
    let serve = ServeDir::new(static_dir)
        .precompressed_br()
        .precompressed_gzip()
        .fallback(
            ServeFile::new(index_path)
                .precompressed_br()
                .precompressed_gzip(),
        );

    Router::new()
        .nest_service("/assets", serve_assets)
        .fallback_service(serve)
        .layer(middleware::from_fn(apply_cache_headers))
}

async fn apply_cache_headers(request: Request, next: Next) -> Response {
    let path = request.uri().path().to_owned();
    let mut response = next.run(request).await;

    if path.starts_with("/assets/") && response.status().is_success() {
        response.headers_mut().insert(
            CACHE_CONTROL,
            HeaderValue::from_static(IMMUTABLE_ASSETS_CACHE),
        );
        return response;
    }

    let is_html = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|mime| mime.starts_with("text/html"));

    if path == "/" || path == "/index.html" || is_html {
        response
            .headers_mut()
            .insert(CACHE_CONTROL, HeaderValue::from_static(INDEX_NO_CACHE));
    }

    response
}
