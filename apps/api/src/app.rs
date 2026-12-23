use std::sync::Arc;

use axum::routing::any;
use axum::{Extension, Router, middleware};
use http::Method;
use http::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE, HeaderName, HeaderValue};
use tower_http::compression::CompressionLayer;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer};
use tower_http::set_header::SetResponseHeaderLayer;
use tower_http::trace::TraceLayer;
use utoipa::OpenApi;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::core::auth::GUEST_ID_HEADER;
use crate::core::error::{
    AppError, ErrorBody, ErrorEnvelope, REQUEST_ID_HEADER, enrich_error_request_id,
};
use crate::core::models::UserRole;
use crate::core::models_progression::{AchievementKind, NotificationKind};
use crate::core::models_runs::{AnticheatStatus, DeviceType};
use crate::core::state::AppState;
use crate::modules::achievements::dto::{
    AchievementItemDto, AchievementLocaleDto, AchievementLocalesDto, AchievementTierDto,
    AchievementsListResponse, MarkNotificationsReadRequest, MarkNotificationsReadResponse,
    NotificationItemDto, NotificationsListResponse, UnlockedAchievementDto,
};
use crate::modules::achievements::handlers as achievements_handlers;
use crate::modules::auth::dto::{
    MeResponse, TelegramMiniAppAuthRequest, TelegramMiniAppAuthResponse, WsTicketResponse,
};
use crate::modules::auth::handlers as auth_handlers;
use crate::modules::catalog::dto::{
    BootstrapResponse, FeatureFlags, GameCatalogDetail, GameCatalogItem, GameModeDto,
    GamesListResponse, MaintenanceModeStatus, PublicAdsConfig, PublicOidcConfig,
};
use crate::modules::catalog::handlers as catalog_handlers;
use crate::modules::catalog::manifest::ModeSortOrder;
use crate::modules::daily::dto::{
    DailyArchiveChallengeDto, DailyArchiveResponse, DailyChallengeItemDto, DailyStreakSummaryDto,
    DailyTodayResponse,
};
use crate::modules::daily::handlers as daily_handlers;
use crate::modules::leaderboards::dto::{
    LeaderboardDeviceFilter, LeaderboardEntryDto, LeaderboardMeDto, LeaderboardPeriod,
    LeaderboardResponse, LeaderboardScope,
};
use crate::modules::leaderboards::handlers as leaderboards_handlers;
use crate::modules::og::crawler::{CrawlerMetaState, crawler_meta_middleware};
use crate::modules::og::{OgServices, handlers as og_handlers};
use crate::modules::progression::dto::{
    SeasonLeaderboardEntryDto, SeasonLeaderboardMeDto, SeasonLeaderboardResponse,
};
use crate::modules::progression::handlers as progression_handlers;
use crate::modules::runs::dto::{
    PlaytimeResponse, RecordPlaytimeRequest, RunDetailResponse, StartRunRequest, StartRunResponse,
    SubmitRunRequest, SubmitRunResponse,
};
use crate::modules::runs::handlers as runs_handlers;
use crate::modules::saves::dto::{DeleteGameSaveResponse, GameSaveResponse, PutGameSaveRequest};
use crate::modules::saves::handlers as saves_handlers;
use crate::routes::health::{DependencyStatus, HealthResponse, HealthStatus};
use crate::routes::{health, static_files};

const CONTENT_SECURITY_POLICY: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://telegram.org https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' wss: https:; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org";

