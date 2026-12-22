use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use fred::clients::Client as ValkeyClient;
use fred::prelude::{HashesInterface, KeysInterface, LuaInterface};

use crate::core::error::AppError;
use crate::modules::achievements::repo::AchievementsFuture;

/// Canonical `Valkey` 9 Hash key caching global achievement rarity percentages (`docs/DATABASE.md`).
pub const RARITY_CACHE_KEY: &str = "cache:ach:rarity";

/// Retention TTL (seconds) for `cache:ach:rarity` (10 minutes).
pub const RARITY_CACHE_TTL_SECS: i64 = 600;

/// Atomic 1-RTT Lua script that replaces `cache:ach:rarity` and sets its 10-minute TTL.
const SET_RARITY_HASH_LUA: &str = r"
local ttl = tonumber(ARGV[1])
redis.call('DEL', KEYS[1])
if #ARGV >= 3 then
  for i = 2, #ARGV, 2 do
    redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1])
  end
  redis.call('EXPIRE', KEYS[1], ttl)
end
return 1
";

/// Computes global achievement rarity `%` (`unlocked_users / total_users * 100.0`), clamped to
/// `0.0..=100.0` and rounded to 2 decimal places.
#[allow(clippy::cast_precision_loss)]
pub fn compute_rarity_percent(unlocked_users: i64, total_users: i64) -> f64 {
    if total_users <= 0 || unlocked_users <= 0 {
        return 0.0;
    }
    let raw = (unlocked_users as f64 / total_users as f64) * 100.0;
    let clamped = raw.clamp(0.0, 100.0);
    (clamped * 100.0).round() / 100.0
}

/// Cache abstraction for global achievement rarity percentages (`cache:ach:rarity`, 10m TTL).
pub trait RarityCache: Send + Sync {
    /// Returns cached `achievement_id -> rarity_percent` map, or `None` on cache miss.
    fn get_all(&self) -> AchievementsFuture<'_, Option<HashMap<String, f64>>>;

    /// Populates `cache:ach:rarity` with the freshly computed rarity map and 10-minute TTL.
    fn set_all<'a>(&'a self, rarities: &'a HashMap<String, f64>) -> AchievementsFuture<'a, ()>;

    /// Removes the cached rarity hash.
    fn invalidate(&self) -> AchievementsFuture<'_, ()>;
}

/// Production [`RarityCache`] backed by `Valkey` 9 (`cache:ach:rarity` Hash, `EX 600`).
#[derive(Clone)]
pub struct ValkeyRarityCache {
    valkey: ValkeyClient,
    ttl_secs: i64,
}

impl ValkeyRarityCache {
    /// Builds a [`ValkeyRarityCache`] with the canonical 10-minute TTL (`600` seconds).
    pub const fn new(valkey: ValkeyClient) -> Self {
        Self {
            valkey,
            ttl_secs: RARITY_CACHE_TTL_SECS,
        }
    }
}

impl RarityCache for ValkeyRarityCache {
    fn get_all(&self) -> AchievementsFuture<'_, Option<HashMap<String, f64>>> {
        Box::pin(async move {
            let raw: HashMap<String, String> =
                self.valkey.hgetall(RARITY_CACHE_KEY).await.map_err(|err| {
                    tracing::error!(error = %err, "failed to read cache:ach:rarity from Valkey");
                    AppError::service_unavailable("Achievements rarity cache unavailable")
                })?;

            if raw.is_empty() {
                return Ok(None);
            }

            let mut parsed = HashMap::with_capacity(raw.len());
            for (achievement_id, value) in raw {
                if let Ok(pct) = value.parse::<f64>()
                    && pct.is_finite()
                {
                    parsed.insert(achievement_id, pct.clamp(0.0, 100.0));
                }
            }
            if parsed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(parsed))
            }
        })
    }

    fn set_all<'a>(&'a self, rarities: &'a HashMap<String, f64>) -> AchievementsFuture<'a, ()> {
        Box::pin(async move {
            if rarities.is_empty() {
                return Ok(());
            }

            let mut args: Vec<String> = Vec::with_capacity(1 + rarities.len() * 2);
            args.push(self.ttl_secs.to_string());
            for (achievement_id, pct) in rarities {
                let normalized = if pct.is_finite() {
                    pct.clamp(0.0, 100.0)
                } else {
                    0.0
                };
                args.push(achievement_id.clone());
                args.push(format!("{normalized:.2}"));
            }

            let _: i64 = self
                .valkey
                .eval(SET_RARITY_HASH_LUA, vec![RARITY_CACHE_KEY.to_owned()], args)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to write cache:ach:rarity to Valkey");
                    AppError::service_unavailable("Achievements rarity cache unavailable")
                })?;

            Ok(())
        })
    }

    fn invalidate(&self) -> AchievementsFuture<'_, ()> {
        Box::pin(async move {
            let _: i64 = self.valkey.del(RARITY_CACHE_KEY).await.map_err(|err| {
                tracing::error!(error = %err, "failed to invalidate cache:ach:rarity in Valkey");
                AppError::service_unavailable("Achievements rarity cache unavailable")
            })?;
            Ok(())
        })
    }
}

