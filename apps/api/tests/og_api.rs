use std::path::PathBuf;
use std::sync::Arc;

use axum::body::Body;
use chrono::Utc;
use fred::clients::Client as ValkeyClient;
use fred::types::config::Config as ValkeyConfig;
use http::header::{CACHE_CONTROL, CONTENT_TYPE, USER_AGENT, VARY};
use http::{Request, StatusCode};
use http_body_util::BodyExt;
use sqlx::postgres::PgPoolOptions;
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

use gamehub_api::app::{build_openapi, build_router_with_og};
use gamehub_api::core::config::AppConfig;
use gamehub_api::core::error::ErrorEnvelope;
use gamehub_api::core::state::{AppState, HealthCheckFuture, HealthProbe};
use gamehub_api::modules::og::crawler::{CRAWLER_USER_AGENTS, is_crawler_user_agent};
use gamehub_api::modules::og::{
    GameOgData, InMemoryOgCache, InMemoryOgRepository, OG_HEIGHT, OG_WIDTH, OgRenderer, OgServices,
    ProfileOgData, RunOgData,
};

const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1A, b'\n'];
const BASE_INDEX_HTML: &str = r#"<!doctype html>
<html lang="en" class="dark">
  <head>
    <meta charset="UTF-8" />
    <title>GameHub v2</title>
  </head>
  <body>
    <div id="root">GameHub SPA</div>
  </body>
</html>"#;

struct AlwaysOkProbe;

impl HealthProbe for AlwaysOkProbe {
    fn check_postgres(&self) -> HealthCheckFuture<'_> {
        Box::pin(async { Ok(()) })
    }

    fn check_valkey(&self) -> HealthCheckFuture<'_> {
        Box::pin(async { Ok(()) })
    }
}

fn build_test_app(
    static_dir: PathBuf,
    repo: Arc<InMemoryOgRepository>,
    cache: Arc<InMemoryOgCache>,
) -> Result<axum::Router, Box<dyn std::error::Error>> {
    let config = AppConfig::for_test(static_dir);
    let idwick = config.build_idwick_client()?;
    let pg = PgPoolOptions::new().connect_lazy(&config.database_url)?;
    let valkey = ValkeyClient::new(ValkeyConfig::default(), None, None, None);
    let probe: Arc<dyn HealthProbe> = Arc::new(AlwaysOkProbe);
    let state = AppState::with_health_probe(config, pg, valkey, idwick, probe);
    let og = OgServices::new(OgRenderer::global(), cache, repo);
    Ok(build_router_with_og(state, og))
}

fn assert_valid_og_png(bytes: &[u8]) {
    assert!(
        bytes.len() >= 24,
        "PNG buffer too short: {} bytes",
        bytes.len()
    );
    assert_eq!(&bytes[0..8], &PNG_MAGIC, "invalid PNG magic signature");
    assert_eq!(&bytes[12..16], b"IHDR", "missing PNG IHDR chunk");

    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    assert_eq!(width, OG_WIDTH, "unexpected PNG width");
    assert_eq!(height, OG_HEIGHT, "unexpected PNG height");
}

#[test]
fn openapi_includes_og_png_endpoints() -> Result<(), Box<dyn std::error::Error>> {
    let spec = build_openapi();
    let json = serde_json::to_value(&spec)?;

    for pointer in [
        "/paths/~1api~1v1~1og~1run~1{run_id}/get",
        "/paths/~1api~1v1~1og~1game~1{slug}/get",
        "/paths/~1api~1v1~1og~1profile~1{username}/get",
    ] {
        assert!(
            json.pointer(pointer).is_some(),
            "missing OpenAPI path at {pointer}"
        );
    }
    Ok(())
}

#[tokio::test]
async fn run_og_card_renders_cyrillic_1200x630_png_and_hits_cache()
-> Result<(), Box<dyn std::error::Error>> {
    let tmp = TempDir::new()?;
    let repo = Arc::new(InMemoryOgRepository::new());
    let cache = Arc::new(InMemoryOgCache::new());

    let run_id = Uuid::now_v7();
    repo.insert_run(RunOgData {
        run_id,
        game_slug: "snake".to_owned(),
        game_title: "Змейка / Snake".to_owned(),
        accent: "emerald".to_owned(),
        mode_id: "classic".to_owned(),
        mode_title: "Классика".to_owned(),
        score: 14_850,
        score_unit: "points".to_owned(),
        player_name: "Иван Грозный".to_owned(),
        player_username: "ivan_grozny".to_owned(),
        is_daily: true,
        created_at: Utc::now(),
    });

    let router = build_test_app(tmp.path().to_path_buf(), repo, Arc::clone(&cache))?;
    let uri = format!("/api/v1/og/run/{run_id}.png");

    // 1. First request renders PNG and populates cache
    let first = router
        .clone()
        .oneshot(Request::builder().uri(&uri).body(Body::empty())?)
        .await?;
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(
        first
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok()),
        Some("image/png")
    );
    assert_eq!(
        first
            .headers()
            .get(CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("public, max-age=86400, immutable")
    );
    let first_bytes = first.into_body().collect().await?.to_bytes();
    assert_valid_og_png(&first_bytes);
    assert_eq!(cache.misses(), 1);
    assert_eq!(cache.hits(), 0);

    // 2. Second request serves exact cached PNG bytes without re-rendering
    let second = router
        .oneshot(Request::builder().uri(&uri).body(Body::empty())?)
        .await?;
    assert_eq!(second.status(), StatusCode::OK);
    let second_bytes = second.into_body().collect().await?.to_bytes();
    assert_eq!(first_bytes, second_bytes);
    assert_eq!(cache.misses(), 1);
    assert_eq!(cache.hits(), 1);
    Ok(())
}

