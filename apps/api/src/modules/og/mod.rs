pub mod crawler;
pub mod handlers;
pub mod renderer;

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use fred::clients::Client as ValkeyClient;
use fred::prelude::KeysInterface;
use fred::types::Expiration;
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

use crate::core::auth::UserRepository;
use crate::core::error::AppError;
use crate::core::models::{GameRecord, UserRecord};
use crate::core::models_runs::AnticheatStatus;
use crate::core::state::AppState;
use crate::modules::catalog::CatalogRepository;
use crate::modules::catalog::dto::GameCatalogDetail;
use crate::modules::runs::repo::{RunsRepository, is_owner_runs_public};

pub use renderer::{
    GameOgData, OG_HEIGHT, OG_WIDTH, OgRenderError, OgRenderer, ProfileOgData, RunOgData,
};

/// Default Valkey/memory cache TTL for rendered OG PNG cards (24 hours).
pub const OG_CACHE_TTL_SECS: i64 = 86_400;

/// Maximum number of entries retained in the local in-memory fallback cache.
const MAX_IN_MEMORY_OG_ENTRIES: usize = 512;

/// Boxed future alias for dyn-compatible async OG repository and cache operations.
pub type OgFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Cache abstraction for rendered PNG `OpenGraph` cards (`cache:og:{kind}:{id}`).
pub trait OgCache: Send + Sync {
    /// Returns cached PNG bytes for `key`, or `None` on cache miss.
    fn get<'a>(&'a self, key: &'a str) -> OgFuture<'a, Option<Vec<u8>>>;

    /// Stores rendered PNG bytes under `key` with `ttl_secs` expiration.
    fn set<'a>(&'a self, key: &'a str, png: &'a [u8], ttl_secs: i64) -> OgFuture<'a, ()>;
}

/// Read-only data loader for `OpenGraph` PNG cards and crawler HTML meta-tag injection.
pub trait OgRepository: Send + Sync {
    /// Loads a verified, publicly visible run for OG card rendering.
    fn get_run_card_data(&self, run_id: Uuid) -> OgFuture<'_, Option<RunOgData>>;

    /// Loads an enabled game catalog entry for OG card rendering and crawler meta injection.
    fn get_game_card_data<'a>(&'a self, slug: &'a str) -> OgFuture<'a, Option<GameOgData>>;

    /// Loads a public, non-banned, non-anonymized player profile for OG card rendering and crawler
    /// meta injection.
    fn get_profile_card_data<'a>(
        &'a self,
        username: &'a str,
    ) -> OgFuture<'a, Option<ProfileOgData>>;
}

/// Bundled `OpenGraph` services attached to the Axum router via [`axum::Extension`].
#[derive(Clone)]
pub struct OgServices {
    pub renderer: Arc<OgRenderer>,
    pub cache: Arc<dyn OgCache>,
    pub repo: Arc<dyn OgRepository>,
}

impl OgServices {
    /// Builds production [`OgServices`] wired to [`OgRenderer::global`], [`ValkeyOgCache`] (with
    /// automatic in-memory fallback), and [`PgOgRepository`].
    pub fn live(state: &AppState) -> Arc<Self> {
        Arc::new(Self {
            renderer: OgRenderer::global(),
            cache: Arc::new(ValkeyOgCache::new(state.valkey.clone())),
            repo: Arc::new(PgOgRepository::new(
                state.pg.clone(),
                Arc::clone(&state.catalog_repo),
                Arc::clone(&state.runs.repo),
                Arc::clone(&state.auth.user_repo),
            )),
        })
    }

    /// Builds [`OgServices`] with custom renderer, cache, and repository (ideal for tests).
    pub fn new(
        renderer: Arc<OgRenderer>,
        cache: Arc<dyn OgCache>,
        repo: Arc<dyn OgRepository>,
    ) -> Arc<Self> {
        Arc::new(Self {
            renderer,
            cache,
            repo,
        })
    }
}

struct CachedPngEntry {
    bytes: Vec<u8>,
    expires_at: Instant,
}

/// Deterministic in-memory [`OgCache`] with TTL and hit/miss counters.
pub struct InMemoryOgCache {
    entries: Mutex<HashMap<String, CachedPngEntry>>,
    hits: AtomicU64,
    misses: AtomicU64,
}