#[derive(OpenApi)]
#[openapi(
    info(
        title = "GameHub v2 API",
        version = env!("CARGO_PKG_VERSION"),
        description = "REST API for the GameHub v2 multiplayer arcade platform."
    ),
    components(schemas(
        ErrorEnvelope,
        ErrorBody,
        HealthResponse,
        HealthStatus,
        DependencyStatus,
        UserRole,
        MeResponse,
        WsTicketResponse,
        TelegramMiniAppAuthRequest,
        TelegramMiniAppAuthResponse,
        BootstrapResponse,
        MaintenanceModeStatus,
        FeatureFlags,
        PublicAdsConfig,
        PublicOidcConfig,
        GamesListResponse,
        GameCatalogItem,
        GameCatalogDetail,
        GameModeDto,
        ModeSortOrder,
        DeviceType,
        AnticheatStatus,
        StartRunRequest,
        StartRunResponse,
        SubmitRunRequest,
        SubmitRunResponse,
        RunDetailResponse,
        RecordPlaytimeRequest,
        PlaytimeResponse,
        LeaderboardDeviceFilter,
        LeaderboardPeriod,
        LeaderboardScope,
        LeaderboardEntryDto,
        LeaderboardMeDto,
        LeaderboardResponse,
        SeasonLeaderboardEntryDto,
        SeasonLeaderboardMeDto,
        SeasonLeaderboardResponse,
        DailyChallengeItemDto,
        DailyStreakSummaryDto,
        DailyTodayResponse,
        DailyArchiveChallengeDto,
        DailyArchiveResponse,
        PutGameSaveRequest,
        GameSaveResponse,
        DeleteGameSaveResponse,
        AchievementKind,
        NotificationKind,
        UnlockedAchievementDto,
        AchievementLocaleDto,
        AchievementLocalesDto,
        AchievementTierDto,
        AchievementItemDto,
        AchievementsListResponse,
        NotificationItemDto,
        NotificationsListResponse,
        MarkNotificationsReadRequest,
        MarkNotificationsReadResponse,
    )),
    tags(
        (name = "system", description = "Platform health and operational endpoints"),
        (name = "auth", description = "Authentication, Telegram Mini App exchange, WebSocket tickets, and user profile"),
        (name = "catalog", description = "Public platform bootstrap and game catalog endpoints"),
        (name = "runs", description = "Solo/Daily run lifecycle, anti-cheat replay verification, and playtime tracking"),
        (name = "daily", description = "Daily Challenge deterministic seeds, streaks, monthly freezes, and past practice archive"),
        (name = "leaderboards", description = "Valkey 9 ZSET O(log N) game and seasonal platform leaderboards"),
        (name = "saves", description = "Cloud game saves with optimistic revision locking"),
        (name = "achievements", description = "Steam-style modular achievements catalog, progress, secret masking, and rarity percentages"),
        (name = "notifications", description = "In-app notification bell history and read acknowledgement"),
        (name = "og", description = "Dynamic 1200x630 PNG OpenGraph cards rendered via resvg with Cyrillic fonts")
    )
)]
struct ApiDoc;

fn api_openapi_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(health::health_check))
        .routes(routes!(auth_handlers::telegram_miniapp_auth))
        .routes(routes!(auth_handlers::create_ws_ticket))
        .routes(routes!(auth_handlers::get_me))
        .routes(routes!(auth_handlers::patch_me_profile))
        .routes(routes!(catalog_handlers::get_bootstrap))
        .routes(routes!(catalog_handlers::list_games))
        .routes(routes!(catalog_handlers::get_game))
        .routes(routes!(runs_handlers::start_run))
        .routes(routes!(runs_handlers::submit_run))
        .routes(routes!(runs_handlers::get_run))
        .routes(routes!(runs_handlers::get_run_replay))
        .routes(routes!(runs_handlers::record_playtime))
        .routes(routes!(daily_handlers::get_daily_today))
        .routes(routes!(daily_handlers::get_daily_archive))
        .routes(routes!(progression_handlers::get_season_leaderboard))
        .routes(routes!(leaderboards_handlers::get_leaderboard))
        .routes(routes!(
            saves_handlers::get_game_save,
            saves_handlers::put_game_save,
            saves_handlers::delete_game_save
        ))
        .routes(routes!(achievements_handlers::list_achievements))
        .routes(routes!(achievements_handlers::list_notifications))
        .routes(routes!(achievements_handlers::mark_notifications_read))
        .routes(routes!(og_handlers::get_run_og_card))
        .routes(routes!(og_handlers::get_game_og_card))
        .routes(routes!(og_handlers::get_profile_og_card))
}

