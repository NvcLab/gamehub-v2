use std::collections::HashMap;
use std::error::Error;
use std::fs;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use chrono::Utc;
use fred::clients::Client as ValkeyClient;
use fred::types::config::Config as ValkeyConfig;
use http::header::CACHE_CONTROL;
use http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use idwick_sdk::SecretString;
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use tempfile::TempDir;
use tower::ServiceExt;

use gamehub_api::app::build_router;
use gamehub_api::core::config::AppConfig;
use gamehub_api::core::db::run_migrations;
use gamehub_api::core::error::{AppError, ErrorEnvelope};
use gamehub_api::core::models::{GameRecord, platform_setting_keys};
use gamehub_api::core::state::AppState;
use gamehub_api::modules::catalog::{
    BootstrapResponse, CatalogFuture, CatalogRepository, GameCatalogDetail, GamesListResponse,
    ModeSortOrder, ParsedGameManifest, PgCatalogRepository, SyncSummary, WS_PROTOCOL_VERSION,
    load_manifests_from_dir, sync_manifests_from_dir,
};

struct InMemoryCatalogRepo {
    games: Mutex<Vec<GameRecord>>,
    settings: Mutex<HashMap<String, Value>>,
}

impl InMemoryCatalogRepo {
    fn new(games: Vec<GameRecord>, settings: HashMap<String, Value>) -> Self {
        Self {
            games: Mutex::new(games),
            settings: Mutex::new(settings),
        }
    }
}

impl CatalogRepository for InMemoryCatalogRepo {
    fn sync_manifests<'a>(
        &'a self,
        manifests: &'a [ParsedGameManifest],
    ) -> CatalogFuture<'a, SyncSummary> {
        let manifests = manifests.to_vec();
        Box::pin(async move {
            let mut guard = self
                .games
                .lock()
                .map_err(|_| AppError::internal("mock catalog games mutex poisoned"))?;
            let mut summary = SyncSummary {
                total: manifests.len(),
                inserted: 0,
                updated: 0,
                synced_slugs: Vec::with_capacity(manifests.len()),
            };
            let now = Utc::now();

            for item in manifests {
                if let Some(existing) = guard.iter_mut().find(|g| g.slug == item.slug) {
                    existing.version = item.version;
                    existing.engine_version = item.engine_version;
                    existing.category = item.category;
                    existing.accent = item.accent;
                    existing.config_json = item.raw_json;
                    existing.updated_at = now;
                    summary.updated += 1;
                } else {
                    guard.push(GameRecord {
                        slug: item.slug.clone(),
                        version: item.version,
                        engine_version: item.engine_version,
                        current_season_id: 1,
                        category: item.category,
                        accent: item.accent,
                        config_json: item.raw_json,
                        admin_overrides_json: json!({}),
                        is_enabled: item.default_enabled,
                        is_featured: false,
                        sort_order: item.sort_order,
                        updated_at: now,
                    });
                    summary.inserted += 1;
                }
                summary.synced_slugs.push(item.slug);
            }

            Ok(summary)
        })
    }

    fn list_enabled_games(&self) -> CatalogFuture<'_, Vec<GameRecord>> {
        Box::pin(async move {
            let guard = self
                .games
                .lock()
                .map_err(|_| AppError::internal("mock catalog games mutex poisoned"))?;
            let mut enabled: Vec<GameRecord> =
                guard.iter().filter(|g| g.is_enabled).cloned().collect();
            enabled.sort_by(|a, b| {
                b.is_featured
                    .cmp(&a.is_featured)
                    .then_with(|| a.sort_order.cmp(&b.sort_order))
                    .then_with(|| a.slug.cmp(&b.slug))
            });
            Ok(enabled)
        })
    }

    fn get_enabled_game<'a>(&'a self, slug: &'a str) -> CatalogFuture<'a, Option<GameRecord>> {
        let slug = slug.to_owned();
        Box::pin(async move {
            let guard = self
                .games
                .lock()
                .map_err(|_| AppError::internal("mock catalog games mutex poisoned"))?;
            Ok(guard
                .iter()
                .find(|g| g.slug == slug && g.is_enabled)
                .cloned())
        })
    }

    fn get_platform_settings(&self) -> CatalogFuture<'_, HashMap<String, Value>> {
        Box::pin(async move {
            let guard = self
                .settings
                .lock()
                .map_err(|_| AppError::internal("mock platform settings mutex poisoned"))?;
            Ok(guard.clone())
        })
    }
}