impl InMemoryOgCache {
    /// Creates an empty [`InMemoryOgCache`].
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            hits: AtomicU64::new(0),
            misses: AtomicU64::new(0),
        }
    }

    /// Returns total cache hits recorded.
    pub fn hits(&self) -> u64 {
        self.hits.load(Ordering::Relaxed)
    }

    /// Returns total cache misses recorded.
    pub fn misses(&self) -> u64 {
        self.misses.load(Ordering::Relaxed)
    }

    fn get_sync(&self, key: &str) -> Option<Vec<u8>> {
        let now = Instant::now();
        let mut guard = self.entries.lock().ok()?;
        if let Some(entry) = guard.get(key) {
            if entry.expires_at > now {
                self.hits.fetch_add(1, Ordering::Relaxed);
                return Some(entry.bytes.clone());
            }
            guard.remove(key);
        }
        self.misses.fetch_add(1, Ordering::Relaxed);
        None
    }

    fn set_sync(&self, key: &str, png: &[u8], ttl_secs: i64) {
        let ttl = Duration::from_secs(u64::try_from(ttl_secs.max(1)).unwrap_or(1));
        let now = Instant::now();
        if let Ok(mut guard) = self.entries.lock() {
            if guard.len() >= MAX_IN_MEMORY_OG_ENTRIES {
                guard.retain(|_, v| v.expires_at > now);
                if guard.len() >= MAX_IN_MEMORY_OG_ENTRIES
                    && let Some(oldest_key) = guard.keys().next().cloned()
                {
                    guard.remove(&oldest_key);
                }
            }
            guard.insert(
                key.to_owned(),
                CachedPngEntry {
                    bytes: png.to_vec(),
                    expires_at: now + ttl,
                },
            );
        }
    }
}

impl Default for InMemoryOgCache {
    fn default() -> Self {
        Self::new()
    }
}

impl OgCache for InMemoryOgCache {
    fn get<'a>(&'a self, key: &'a str) -> OgFuture<'a, Option<Vec<u8>>> {
        let hit = self.get_sync(key);
        Box::pin(async move { Ok(hit) })
    }

    fn set<'a>(&'a self, key: &'a str, png: &'a [u8], ttl_secs: i64) -> OgFuture<'a, ()> {
        self.set_sync(key, png, ttl_secs);
        Box::pin(async move { Ok(()) })
    }
}

/// Production [`OgCache`] backed by `Valkey` 9 with graceful in-memory fallback when `Valkey`
/// is unavailable (e.g. local dev or transient cache outage).
pub struct ValkeyOgCache {
    valkey: ValkeyClient,
    fallback: InMemoryOgCache,
}

impl ValkeyOgCache {
    pub fn new(valkey: ValkeyClient) -> Self {
        Self {
            valkey,
            fallback: InMemoryOgCache::new(),
        }
    }
}

impl OgCache for ValkeyOgCache {
    fn get<'a>(&'a self, key: &'a str) -> OgFuture<'a, Option<Vec<u8>>> {
        Box::pin(async move {
            match self.valkey.get::<Option<Vec<u8>>, _>(key).await {
                Ok(Some(bytes)) if !bytes.is_empty() => Ok(Some(bytes)),
                Ok(_) => Ok(self.fallback.get_sync(key)),
                Err(err) => {
                    tracing::debug!(error = %err, key, "Valkey OG cache read failed; using memory fallback");
                    Ok(self.fallback.get_sync(key))
                }
            }
        })
    }

    fn set<'a>(&'a self, key: &'a str, png: &'a [u8], ttl_secs: i64) -> OgFuture<'a, ()> {
        let payload = png.to_vec();
        Box::pin(async move {
            let result: Result<(), _> = self
                .valkey
                .set(
                    key,
                    payload.as_slice(),
                    Some(Expiration::EX(ttl_secs.max(1))),
                    None,
                    false,
                )
                .await;
            if let Err(err) = result {
                tracing::debug!(error = %err, key, "Valkey OG cache write failed; storing in memory fallback");
                self.fallback.set_sync(key, &payload, ttl_secs);
            }
            Ok(())
        })
    }
}

/// Production [`OgRepository`] backed by `PostgreSQL` 18 + existing catalog/runs/user repositories.
pub struct PgOgRepository {
    pg: PgPool,
    catalog_repo: Arc<dyn CatalogRepository>,
    runs_repo: Arc<dyn RunsRepository>,
    user_repo: Arc<dyn UserRepository>,
}

