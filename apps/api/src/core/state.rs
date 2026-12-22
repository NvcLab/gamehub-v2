use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::FromRef;
use fred::clients::Client as ValkeyClient;
use fred::interfaces::ClientLike;
use idwick_sdk::IdwickClient;
use sqlx::PgPool;
use uuid::Uuid;

use crate::core::auth::AuthServices;
use crate::core::config::AppConfig;
use crate::core::error::AppError;
use crate::core::events::DomainEventBus;
use crate::core::kms::{KmsCipher, build_kms_cipher};
use crate::modules::achievements::AchievementsServices;
use crate::modules::anticheat::AnticheatEngine;
use crate::modules::catalog::{CatalogRepository, PgCatalogRepository};
use crate::modules::daily::DailyServices;
use crate::modules::leaderboards::LeaderboardServices;
use crate::modules::progression::ProgressionServices;
use crate::modules::pvp::PvpServices;
use crate::modules::runs::RunsServices;
use crate::modules::saves::{PgSavesRepository, SavesRepository};

/// Per-dependency timeout used by [`LiveHealthProbe`].
pub const HEALTH_PROBE_TIMEOUT: Duration = Duration::from_secs(2);

/// Boxed future alias for dyn-compatible async health checks.
pub type HealthCheckFuture<'a> = Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>>;

/// Abstraction for checking backing infrastructure readiness (`PostgreSQL` and `Valkey`).
pub trait HealthProbe: Send + Sync {
    /// Checks `PostgreSQL` liveness (`SELECT 1`).
    fn check_postgres(&self) -> HealthCheckFuture<'_>;

    /// Checks `Valkey` liveness (`PING`).
    fn check_valkey(&self) -> HealthCheckFuture<'_>;
}

/// Production [`HealthProbe`] backed by live `sqlx::PgPool` and `fred` `Valkey` client.
#[derive(Clone)]
pub struct LiveHealthProbe {
    pg: PgPool,
    valkey: ValkeyClient,
}

impl LiveHealthProbe {
    pub const fn new(pg: PgPool, valkey: ValkeyClient) -> Self {
        Self { pg, valkey }
    }
}

impl HealthProbe for LiveHealthProbe {
    fn check_postgres(&self) -> HealthCheckFuture<'_> {
        Box::pin(async move {
            let query = sqlx::query_scalar::<_, i32>("SELECT 1").fetch_one(&self.pg);
            match tokio::time::timeout(HEALTH_PROBE_TIMEOUT, query).await {
                Ok(Ok(1)) => Ok(()),
                Ok(Ok(other)) => Err(format!("unexpected postgres probe result: {other}")),
                Ok(Err(err)) => Err(format!("postgres query failed: {err}")),
                Err(_) => Err("postgres probe timed out".to_owned()),
            }
        })
    }

    fn check_valkey(&self) -> HealthCheckFuture<'_> {
        Box::pin(async move {
            let ping = self.valkey.ping::<String>(None);
            match tokio::time::timeout(HEALTH_PROBE_TIMEOUT, ping).await {
                Ok(Ok(_)) => Ok(()),
                Ok(Err(err)) => Err(format!("valkey ping failed: {err}")),
                Err(_) => Err("valkey probe timed out".to_owned()),
            }
        })
    }
}

/// Shared application state injected into `Axum` handlers.
#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub pg: PgPool,
    pub valkey: ValkeyClient,
    pub idwick: IdwickClient,
    pub health_probe: Arc<dyn HealthProbe>,
    pub auth: AuthServices,
    pub catalog_repo: Arc<dyn CatalogRepository>,
    pub daily: DailyServices,
    pub progression: ProgressionServices,
    pub achievements: AchievementsServices,
    pub runs: RunsServices,
    pub leaderboards: LeaderboardServices,
    pub saves_repo: Arc<dyn SavesRepository>,
    pub pvp: PvpServices,
    pub kms: Arc<dyn KmsCipher>,
    pub event_bus: Arc<DomainEventBus>,
    achievements_overridden: bool,
}

impl AppState {
    /// Builds production [`AppState`] wired to [`LiveHealthProbe`], [`AuthServices`],
    /// [`PgCatalogRepository`], [`RunsServices`], [`LeaderboardServices`], [`PgSavesRepository`],
    /// [`KmsCipher`], and [`DomainEventBus`].
    pub fn new(config: AppConfig, pg: PgPool, valkey: ValkeyClient, idwick: IdwickClient) -> Self {
        let health_probe: Arc<dyn HealthProbe> =
            Arc::new(LiveHealthProbe::new(pg.clone(), valkey.clone()));
        let auth = AuthServices::live(pg.clone(), valkey.clone(), idwick.clone());
        let catalog_repo: Arc<dyn CatalogRepository> =
            Arc::new(PgCatalogRepository::new(pg.clone()));
        let daily = DailyServices::live(pg.clone());
        let progression = ProgressionServices::live(pg.clone(), valkey.clone());
        let achievements = AchievementsServices::live(pg.clone(), valkey.clone());
        let runs = RunsServices::live(pg.clone(), valkey.clone());
        let leaderboards = LeaderboardServices::live(pg.clone(), valkey.clone());
        let saves_repo: Arc<dyn SavesRepository> = Arc::new(PgSavesRepository::new(pg.clone()));
        let pvp = PvpServices::live(pg.clone());
        let kms = build_kms_cipher(&config);
        let event_bus = Arc::new(DomainEventBus::new());
        Self {
            config: Arc::new(config),
            pg,
            valkey,
            idwick,
            health_probe,
            auth,
            catalog_repo,
            daily,
            progression,
            achievements,
            runs,
            leaderboards,
            saves_repo,
            pvp,
            kms,
            event_bus,
            achievements_overridden: false,
        }
    }