/// Builds the complete `OpenAPI` 3.1 specification without connecting to `PostgreSQL`, `Valkey`,
/// or reading production secrets.
pub fn build_openapi() -> utoipa::openapi::OpenApi {
    let (_, openapi) = api_openapi_router().split_for_parts();
    openapi
}

/// Builds the configured `Axum` application [`Router`] with middleware stack and static SPA host.
pub fn build_router(state: AppState) -> Router {
    let og = OgServices::live(&state);
    build_router_with_og(state, og)
}

/// Builds the configured `Axum` application [`Router`] using an explicit [`OgServices`] bundle
/// (useful for deterministic router integration tests).
pub fn build_router_with_og(state: AppState, og: Arc<OgServices>) -> Router {
    let (api_router, _openapi) = api_openapi_router().split_for_parts();

    let x_request_id = HeaderName::from_static(REQUEST_ID_HEADER);
    let cors = build_cors_layer(&state.config.public_origin, &x_request_id);
    let crawler_state = CrawlerMetaState {
        static_dir: state.config.static_dir.clone(),
        public_origin: state.config.public_origin.clone(),
        og: Arc::clone(&og),
    };
    let static_service = static_files::service(&state.config.static_dir).layer(
        middleware::from_fn_with_state(crawler_state, crawler_meta_middleware),
    );

    api_router
        .route(
            "/api/v1/notifications",
            axum::routing::delete(achievements_handlers::clear_notifications),
        )
        .route(
            "/api/v1/notifications/{id}",
            axum::routing::delete(achievements_handlers::delete_notification),
        )
        .merge(crate::modules::admin::router())
        .merge(crate::modules::pvp::router())
        .merge(crate::modules::social::router())
        .route("/api/{*rest}", any(api_not_found))
        .layer(Extension(og))
        .with_state(state)
        .fallback_service(static_service)
        .layer(SetResponseHeaderLayer::overriding(
            HeaderName::from_static("x-content-type-options"),
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            HeaderName::from_static("referrer-policy"),
            HeaderValue::from_static("strict-origin-when-cross-origin"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            HeaderName::from_static("permissions-policy"),
            HeaderValue::from_static("camera=(), microphone=(), geolocation=(), payment=()"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            HeaderName::from_static("cross-origin-opener-policy"),
            HeaderValue::from_static("same-origin-allow-popups"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            HeaderName::from_static("content-security-policy"),
            HeaderValue::from_static(CONTENT_SECURITY_POLICY),
        ))
        .layer(CompressionLayer::new().br(true).gzip(true))
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .layer(middleware::from_fn(enrich_error_request_id))
        .layer(PropagateRequestIdLayer::new(x_request_id.clone()))
        .layer(SetRequestIdLayer::new(x_request_id, MakeRequestUuid))
}

fn build_cors_layer(public_origin: &str, request_id_header: &HeaderName) -> CorsLayer {
    let allow_origin = match HeaderValue::from_str(public_origin) {
        Ok(origin) => AllowOrigin::exact(origin),
        Err(err) => {
            tracing::warn!(
                error = %err,
                origin = %public_origin,
                "invalid PUBLIC_ORIGIN for CORS header; disallowing cross-origin requests"
            );
            AllowOrigin::list(Vec::<HeaderValue>::new())
        }
    };

    CorsLayer::new()
        .allow_origin(allow_origin)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            AUTHORIZATION,
            CONTENT_TYPE,
            ACCEPT,
            request_id_header.clone(),
            HeaderName::from_static(GUEST_ID_HEADER),
        ])
        .expose_headers([request_id_header.clone()])
        .allow_credentials(true)
}

async fn api_not_found() -> AppError {
    AppError::not_found("API endpoint not found")
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::Arc;

    use axum::body::Body;
    use fred::clients::Client as ValkeyClient;
    use fred::types::config::Config as ValkeyConfig;
    use http::{Request, StatusCode};
    use http_body_util::BodyExt;
    use sqlx::postgres::PgPoolOptions;
    use tempfile::TempDir;
    use tower::ServiceExt;

    use super::*;
    use crate::core::config::AppConfig;
    use crate::core::state::{HealthCheckFuture, HealthProbe};

    struct MockHealthProbe {
        pg_ok: bool,
        valkey_ok: bool,
    }

    impl HealthProbe for MockHealthProbe {
        fn check_postgres(&self) -> HealthCheckFuture<'_> {
            let ok = self.pg_ok;
            Box::pin(async move {
                if ok {
                    Ok(())
                } else {
                    Err("mock postgres failure".to_owned())
                }
            })
        }

        fn check_valkey(&self) -> HealthCheckFuture<'_> {
            let ok = self.valkey_ok;
            Box::pin(async move {
                if ok {
                    Ok(())
                } else {
                    Err("mock valkey failure".to_owned())
                }
            })
        }
    }

    fn test_state(
        static_dir: PathBuf,
        pg_ok: bool,
        valkey_ok: bool,
    ) -> Result<AppState, Box<dyn std::error::Error>> {
        let config = AppConfig::for_test(static_dir);
        let idwick = config.build_idwick_client()?;
        let pg = PgPoolOptions::new().connect_lazy(&config.database_url)?;
        let valkey = ValkeyClient::new(ValkeyConfig::default(), None, None, None);
        let probe: Arc<dyn HealthProbe> = Arc::new(MockHealthProbe { pg_ok, valkey_ok });
        Ok(AppState::with_health_probe(
            config, pg, valkey, idwick, probe,
        ))
    }

    #[test]
    fn build_openapi_produces_valid_openapi_3_1_with_health_and_error_envelope()
    -> Result<(), Box<dyn std::error::Error>> {
        let spec = build_openapi();
        let json = serde_json::to_value(&spec)?;

        let version = json
            .get("openapi")
            .and_then(serde_json::Value::as_str)
            .ok_or("missing openapi version field")?;
        assert!(
            version.starts_with("3.1"),
            "expected OpenAPI 3.1.x, got {version}"
        );

        let health_path = json
            .pointer("/paths/~1api~1v1~1health/get")
            .ok_or("missing GET /api/v1/health path")?;
        assert!(health_path.get("responses").is_some());

        let error_schema = json
            .pointer("/components/schemas/ErrorEnvelope")
            .ok_or("missing ErrorEnvelope component schema")?;
        assert!(error_schema.is_object());
        Ok(())
    }

    #[tokio::test]
    async fn health_endpoint_returns_200_when_both_probes_succeed()
    -> Result<(), Box<dyn std::error::Error>> {
        let tmp = TempDir::new()?;
        let router = build_router(test_state(tmp.path().to_path_buf(), true, true)?);

        let response = router
            .oneshot(
                Request::builder()
                    .uri("/api/v1/health")
                    .body(Body::empty())?,
            )
            .await?;

        assert_eq!(response.status(), StatusCode::OK);
        assert!(response.headers().contains_key(REQUEST_ID_HEADER));

        let body = response.into_body().collect().await?.to_bytes();
        let payload: HealthResponse = serde_json::from_slice(&body)?;
        assert_eq!(payload.status, HealthStatus::Ok);
        assert_eq!(payload.postgres, DependencyStatus::Ok);
        assert_eq!(payload.valkey, DependencyStatus::Ok);
        assert_eq!(payload.version, env!("CARGO_PKG_VERSION"));
        Ok(())
    }

    #[tokio::test]
    async fn health_endpoint_returns_503_when_postgres_fails()
    -> Result<(), Box<dyn std::error::Error>> {
        let tmp = TempDir::new()?;
        let router = build_router(test_state(tmp.path().to_path_buf(), false, true)?);

        let response = router
            .oneshot(
                Request::builder()
                    .uri("/api/v1/health")
                    .body(Body::empty())?,
            )
            .await?;

        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = response.into_body().collect().await?.to_bytes();
        let payload: HealthResponse = serde_json::from_slice(&body)?;
        assert_eq!(payload.status, HealthStatus::Degraded);
        assert_eq!(payload.postgres, DependencyStatus::Error);
        assert_eq!(payload.valkey, DependencyStatus::Ok);
        Ok(())
    }

    #[tokio::test]
    async fn health_endpoint_returns_503_when_valkey_fails()
    -> Result<(), Box<dyn std::error::Error>> {
        let tmp = TempDir::new()?;
        let router = build_router(test_state(tmp.path().to_path_buf(), true, false)?);

        let response = router
            .oneshot(
                Request::builder()
                    .uri("/api/v1/health")
                    .body(Body::empty())?,
            )
            .await?;

        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = response.into_body().collect().await?.to_bytes();
        let payload: HealthResponse = serde_json::from_slice(&body)?;
        assert_eq!(payload.status, HealthStatus::Degraded);
        assert_eq!(payload.postgres, DependencyStatus::Ok);
        assert_eq!(payload.valkey, DependencyStatus::Error);
        Ok(())
    }

    #[tokio::test]
    async fn unknown_api_route_returns_error_envelope_with_propagated_request_id()
    -> Result<(), Box<dyn std::error::Error>> {
        let tmp = TempDir::new()?;
        let router = build_router(test_state(tmp.path().to_path_buf(), true, true)?);

        let response = router
            .oneshot(
                Request::builder()
                    .uri("/api/v1/nonexistent")
                    .header(REQUEST_ID_HEADER, "trace-abc-999")
                    .body(Body::empty())?,
            )
            .await?;

        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            response
                .headers()
                .get(REQUEST_ID_HEADER)
                .and_then(|v| v.to_str().ok()),
            Some("trace-abc-999")
        );

        let body = response.into_body().collect().await?.to_bytes();
        let envelope: ErrorEnvelope = serde_json::from_slice(&body)?;
        assert_eq!(envelope.error.code, "not_found");
        assert_ne!(envelope.error.message, "");
        assert_eq!(envelope.error.request_id.as_deref(), Some("trace-abc-999"));
        Ok(())
    }

    #[tokio::test]
    async fn static_router_sets_immutable_cache_on_assets_spa_fallback_and_security_headers()
    -> Result<(), Box<dyn std::error::Error>> {
        let tmp = TempDir::new()?;
        let assets_dir = tmp.path().join("assets");
        std::fs::create_dir_all(&assets_dir)?;
        std::fs::write(assets_dir.join("app.js"), "console.log('gamehub');")?;
        std::fs::write(
            tmp.path().join("index.html"),
            "<!doctype html><html><body>GameHub SPA</body></html>",
        )?;

        let router = build_router(test_state(tmp.path().to_path_buf(), true, true)?);

        // 1. Hashed asset under /assets/* gets long-lived immutable Cache-Control + security headers
        let asset_res = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/assets/app.js")
                    .body(Body::empty())?,
            )
            .await?;

        assert_eq!(asset_res.status(), StatusCode::OK);
        assert_eq!(
            asset_res
                .headers()
                .get(http::header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("public, max-age=31536000, immutable")
        );
        assert_eq!(
            asset_res
                .headers()
                .get("x-content-type-options")
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
        assert_eq!(
            asset_res
                .headers()
                .get("referrer-policy")
                .and_then(|v| v.to_str().ok()),
            Some("strict-origin-when-cross-origin")
        );
        let csp = asset_res
            .headers()
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok())
            .ok_or("missing content-security-policy header")?;
        assert!(
            csp.contains("frame-ancestors 'self' https://web.telegram.org https://*.telegram.org")
        );

        // 2. SPA route falls back to index.html with HTTP 200 and Cache-Control: no-cache
        let spa_res = router
            .oneshot(Request::builder().uri("/games/snake").body(Body::empty())?)
            .await?;

        assert_eq!(spa_res.status(), StatusCode::OK);
        assert_eq!(
            spa_res
                .headers()
                .get(http::header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("no-cache")
        );
        let spa_body = spa_res.into_body().collect().await?.to_bytes();
        let spa_html = std::str::from_utf8(&spa_body)?;
        assert!(spa_html.contains("GameHub SPA"));
        Ok(())
    }
}