impl PgOgRepository {
    pub fn new(
        pg: PgPool,
        catalog_repo: Arc<dyn CatalogRepository>,
        runs_repo: Arc<dyn RunsRepository>,
        user_repo: Arc<dyn UserRepository>,
    ) -> Self {
        Self {
            pg,
            catalog_repo,
            runs_repo,
            user_repo,
        }
    }
}

impl OgRepository for PgOgRepository {
    fn get_run_card_data(&self, run_id: Uuid) -> OgFuture<'_, Option<RunOgData>> {
        Box::pin(async move {
            let Some(found) = self.runs_repo.get_run_by_id(run_id).await? else {
                return Ok(None);
            };

            if found.run.anticheat_status != AnticheatStatus::Verified || !found.owner_runs_public {
                return Ok(None);
            }

            let game = self
                .catalog_repo
                .get_enabled_game(&found.run.game_slug)
                .await?;
            let user = self.user_repo.find_by_id(found.run.user_id).await?;

            if let Some(ref u) = user
                && (u.is_banned || u.anonymized_at.is_some())
            {
                return Ok(None);
            }

            let (game_title, accent, mode_title, score_unit) = game.as_ref().map_or_else(
                || {
                    (
                        humanize_slug(&found.run.game_slug),
                        "emerald".to_owned(),
                        humanize_slug(&found.run.mode_id),
                        "points".to_owned(),
                    )
                },
                |record| extract_game_and_mode_display(record, &found.run.mode_id),
            );

            let (player_name, player_username) = user.map_or_else(
                || ("Player".to_owned(), "player".to_owned()),
                |u| {
                    let display = if u.display_name.trim().is_empty() {
                        u.username.clone()
                    } else {
                        u.display_name
                    };
                    (display, u.username)
                },
            );

            Ok(Some(RunOgData {
                run_id: found.run.id,
                game_slug: found.run.game_slug,
                game_title,
                accent,
                mode_id: found.run.mode_id,
                mode_title,
                score: found.run.score,
                score_unit,
                player_name,
                player_username,
                is_daily: found.run.is_daily,
                created_at: found.run.created_at,
            }))
        })
    }

    fn get_game_card_data<'a>(&'a self, slug: &'a str) -> OgFuture<'a, Option<GameOgData>> {
        Box::pin(async move {
            let Some(record) = self.catalog_repo.get_enabled_game(slug).await? else {
                return Ok(None);
            };
            Ok(Some(game_record_to_og_data(&record)))
        })
    }

    fn get_profile_card_data<'a>(
        &'a self,
        username: &'a str,
    ) -> OgFuture<'a, Option<ProfileOgData>> {
        Box::pin(async move {
            let clean = username.trim();
            if clean.is_empty() {
                return Ok(None);
            }

            let user = sqlx::query_as::<_, UserRecord>(
                "SELECT *
                 FROM users
                 WHERE LOWER(username) = LOWER($1)
                   AND is_banned = FALSE
                   AND anonymized_at IS NULL
                 LIMIT 1",
            )
            .bind(clean)
            .fetch_optional(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, username = clean, "failed to load user profile for OG card");
                AppError::internal("Failed to load user profile")
            })?;

            let Some(user) = user else {
                return Ok(None);
            };

            if !is_profile_public(&user.profile_json) {
                return Ok(None);
            }

            let display_name = if user.display_name.trim().is_empty() {
                user.username.clone()
            } else {
                user.display_name
            };

            Ok(Some(ProfileOgData {
                username: user.username,
                display_name,
                level: user.level,
                xp: user.xp,
                daily_streak: user.daily_streak,
            }))
        })
    }
}

/// Evaluates whether a user's `profile_json.privacy` allows public profile previews.
pub fn is_profile_public(profile_json: &Value) -> bool {
    if !is_owner_runs_public(profile_json) {
        // Check if profile itself is explicitly private (not just runs).
        if let Some(privacy) = profile_json.get("privacy").and_then(Value::as_object) {
            if privacy.get("public_profile").and_then(Value::as_bool) == Some(false) {
                return false;
            }
            if let Some(vis) = privacy.get("profile_visibility").and_then(Value::as_str)
                && !vis.eq_ignore_ascii_case("public")
            {
                return false;
            }
        }
    }
    true
}

