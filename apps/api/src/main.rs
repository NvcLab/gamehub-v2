use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use clap::Parser;
use fred::clients::Client as ValkeyClient;
use fred::interfaces::ClientLike;
use fred::types::config::Config as ValkeyConfig;
use sqlx::postgres::PgPoolOptions;

use gamehub_api::app::{build_openapi, build_router};
use gamehub_api::cli::{Cli, run_healthcheck};
use gamehub_api::core::config::AppConfig;
use gamehub_api::core::db::run_migrations;
use gamehub_api::core::models::platform_setting_keys;
use gamehub_api::core::state::AppState;
use gamehub_api::core::telemetry::init_telemetry;
use gamehub_api::modules::achievements::{
    AchievementsEventSubscriber, PgAchievementsRepository, sync_achievements_from_dir,
};
use gamehub_api::modules::catalog::{PgCatalogRepository, sync_manifests_from_dir};
use gamehub_api::modules::leaderboards::warmup_leaderboards;
use gamehub_api::modules::progression::{GlobalSeasonConfig, warmup_seasonal_leaderboard};

const PG_MAX_CONNECTIONS: u32 = 20;
const PG_ACQUIRE_TIMEOUT: Duration = Duration::from_secs(5);

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();

    if cli.export_openapi {
        let openapi = build_openapi();
        let json = serde_json::to_string_pretty(&openapi)
            .context("failed to serialize OpenAPI 3.1 specification")?;
        println!("{json}");
        return Ok(());
    }

    if cli.healthcheck {
        let port = AppConfig::port_from_env().context("invalid PORT for healthcheck")?;
        run_healthcheck(port)
            .await
            .context("healthcheck probe failed")?;
        return Ok(());
    }

    let config = AppConfig::from_env().context("failed to load application configuration")?;
    let _telemetry = init_telemetry(&config);

    tracing::info!(
        env = config.app_env.as_str(),
        host = %config.host,
        port = config.port,
        "starting gamehub-api"
    );

    let pg = PgPoolOptions::new()
        .max_connections(PG_MAX_CONNECTIONS)
        .acquire_timeout(PG_ACQUIRE_TIMEOUT)
        .connect(&config.database_url)
        .await
        .context("failed to connect to PostgreSQL")?;

    if config.run_migrations {
        tracing::info!("running embedded SQLx migrations");
        run_migrations(&pg)
            .await
            .context("failed to execute database migrations")?;
    }

    let catalog_repo = PgCatalogRepository::new(pg.clone());
    let sync_summary = sync_manifests_from_dir(&config.games_dir, &catalog_repo)
        .await
        .context("failed to synchronize game manifests from GAMES_DIR")?;
    tracing::info!(
        games_dir = %config.games_dir.display(),
        total = sync_summary.total,
        inserted = sync_summary.inserted,
        updated = sync_summary.updated,
        "game catalog manifest sync complete"
    );

    let achievements_repo = PgAchievementsRepository::new(pg.clone());
    let ach_sync = sync_achievements_from_dir(&config.games_dir, &achievements_repo)
        .await
        .context("failed to synchronize achievement definitions from GAMES_DIR")?;
    tracing::info!(
        total = ach_sync.total,
        platform = ach_sync.platform_count,
        games = ach_sync.game_count,
        "achievements definition sync complete"
    );

    let valkey_url = config.fred_valkey_url();
    let valkey_cfg =
        ValkeyConfig::from_url(&valkey_url).context("failed to parse Valkey connection URL")?;
    let valkey = ValkeyClient::new(valkey_cfg, None, None, None);
    let _valkey_task = valkey.init().await.context("failed to connect to Valkey")?;

    let idwick = config
        .build_idwick_client()
        .context("failed to initialize idwick OIDC client")?;

    let bind_addr = config
        .bind_addr()
        .context("failed to resolve bind socket address")?;
    let state = AppState::new(config, pg, valkey.clone(), idwick);
    state
        .event_bus
        .subscribe(Arc::new(AchievementsEventSubscriber::from_state(&state)));
    warmup_startup_leaderboards(&state).await;

    let router = build_router(state);

    let listener = tokio::net::TcpListener::bind(bind_addr)
        .await
        .with_context(|| format!("failed to bind TCP listener on {bind_addr}"))?;

    tracing::info!(addr = %bind_addr, "gamehub-api listening");

    axum::serve(listener, router)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .context("HTTP server exited with error")?;

    if let Err(err) = valkey.quit().await {
        tracing::warn!(error = %err, "failed to close Valkey connection cleanly");
    }

    tracing::info!("gamehub-api shut down cleanly");
    Ok(())
}

async fn warmup_startup_leaderboards(state: &AppState) {
    match warmup_leaderboards(
        state.leaderboards.repo.as_ref(),
        state.leaderboards.store.as_ref(),
        state.catalog_repo.as_ref(),
    )
    .await
    {
        Ok(summary) => {
            tracing::info!(
                keys_warmed = summary.keys_warmed,
                all_time_entries = summary.all_time_entries,
                weekly_entries = summary.weekly_entries,
                daily_entries = summary.daily_entries,
                "leaderboard cold-start warmup complete"
            );
        }
        Err(err) => {
            tracing::warn!(
                error = %err,
                "leaderboard cold-start warmup failed; continuing startup"
            );
        }
    }

    match state.catalog_repo.get_platform_settings().await {
        Ok(settings) => {
            let season_cfg = GlobalSeasonConfig::from_setting(
                settings.get(platform_setting_keys::CURRENT_GLOBAL_SEASON),
            );
            match warmup_seasonal_leaderboard(state, season_cfg.id).await {
                Ok(entries) => {
                    tracing::info!(
                        season_id = season_cfg.id,
                        entries,
                        "seasonal XP leaderboard cold-start warmup complete"
                    );
                }
                Err(err) => {
                    tracing::warn!(
                        error = %err,
                        season_id = season_cfg.id,
                        "seasonal XP leaderboard warmup failed; continuing startup"
                    );
                }
            }
        }
        Err(err) => {
            tracing::warn!(
                error = %err,
                "failed to load platform_settings for seasonal warmup; continuing startup"
            );
        }
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        if let Err(err) = tokio::signal::ctrl_c().await {
            tracing::error!(error = %err, "failed to install Ctrl+C handler");
        }
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                let _ = signal.recv().await;
            }
            Err(err) => {
                tracing::error!(error = %err, "failed to install SIGTERM handler");
            }
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }

    tracing::info!("shutdown signal received, draining connections");
}