fn build_test_app(
    games: Vec<GameRecord>,
    settings: HashMap<String, Value>,
) -> Result<(axum::Router, TempDir), Box<dyn Error>> {
    let tmp = TempDir::new()?;
    let config = AppConfig::for_test(tmp.path().to_path_buf());
    let pg = PgPoolOptions::new().connect_lazy(&config.database_url)?;
    let valkey = ValkeyClient::new(
        ValkeyConfig::from_url(&config.fred_valkey_url())?,
        None,
        None,
        None,
    );
    let idwick = config.build_idwick_client()?;
    let repo: Arc<dyn CatalogRepository> = Arc::new(InMemoryCatalogRepo::new(games, settings));
    let state = AppState::new(config, pg, valkey, idwick).with_catalog_repo(repo);
    Ok((build_router(state), tmp))
}

fn sample_game_record(
    slug: &str,
    is_enabled: bool,
    is_featured: bool,
    sort_order: i32,
    admin_overrides_json: Value,
) -> GameRecord {
    GameRecord {
        slug: slug.to_owned(),
        version: "1.0.0".to_owned(),
        engine_version: 1,
        current_season_id: 2,
        category: "puzzle".to_owned(),
        accent: "violet".to_owned(),
        config_json: json!({
            "slug": slug,
            "version": "1.0.0",
            "engineVersion": 1,
            "category": "puzzle",
            "icon": "Grid2x2",
            "accent": "violet",
            "displayMode": "standard",
            "supportedDevices": ["desktop", "mobile"],
            "tags": ["puzzle", "arcade"],
            "anticheat": { "strategy": "deterministic_replay", "minDurationMs": 15000 },
            "saves": { "enabled": false, "schemaVersion": 1 },
            "multiplayer": { "enabled": false, "minPlayers": 2, "maxPlayers": 2 },
            "defaultSettings": { "ghostPiece": true },
            "modes": [
                {
                    "id": "marathon",
                    "sortOrder": "desc",
                    "scoreUnit": "points",
                    "dailyEligible": true,
                    "splitDeviceLeaderboard": true,
                    "rating": { "strategy": "none" }
                },
                {
                    "id": "sprint",
                    "sortOrder": "asc",
                    "scoreUnit": "time_ms",
                    "dailyEligible": true,
                    "splitDeviceLeaderboard": true,
                    "rating": { "strategy": "none" }
                }
            ],
            "achievements": []
        }),
        admin_overrides_json,
        is_enabled,
        is_featured,
        sort_order,
        updated_at: Utc::now(),
    }
}

#[tokio::test]
async fn get_bootstrap_returns_cache_header_and_sanitized_ads_config() -> Result<(), Box<dyn Error>>
{
    let mut settings = HashMap::new();
    settings.insert(
        platform_setting_keys::MAINTENANCE_MODE.to_owned(),
        json!({ "enabled": false, "message_en": "", "message_ru": "" }),
    );
    settings.insert(
        platform_setting_keys::FEATURE_FLAGS.to_owned(),
        json!({
            "daily_enabled": true,
            "pvp_enabled": false,
            "guest_play_enabled": true,
            "social_enabled": true
        }),
    );
    settings.insert(
        platform_setting_keys::ADS_CONFIG.to_owned(),
        json!({
            "provider": "yandex",
            "rewarded_enabled": true,
            "client_id": "pub-12345",
            "placement_ids": { "rewarded": "R-A-123" },
            "api_secret": "must-never-leak",
            "webhook_secret": "also-secret"
        }),
    );
    settings.insert(
        platform_setting_keys::CURRENT_GLOBAL_SEASON.to_owned(),
        json!({ "id": 4, "name": "Season 4" }),
    );
    settings.insert(
        "banner".to_owned(),
        json!({ "enabled": true, "title_en": "Weekend x2 XP", "title_ru": "Выходные x2 XP" }),
    );

    let (app, _tmp) = build_test_app(Vec::new(), settings)?;
    let response = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/v1/bootstrap")
                .body(Body::empty())?,
        )
        .await?;

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response
            .headers()
            .get(CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("public, s-maxage=15, stale-while-revalidate=30")
    );

    let bytes = response.into_body().collect().await?.to_bytes();
    let raw_text = std::str::from_utf8(&bytes)?;
    assert!(!raw_text.contains("must-never-leak"));
    assert!(!raw_text.contains("also-secret"));

    let payload: BootstrapResponse = serde_json::from_slice(&bytes)?;
    assert!(!payload.maintenance_mode.enabled);
    assert!(payload.feature_flags.daily_enabled);
    assert!(!payload.feature_flags.pvp_enabled);
    assert_eq!(payload.current_season_id, 4);
    assert_eq!(payload.ws_protocol_version, WS_PROTOCOL_VERSION);
    assert_eq!(payload.ads_config.provider, "yandex");
    assert!(payload.ads_config.rewarded_enabled);
    assert_eq!(payload.ads_config.client_id.as_deref(), Some("pub-12345"));
    assert_eq!(payload.oidc.issuer, "https://id.nvclab.com");
    assert_eq!(payload.oidc.client_id, "gamehub-dev");
    assert!(payload.banner.is_some());
    Ok(())
}