#[tokio::test]
async fn game_and_profile_og_cards_render_and_return_404_when_missing()
-> Result<(), Box<dyn std::error::Error>> {
    let tmp = TempDir::new()?;
    let repo = Arc::new(InMemoryOgRepository::new());
    let cache = Arc::new(InMemoryOgCache::new());

    repo.insert_game(GameOgData {
        slug: "2048".to_owned(),
        title: "2048".to_owned(),
        description: "Складывайте плитки и соберите 2048 в аркадном режиме.".to_owned(),
        category: "puzzle".to_owned(),
        accent: "amber".to_owned(),
        mode_titles: vec!["Классика 4x4".to_owned(), "Поле 5x5".to_owned()],
        supports_daily: true,
        supports_multiplayer: false,
    });
    repo.insert_profile(ProfileOgData {
        username: "katerina_dev".to_owned(),
        display_name: "Екатерина ⚡".to_owned(),
        level: 27,
        xp: 128_450,
        daily_streak: 19,
    });

    let router = build_test_app(tmp.path().to_path_buf(), repo, cache)?;

    // Game card 200 OK
    let game_res = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/og/game/2048.png")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(game_res.status(), StatusCode::OK);
    let game_png = game_res.into_body().collect().await?.to_bytes();
    assert_valid_og_png(&game_png);

    // Profile card 200 OK
    let profile_res = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/og/profile/katerina_dev.png")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(profile_res.status(), StatusCode::OK);
    let profile_png = profile_res.into_body().collect().await?.to_bytes();
    assert_valid_og_png(&profile_png);

    // Missing run / game / profile return 404 ErrorEnvelope
    for missing_uri in [
        format!("/api/v1/og/run/{}.png", Uuid::now_v7()),
        "/api/v1/og/game/nonexistent-game.png".to_owned(),
        "/api/v1/og/profile/ghost_player.png".to_owned(),
    ] {
        let res = router
            .clone()
            .oneshot(Request::builder().uri(&missing_uri).body(Body::empty())?)
            .await?;
        assert_eq!(res.status(), StatusCode::NOT_FOUND, "for {missing_uri}");
        let body = res.into_body().collect().await?.to_bytes();
        let envelope: ErrorEnvelope = serde_json::from_slice(&body)?;
        assert_eq!(envelope.error.code, "not_found");
    }

    Ok(())
}

#[test]
fn svg_renderer_escapes_xml_xss_and_control_chars_cleanly() -> Result<(), Box<dyn std::error::Error>>
{
    let renderer = OgRenderer::global();
    let payload = RunOgData {
        run_id: Uuid::now_v7(),
        game_slug: "snake".to_owned(),
        game_title: "Snake <script>alert('xss')</script>".to_owned(),
        accent: "rose".to_owned(),
        mode_id: "classic".to_owned(),
        mode_title: "A & B \"quoted\"".to_owned(),
        score: 999,
        score_unit: "points".to_owned(),
        player_name: "<img src=x onerror=alert(1)>\u{0000}\u{0007}".to_owned(),
        player_username: "xss_user".to_owned(),
        is_daily: false,
        created_at: Utc::now(),
    };

    let svg = renderer.build_run_svg(&payload);
    assert!(!svg.contains("<script>"));
    assert!(!svg.contains("<img "));
    assert!(svg.contains("&lt;script&gt;"));
    assert!(svg.contains("&amp;"));

    let png = renderer.render_run_card(&payload)?;
    assert_valid_og_png(&png);
    Ok(())
}