    /// Builds [`AppState`] with a custom [`HealthProbe`] implementation (e.g. for deterministic tests).
    pub fn with_health_probe(
        config: AppConfig,
        pg: PgPool,
        valkey: ValkeyClient,
        idwick: IdwickClient,
        health_probe: Arc<dyn HealthProbe>,
    ) -> Self {
        let auth = AuthServices::live(pg.clone(), valkey.clone(), idwick.clone());
        let catalog_repo: Arc<dyn CatalogRepository> =
            Arc::new(PgCatalogRepository::new(pg.clone()));
        let daily = DailyServices::live(pg.clone());
        let progression = ProgressionServices::live(pg.clone(), valkey.clone());
        let achievements = AchievementsServices::live(pg.clone(), valkey.clone());
        let runs = RunsServices::live(pg.clone(), valkey.clone());
        let leaderboards = LeaderboardServices::live(pg.clone(), valkey.clone());
        let saves_repo: Arc<dyn SavesRepository> = Arc::new(PgSavesRepository::new(pg.clone()));
        let pvp = PvpServices::live(pg.clone());
        let kms = build_kms_cipher(&config);
        let event_bus = Arc::new(DomainEventBus::new());
        Self {
            config: Arc::new(config),
            pg,
            valkey,
            idwick,
            health_probe,
            auth,
            catalog_repo,
            daily,
            progression,
            achievements,
            runs,
            leaderboards,
            saves_repo,
            pvp,
            kms,
            event_bus,
            achievements_overridden: false,
        }
    }

    /// Replaces the [`AuthServices`] bundle (useful for deterministic router unit tests).
    #[must_use]
    pub fn with_auth_services(mut self, auth: AuthServices) -> Self {
        self.auth = auth;
        self
    }

    /// Replaces the [`CatalogRepository`] implementation (useful for deterministic router unit tests).
    #[must_use]
    pub fn with_catalog_repo(mut self, catalog_repo: Arc<dyn CatalogRepository>) -> Self {
        self.catalog_repo = catalog_repo;
        self
    }

    /// Replaces the [`DailyServices`] bundle (useful for deterministic router unit tests).
    #[must_use]
    pub fn with_daily_services(mut self, daily: DailyServices) -> Self {
        self.daily = daily;
        self
    }

    /// Replaces the [`ProgressionServices`] bundle (useful for deterministic router unit tests).
    ///
    /// When [`Self::with_achievements_services`] has not been called, also switches `achievements`
    /// to an empty in-memory store so unit tests with a lazy `PgPool` do not attempt live DB reads
    /// during `POST /api/v1/runs/submit`.
    #[must_use]
    pub fn with_progression_services(mut self, progression: ProgressionServices) -> Self {
        self.progression = progression;
        if !self.achievements_overridden {
            self.achievements = AchievementsServices::in_memory();
        }
        self
    }

    /// Replaces the [`AchievementsServices`] bundle (useful for deterministic router unit tests).
    #[must_use]
    pub fn with_achievements_services(mut self, achievements: AchievementsServices) -> Self {
        self.achievements = achievements;
        self.achievements_overridden = true;
        self
    }

    /// Replaces the [`RunsServices`] bundle (useful for deterministic router unit tests).
    #[must_use]
    pub fn with_runs_services(mut self, runs: RunsServices) -> Self {
        self.runs = runs;
        self
    }

    /// Replaces the [`LeaderboardServices`] bundle (useful for deterministic router unit tests).
    #[must_use]
    pub fn with_leaderboard_services(mut self, leaderboards: LeaderboardServices) -> Self {
        self.leaderboards = leaderboards;
        self
    }

    /// Replaces the [`SavesRepository`] implementation (useful for deterministic router unit tests).
    #[must_use]
    pub fn with_saves_repo(mut self, saves_repo: Arc<dyn SavesRepository>) -> Self {
        self.saves_repo = saves_repo;
        self
    }

    /// Replaces the [`AnticheatEngine`] inside [`RunsServices`].
    #[must_use]
    pub fn with_anticheat(mut self, anticheat: AnticheatEngine) -> Self {
        self.runs.anticheat = anticheat;
        self
    }

    /// Replaces the [`KmsCipher`] implementation (useful for deterministic tests).
    #[must_use]
    pub fn with_kms(mut self, kms: Arc<dyn KmsCipher>) -> Self {
        self.kms = kms;
        self
    }

    /// Replaces the [`DomainEventBus`] instance (useful for registering subscribers or tests).
    #[must_use]
    pub fn with_event_bus(mut self, event_bus: Arc<DomainEventBus>) -> Self {
        self.event_bus = event_bus;
        self
    }

    /// Atomically consumes a one-time WebSocket ticket via `GETDEL` semantics.
    pub async fn consume_ws_ticket(&self, ticket: &str) -> Result<Option<Uuid>, AppError> {
        self.auth.ws_ticket_store.consume_ticket(ticket).await
    }
}

impl FromRef<AppState> for IdwickClient {
    fn from_ref(state: &AppState) -> Self {
        state.idwick.clone()
    }
}