#[tokio::test]
async fn get_bootstrap_exposes_runtime_oidc_config_without_leaking_server_secrets()
-> Result<(), Box<dyn Error>> {
    let tmp = TempDir::new()?;
    let mut config = AppConfig::for_test(tmp.path().to_path_buf());
    config.idwick_issuer = "https://id.prod.example".to_owned();
    config.idwick_client_id = Some("gamehub-prod-client".to_owned());
    config.idwick_internal_api_key = Some(SecretString::from("super-secret-internal-key-999"));
    config.seat_token_secret = SecretString::from("super-secret-seat-token-signing-key-999999");

    let pg = PgPoolOptions::new().connect_lazy(&config.database_url)?;
    let valkey = ValkeyClient::new(
        ValkeyConfig::from_url(&config.fred_valkey_url())?,
        None,
        None,
        None,
    );
    let idwick = config.build_idwick_client()?;
    let repo: Arc<dyn CatalogRepository> =
        Arc::new(InMemoryCatalogRepo::new(Vec::new(), HashMap::new()));
    let state = AppState::new(config, pg, valkey, idwick).with_catalog_repo(repo);
    let app = build_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/v1/bootstrap")
                .body(Body::empty())?,
        )
        .await?;

    assert_eq!(response.status(), StatusCode::OK);
    let bytes = response.into_body().collect().await?.to_bytes();
    let raw_text = std::str::from_utf8(&bytes)?;
    assert!(!raw_text.contains("super-secret-internal-key-999"));
    assert!(!raw_text.contains("super-secret-seat-token-signing-key-999999"));
    assert!(!raw_text.contains("internal_api_key"));
    assert!(!raw_text.contains("seat_token_secret"));

    let payload: BootstrapResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(payload.oidc.issuer, "https://id.prod.example");
    assert_eq!(payload.oidc.client_id, "gamehub-prod-client");
    Ok(())
}

#[tokio::test]
async fn get_games_excludes_disabled_games_orders_correctly_and_filters_disabled_modes()
-> Result<(), Box<dyn Error>> {
    let games = vec![
        sample_game_record("hidden-game", false, true, 1, json!({})),
        sample_game_record("snake", true, false, 10, json!({})),
        sample_game_record(
            "tetris",
            true,
            true,
            20,
            json!({ "disabledModes": ["sprint"] }),
        ),
    ];

    let (app, _tmp) = build_test_app(games, HashMap::new())?;
    let response = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/v1/games")
                .body(Body::empty())?,
        )
        .await?;

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response
            .headers()
            .get(CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("public, s-maxage=30")
    );

    let bytes = response.into_body().collect().await?.to_bytes();
    let payload: GamesListResponse = serde_json::from_slice(&bytes)?;

    assert_eq!(payload.games.len(), 2);
    assert_eq!(payload.games[0].slug, "tetris");
    assert!(payload.games[0].is_featured);
    assert_eq!(payload.games[0].modes.len(), 1);
    assert_eq!(payload.games[0].modes[0].id, "marathon");
    assert_eq!(payload.games[0].modes[0].sort_order, ModeSortOrder::Desc);

    assert_eq!(payload.games[1].slug, "snake");
    assert_eq!(payload.games[1].modes.len(), 2);
    Ok(())
}