/// Converts a [`GameRecord`] into [`GameOgData`] using manifest metadata with clean fallbacks.
pub fn game_record_to_og_data(record: &GameRecord) -> GameOgData {
    let detail = GameCatalogDetail::from_record(record);
    let title = extract_game_title(record);
    let description = extract_game_description(record, &title);
    let mode_titles = detail
        .modes
        .iter()
        .map(|mode| {
            mode.locales
                .as_ref()
                .and_then(|loc| {
                    loc.pointer("/en/title")
                        .or_else(|| loc.pointer("/ru/title"))
                })
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or_else(|| humanize_slug(&mode.id), str::to_owned)
        })
        .collect();
    let supports_daily = record
        .config_json
        .pointer("/daily/enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let supports_multiplayer = record
        .config_json
        .pointer("/multiplayer/enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    GameOgData {
        slug: record.slug.clone(),
        title,
        description,
        category: record.category.clone(),
        accent: record.accent.clone(),
        mode_titles,
        supports_daily,
        supports_multiplayer,
    }
}

fn extract_game_and_mode_display(
    record: &GameRecord,
    mode_id: &str,
) -> (String, String, String, String) {
    let detail = GameCatalogDetail::from_record(record);
    let game_title = extract_game_title(record);
    let mode = detail.modes.iter().find(|m| m.id == mode_id);
    let mode_title = mode
        .and_then(|m| m.locales.as_ref())
        .and_then(|loc| {
            loc.pointer("/en/title")
                .or_else(|| loc.pointer("/ru/title"))
        })
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(|| humanize_slug(mode_id), str::to_owned);
    let score_unit = mode.map_or_else(|| "points".to_owned(), |m| m.score_unit.clone());

    (game_title, record.accent.clone(), mode_title, score_unit)
}

fn extract_game_title(record: &GameRecord) -> String {
    for ptr in ["/locales/en/title", "/locales/ru/title", "/title", "/name"] {
        if let Some(title) = record
            .config_json
            .pointer(ptr)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return title.to_owned();
        }
    }
    humanize_slug(&record.slug)
}

fn extract_game_description(record: &GameRecord, title: &str) -> String {
    for ptr in [
        "/locales/en/description",
        "/locales/ru/description",
        "/description",
    ] {
        if let Some(desc) = record
            .config_json
            .pointer(ptr)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return desc.to_owned();
        }
    }
    format!(
        "Play {title} on GameHub v2 — deterministic WASM arcade with leaderboards and Daily Challenges."
    )
}

fn humanize_slug(slug: &str) -> String {
    slug.split(['-', '_'])
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => {
                    let mut word = first.to_uppercase().to_string();
                    word.push_str(chars.as_str());
                    word
                }
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Deterministic in-memory [`OgRepository`] for unit and router integration tests.
#[derive(Default)]
pub struct InMemoryOgRepository {
    runs: Mutex<HashMap<Uuid, RunOgData>>,
    games: Mutex<HashMap<String, GameOgData>>,
    profiles: Mutex<HashMap<String, ProfileOgData>>,
}

impl InMemoryOgRepository {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn insert_run(&self, data: RunOgData) {
        if let Ok(mut guard) = self.runs.lock() {
            guard.insert(data.run_id, data);
        }
    }

    pub fn insert_game(&self, data: GameOgData) {
        if let Ok(mut guard) = self.games.lock() {
            guard.insert(data.slug.clone(), data);
        }
    }

    pub fn insert_profile(&self, data: ProfileOgData) {
        if let Ok(mut guard) = self.profiles.lock() {
            guard.insert(data.username.to_ascii_lowercase(), data);
        }
    }
}

impl OgRepository for InMemoryOgRepository {
    fn get_run_card_data(&self, run_id: Uuid) -> OgFuture<'_, Option<RunOgData>> {
        let found = self
            .runs
            .lock()
            .ok()
            .and_then(|guard| guard.get(&run_id).cloned());
        Box::pin(async move { Ok(found) })
    }

    fn get_game_card_data<'a>(&'a self, slug: &'a str) -> OgFuture<'a, Option<GameOgData>> {
        let found = self
            .games
            .lock()
            .ok()
            .and_then(|guard| guard.get(slug).cloned());
        Box::pin(async move { Ok(found) })
    }

    fn get_profile_card_data<'a>(
        &'a self,
        username: &'a str,
    ) -> OgFuture<'a, Option<ProfileOgData>> {
        let key = username.to_ascii_lowercase();
        let found = self
            .profiles
            .lock()
            .ok()
            .and_then(|guard| guard.get(&key).cloned());
        Box::pin(async move { Ok(found) })
    }
}