#[tokio::test]
async fn crawler_meta_injection_targets_social_bots_and_preserves_normal_browsers()
-> Result<(), Box<dyn std::error::Error>> {
    let tmp = TempDir::new()?;
    std::fs::write(tmp.path().join("index.html"), BASE_INDEX_HTML)?;

    let repo = Arc::new(InMemoryOgRepository::new());
    let cache = Arc::new(InMemoryOgCache::new());

    repo.insert_game(GameOgData {
        slug: "snake".to_owned(),
        title: "Snake".to_owned(),
        description: "Classic arcade snake with deterministic WASM replay.".to_owned(),
        category: "arcade".to_owned(),
        accent: "emerald".to_owned(),
        mode_titles: vec!["Classic".to_owned()],
        supports_daily: true,
        supports_multiplayer: false,
    });
    repo.insert_profile(ProfileOgData {
        username: "xss_hero".to_owned(),
        display_name: "Игрок \"><script>alert(1)</script>".to_owned(),
        level: 12,
        xp: 4_500,
        daily_streak: 5,
    });

    let router = build_test_app(tmp.path().to_path_buf(), repo, cache)?;

    // Verify all documented crawler User-Agents are recognized
    for bot in CRAWLER_USER_AGENTS {
        assert!(
            is_crawler_user_agent(bot),
            "expected crawler UA to match: {bot}"
        );
    }
    assert!(!is_crawler_user_agent(
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
    ));

    // 1. Normal browser gets exact unchanged index.html
    let browser_res = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/games/snake")
                .header(
                    USER_AGENT,
                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
                )
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(browser_res.status(), StatusCode::OK);
    let browser_body = browser_res.into_body().collect().await?.to_bytes();
    let browser_html = std::str::from_utf8(&browser_body)?;
    assert_eq!(browser_html, BASE_INDEX_HTML);
    assert!(!browser_html.contains("og:image"));

    // 2. TelegramBot on /games/snake gets dynamic OG & Twitter tags
    let tg_game = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/games/snake")
                .header(USER_AGENT, "TelegramBot (like TwitterBot)")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(tg_game.status(), StatusCode::OK);
    assert_eq!(
        tg_game.headers().get(VARY).and_then(|v| v.to_str().ok()),
        Some("User-Agent")
    );
    assert_eq!(
        tg_game
            .headers()
            .get(CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("no-cache")
    );
    let tg_game_bytes = tg_game.into_body().collect().await?.to_bytes();
    let tg_game_html = std::str::from_utf8(&tg_game_bytes)?;
    assert!(tg_game_html.contains("<title>Snake — GameHub v2</title>"));
    assert!(tg_game_html.contains(r#"<meta property="og:title" content="Snake — GameHub v2" />"#));
    assert!(tg_game_html.contains(r#"<meta name="twitter:card" content="summary_large_image" />"#));
    assert!(tg_game_html.contains("/api/v1/og/game/snake.png"));
    Ok(())
}

#[tokio::test]
async fn crawler_meta_injection_escapes_profile_xss_and_handles_daily_and_join()
-> Result<(), Box<dyn std::error::Error>> {
    let tmp = TempDir::new()?;
    std::fs::write(tmp.path().join("index.html"), BASE_INDEX_HTML)?;

    let repo = Arc::new(InMemoryOgRepository::new());
    let cache = Arc::new(InMemoryOgCache::new());
    repo.insert_profile(ProfileOgData {
        username: "xss_hero".to_owned(),
        display_name: "Игрок \"><script>alert(1)</script>".to_owned(),
        level: 12,
        xp: 4_500,
        daily_streak: 5,
    });

    let router = build_test_app(tmp.path().to_path_buf(), repo, cache)?;

    // 1. Discordbot on /u/xss_hero gets escaped HTML meta tags without raw <script>
    let discord_profile = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/u/xss_hero")
                .header(USER_AGENT, "Mozilla/5.0 (compatible; Discordbot/2.0)")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(discord_profile.status(), StatusCode::OK);
    let profile_bytes = discord_profile.into_body().collect().await?.to_bytes();
    let profile_html = std::str::from_utf8(&profile_bytes)?;
    assert!(!profile_html.contains("<script>alert(1)</script>"));
    assert!(profile_html.contains("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert!(profile_html.contains("/api/v1/og/profile/xss_hero.png"));
    assert!(profile_html.contains("Level 12"));

    // 4. Twitterbot on /daily and Slackbot on /join/ABC123
    let daily_res = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/daily")
                .header(USER_AGENT, "Twitterbot/1.0")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(daily_res.status(), StatusCode::OK);
    let daily_bytes = daily_res.into_body().collect().await?.to_bytes();
    let daily_html = std::str::from_utf8(&daily_bytes)?;
    assert!(daily_html.contains("<title>Daily Challenge — GameHub v2</title>"));
    assert!(daily_html.contains(r#"<meta name="twitter:card" content="summary_large_image" />"#));

    let join_res = router
        .oneshot(
            Request::builder()
                .uri("/join/ABC123")
                .header(USER_AGENT, "Slackbot-LinkExpanding 1.0")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(join_res.status(), StatusCode::OK);
    let join_bytes = join_res.into_body().collect().await?.to_bytes();
    let join_html = std::str::from_utf8(&join_bytes)?;
    assert!(join_html.contains("<title>Join Room ABC123 — GameHub v2</title>"));
    assert!(join_html.contains("/join/ABC123"));

    Ok(())
}