#[tokio::test]
async fn get_game_by_slug_returns_200_with_filtered_modes_and_404_when_missing_or_disabled()
-> Result<(), Box<dyn Error>> {
    let games = vec![
        sample_game_record(
            "tetris",
            true,
            true,
            20,
            json!({ "disabledModes": ["sprint"] }),
        ),
        sample_game_record("archived-game", false, false, 50, json!({})),
    ];

    let (app, _tmp) = build_test_app(games, HashMap::new())?;

    let ok_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/v1/games/tetris")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(ok_resp.status(), StatusCode::OK);
    assert_eq!(
        ok_resp
            .headers()
            .get(CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("public, s-maxage=30")
    );
    let ok_bytes = ok_resp.into_body().collect().await?.to_bytes();
    let detail: GameCatalogDetail = serde_json::from_slice(&ok_bytes)?;
    assert_eq!(detail.slug, "tetris");
    assert_eq!(detail.modes.len(), 1);
    assert_eq!(detail.modes[0].id, "marathon");
    let config_modes = detail
        .config_json
        .get("modes")
        .and_then(Value::as_array)
        .ok_or("expected config_json.modes array")?;
    assert_eq!(config_modes.len(), 1);

    for missing_slug in ["does-not-exist", "archived-game"] {
        let not_found_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri(format!("/api/v1/games/{missing_slug}"))
                    .body(Body::empty())?,
            )
            .await?;
        assert_eq!(not_found_resp.status(), StatusCode::NOT_FOUND);
        assert!(not_found_resp.headers().get(CACHE_CONTROL).is_none());
        let err_bytes = not_found_resp.into_body().collect().await?.to_bytes();
        let envelope: ErrorEnvelope = serde_json::from_slice(&err_bytes)?;
        assert_eq!(envelope.error.code, "not_found");
    }

    Ok(())
}

#[tokio::test]
async fn manifest_loader_handles_missing_dir_and_rejects_slug_mismatch()
-> Result<(), Box<dyn Error>> {
    let tmp = TempDir::new()?;
    let missing = tmp.path().join("no-games-yet");
    let repo = InMemoryCatalogRepo::new(Vec::new(), HashMap::new());
    let summary = sync_manifests_from_dir(&missing, &repo).await?;
    assert_eq!(summary, SyncSummary::default());

    let bad_games = tmp.path().join("bad-games");
    let bad_dir = bad_games.join("actual-dir");
    fs::create_dir_all(&bad_dir)?;
    fs::write(
        bad_dir.join("game.json"),
        r#"{
            "slug": "different-slug",
            "version": "1.0.0",
            "engineVersion": 1,
            "category": "arcade",
            "accent": "emerald",
            "modes": [{ "id": "classic", "sortOrder": "desc" }]
        }"#,
    )?;
    assert!(load_manifests_from_dir(&bad_games).is_err());
    Ok(())
}

fn write_test_manifest(
    dir: &std::path::Path,
    slug: &str,
    version: &str,
    engine_version: i16,
    category: &str,
    accent: &str,
    sort_order: i32,
) -> Result<(), Box<dyn Error>> {
    let payload = json!({
        "slug": slug,
        "version": version,
        "engineVersion": engine_version,
        "category": category,
        "icon": "Grid2x2",
        "accent": accent,
        "displayMode": "standard",
        "defaultEnabled": true,
        "sortOrder": sort_order,
        "supportedDevices": ["desktop", "mobile"],
        "tags": ["test"],
        "modes": [
            { "id": "marathon", "sortOrder": "desc", "scoreUnit": "points" },
            { "id": "sprint", "sortOrder": "asc", "scoreUnit": "time_ms" }
        ]
    });
    fs::write(
        dir.join("game.json"),
        serde_json::to_string_pretty(&payload)?,
    )?;
    Ok(())
}