struct CachedRarityEntry {
    map: HashMap<String, f64>,
    expires_at: Instant,
}

/// Deterministic in-memory [`RarityCache`] with TTL and hit/miss counters for tests.
pub struct InMemoryRarityCache {
    ttl: Duration,
    entry: Mutex<Option<CachedRarityEntry>>,
    hits: AtomicU64,
    misses: AtomicU64,
}

impl InMemoryRarityCache {
    /// Creates an [`InMemoryRarityCache`] with the canonical 10-minute TTL.
    pub const fn new() -> Self {
        Self {
            ttl: Duration::from_secs(600),
            entry: Mutex::new(None),
            hits: AtomicU64::new(0),
            misses: AtomicU64::new(0),
        }
    }

    /// Creates an [`InMemoryRarityCache`] with a custom TTL (useful for expiration tests).
    pub const fn with_ttl(ttl: Duration) -> Self {
        Self {
            ttl,
            entry: Mutex::new(None),
            hits: AtomicU64::new(0),
            misses: AtomicU64::new(0),
        }
    }

    /// Returns the number of cache hits observed.
    pub fn hits(&self) -> u64 {
        self.hits.load(Ordering::Relaxed)
    }

    /// Returns the number of cache misses observed.
    pub fn misses(&self) -> u64 {
        self.misses.load(Ordering::Relaxed)
    }
}

impl Default for InMemoryRarityCache {
    fn default() -> Self {
        Self::new()
    }
}

impl RarityCache for InMemoryRarityCache {
    fn get_all(&self) -> AchievementsFuture<'_, Option<HashMap<String, f64>>> {
        Box::pin(async move {
            let mut guard = self
                .entry
                .lock()
                .map_err(|_| AppError::internal("in-memory rarity cache lock poisoned"))?;
            let now = Instant::now();
            if let Some(cached) = guard.as_ref() {
                if now < cached.expires_at {
                    self.hits.fetch_add(1, Ordering::Relaxed);
                    return Ok(Some(cached.map.clone()));
                }
                *guard = None;
            }
            self.misses.fetch_add(1, Ordering::Relaxed);
            Ok(None)
        })
    }

    fn set_all<'a>(&'a self, rarities: &'a HashMap<String, f64>) -> AchievementsFuture<'a, ()> {
        Box::pin(async move {
            if rarities.is_empty() {
                return Ok(());
            }
            let mut guard = self
                .entry
                .lock()
                .map_err(|_| AppError::internal("in-memory rarity cache lock poisoned"))?;
            *guard = Some(CachedRarityEntry {
                map: rarities.clone(),
                expires_at: Instant::now() + self.ttl,
            });
            Ok(())
        })
    }

    fn invalidate(&self) -> AchievementsFuture<'_, ()> {
        Box::pin(async move {
            let mut guard = self
                .entry
                .lock()
                .map_err(|_| AppError::internal("in-memory rarity cache lock poisoned"))?;
            *guard = None;
            Ok(())
        })
    }
}