#[tokio::test]
async fn catalog_pg18_sync_and_queries_preserve_admin_overrides() -> Result<(), Box<dyn Error>> {
    let Ok(database_url) = std::env::var("TEST_DATABASE_URL") else {
        return Ok(());
    };
    let trimmed = database_url.trim();
    if trimmed.is_empty() {
        return Ok(());
    }

    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(trimmed)
        .await?;
    run_migrations(&pool).await?;

    let suffix = uuid::Uuid::now_v7().simple().to_string();
    let short = &suffix[..8];
    let slug_a = format!("catalog-tetris-{short}");
    let slug_b = format!("catalog-snake-{short}");

    let tmp = TempDir::new()?;
    let dir_a = tmp.path().join(&slug_a);
    let dir_b = tmp.path().join(&slug_b);
    fs::create_dir_all(&dir_a)?;
    fs::create_dir_all(&dir_b)?;

    write_test_manifest(&dir_a, &slug_a, "1.0.0", 1, "puzzle", "violet", 20)?;
    write_test_manifest(&dir_b, &slug_b, "1.0.0", 1, "arcade", "emerald", 10)?;

    let repo = PgCatalogRepository::new(pool.clone());
    let first_sync = sync_manifests_from_dir(tmp.path(), &repo).await?;
    assert_eq!(first_sync.total, 2);
    assert_eq!(first_sync.inserted, 2);
    assert_eq!(first_sync.updated, 0);

    let admin_overrides = json!({ "disabledModes": ["sprint"], "note": "kept-across-sync" });
    sqlx::query(
        "UPDATE games
         SET is_enabled = FALSE,
             is_featured = TRUE,
             sort_order = 5,
             current_season_id = 3,
             admin_overrides_json = $2
         WHERE slug = $1",
    )
    .bind(&slug_a)
    .bind(&admin_overrides)
    .execute(&pool)
    .await?;

    // Update manifest on disk with new version, engineVersion, category, accent, and sortOrder.
    write_test_manifest(&dir_a, &slug_a, "2.1.0", 2, "arcade", "cyan", 999)?;

    let second_sync = sync_manifests_from_dir(tmp.path(), &repo).await?;
    assert_eq!(second_sync.total, 2);
    assert_eq!(second_sync.inserted, 0);
    assert_eq!(second_sync.updated, 2);

    let updated_row: GameRecord = sqlx::query_as(
        "SELECT slug, version, engine_version, current_season_id, category, accent,
                config_json, admin_overrides_json, is_enabled, is_featured, sort_order, updated_at
         FROM games
         WHERE slug = $1",
    )
    .bind(&slug_a)
    .fetch_one(&pool)
    .await?;

    // Manifest-managed fields MUST be updated.
    assert_eq!(updated_row.version, "2.1.0");
    assert_eq!(updated_row.engine_version, 2);
    assert_eq!(updated_row.category, "arcade");
    assert_eq!(updated_row.accent, "cyan");
    assert_eq!(
        updated_row
            .config_json
            .get("version")
            .and_then(Value::as_str),
        Some("2.1.0")
    );

    // Admin-managed fields MUST be strictly preserved.
    assert!(!updated_row.is_enabled);
    assert!(updated_row.is_featured);
    assert_eq!(updated_row.sort_order, 5);
    assert_eq!(updated_row.current_season_id, 3);
    assert_eq!(updated_row.admin_overrides_json, admin_overrides);

    // Disabled game is hidden from public catalog queries.
    assert!(repo.get_enabled_game(&slug_a).await?.is_none());

    // Re-enable game A and verify ordering (featured first) and platform settings lookup.
    sqlx::query("UPDATE games SET is_enabled = TRUE WHERE slug = $1")
        .bind(&slug_a)
        .execute(&pool)
        .await?;

    let listed = repo.list_enabled_games().await?;
    let pos_a = listed.iter().position(|g| g.slug == slug_a);
    let pos_b = listed.iter().position(|g| g.slug == slug_b);
    assert!(pos_a.is_some() && pos_b.is_some() && pos_a < pos_b);

    let settings = repo.get_platform_settings().await?;
    assert!(settings.contains_key(platform_setting_keys::MAINTENANCE_MODE));
    assert!(settings.contains_key(platform_setting_keys::FEATURE_FLAGS));
    assert!(settings.contains_key(platform_setting_keys::ADS_CONFIG));
    assert!(settings.contains_key(platform_setting_keys::CURRENT_GLOBAL_SEASON));

    // Clean up test rows.
    sqlx::query("DELETE FROM games WHERE slug = ANY($1)")
        .bind(vec![slug_a, slug_b])
        .execute(&pool)
        .await?;

    Ok(())
}
