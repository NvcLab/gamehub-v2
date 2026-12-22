use std::fmt::Write as _;
use std::future::Future;
use std::pin::Pin;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, NaiveDate, Utc};
use fred::clients::Client as ValkeyClient;
use fred::prelude::{KeysInterface, LuaInterface};
use fred::types::Expiration;
use hmac::{Hmac, KeyInit, Mac};
use idwick_sdk::SecretString;
use secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::Sha256;
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_runs::DeviceType;

/// Valkey key prefix for one-time run tokens (`run:token:{token}`).
pub const RUN_TOKEN_KEY_PREFIX: &str = "run:token:";

/// Default TTL for one-time run tokens (4 hours).
pub const RUN_TOKEN_TTL_SECS: u64 = 14_400;

/// Valkey key prefix for per-user per-game playtime wall-clock markers (`playtime:last:{user}:{slug}`).
pub const PLAYTIME_LAST_KEY_PREFIX: &str = "playtime:last:";

/// Retention TTL for playtime wall-clock markers in Valkey (24 hours).
pub const PLAYTIME_MARKER_TTL_SECS: i64 = 86_400;

/// Maximum permitted `delta_sec` in a single playtime heartbeat (60 seconds).
pub const MAX_PLAYTIME_DELTA_SEC: i64 = 60;

/// Minimum wall-clock interval between consecutive playtime heartbeats for the same user+game (60 seconds).
pub const PLAYTIME_MIN_INTERVAL_SEC: i64 = 60;

const PLAYTIME_GUARD_LUA: &str = r"
local last = redis.call('GET', KEYS[1])
local now = tonumber(ARGV[1])
local delta = tonumber(ARGV[2])
local min_interval = tonumber(ARGV[3])
local ttl = tonumber(ARGV[4])
if last then
  local elapsed = now - tonumber(last)
  if elapsed < 0 then
    elapsed = 0
  end
  if elapsed < delta or elapsed < min_interval then
    return elapsed
  end
end
redis.call('SET', KEYS[1], tostring(now), 'EX', ttl)
return -1
";

type HmacSha256 = Hmac<Sha256>;

/// Boxed future alias for dyn-compatible async runs storage and trackers.
pub type RunsFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Payload stored in `Valkey` under `run:token:{token}` (`EX 14400`) and consumed via `GETDEL`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RunTokenPayload {
    pub user_id: Uuid,
    pub game_slug: String,
    pub mode_id: String,
    pub engine_version: i16,
    pub season_id: i32,
    pub seed: String,
    pub is_daily: bool,
    pub daily_date: Option<NaiveDate>,
    pub device_type: DeviceType,
    pub started_at: DateTime<Utc>,
}

/// One-time run token store supporting TTL persistence and atomic `GETDEL` consumption.
pub trait RunTokenStore: Send + Sync {
    fn store_token<'a>(
        &'a self,
        token: &'a str,
        payload: &'a RunTokenPayload,
        ttl_secs: u64,
    ) -> RunsFuture<'a, ()>;

    fn consume_token<'a>(&'a self, token: &'a str) -> RunsFuture<'a, Option<RunTokenPayload>>;
}

/// Production [`RunTokenStore`] backed by `Valkey` 9 (`SET EX 14400` and atomic `GETDEL`).
#[derive(Clone)]
pub struct ValkeyRunTokenStore {
    valkey: ValkeyClient,
}

impl ValkeyRunTokenStore {
    pub const fn new(valkey: ValkeyClient) -> Self {
        Self { valkey }
    }

    pub fn key(token: &str) -> String {
        format!("{RUN_TOKEN_KEY_PREFIX}{token}")
    }
}

impl RunTokenStore for ValkeyRunTokenStore {
    fn store_token<'a>(
        &'a self,
        token: &'a str,
        payload: &'a RunTokenPayload,
        ttl_secs: u64,
    ) -> RunsFuture<'a, ()> {
        Box::pin(async move {
            let ttl_i64 = i64::try_from(ttl_secs).unwrap_or(14_400).max(1);
            let encoded = serde_json::to_string(payload).map_err(|err| {
                tracing::error!(error = %err, "failed to serialize run token payload");
                AppError::internal("Failed to issue run token")
            })?;
            let key = Self::key(token);

            self.valkey
                .set::<(), _, _>(key, encoded, Some(Expiration::EX(ttl_i64)), None, false)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to store run token in Valkey");
                    AppError::service_unavailable("Session store temporarily unavailable")
                })?;

            Ok(())
        })
    }

    fn consume_token<'a>(&'a self, token: &'a str) -> RunsFuture<'a, Option<RunTokenPayload>> {
        Box::pin(async move {
            let key = Self::key(token);
            let raw: Option<String> = self.valkey.getdel(key).await.map_err(|err| {
                tracing::error!(error = %err, "failed to consume run token via GETDEL");
                AppError::service_unavailable("Session store temporarily unavailable")
            })?;

            let Some(json_payload) = raw else {
                return Ok(None);
            };

            let parsed: RunTokenPayload = serde_json::from_str(&json_payload).map_err(|err| {
                tracing::error!(error = %err, "corrupted run token payload in Valkey");
                AppError::internal("Corrupted run token")
            })?;

            Ok(Some(parsed))
        })
    }
}

/// Tracks per-user per-game wall-clock elapsed time to enforce `delta_sec <= wall_clock_elapsed`
/// and at most one accepted playtime heartbeat per 60 seconds.
pub trait PlaytimeTracker: Send + Sync {
    fn check_and_record<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
        delta_sec: i64,
        now: DateTime<Utc>,
    ) -> RunsFuture<'a, ()>;
}

/// Production [`PlaytimeTracker`] backed by an atomic `Valkey` 9 Lua guard script.
#[derive(Clone)]
pub struct ValkeyPlaytimeTracker {
    valkey: ValkeyClient,
    min_interval_sec: i64,
}

impl ValkeyPlaytimeTracker {
    pub const fn new(valkey: ValkeyClient) -> Self {
        Self {
            valkey,
            min_interval_sec: PLAYTIME_MIN_INTERVAL_SEC,
        }
    }

    pub fn key(user_id: Uuid, game_slug: &str) -> String {
        format!("{PLAYTIME_LAST_KEY_PREFIX}{user_id}:{game_slug}")
    }
}

impl PlaytimeTracker for ValkeyPlaytimeTracker {
    fn check_and_record<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
        delta_sec: i64,
        now: DateTime<Utc>,
    ) -> RunsFuture<'a, ()> {
        let min_interval_sec = self.min_interval_sec;
        Box::pin(async move {
            let key = Self::key(user_id, game_slug);
            let now_ts = now.timestamp();

            let result: i64 = self
                .valkey
                .eval(
                    PLAYTIME_GUARD_LUA,
                    vec![key],
                    vec![
                        now_ts,
                        delta_sec,
                        min_interval_sec,
                        PLAYTIME_MARKER_TTL_SECS,
                    ],
                )
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to evaluate playtime guard in Valkey");
                    AppError::service_unavailable("Session store temporarily unavailable")
                })?;

            if result >= 0 {
                let retry_after_sec = min_interval_sec.max(delta_sec).saturating_sub(result);
                return Err(AppError::rate_limited(
                    "Playtime delta exceeds wall-clock elapsed time or minimum reporting interval",
                )
                .with_details(json!({
                    "wall_clock_elapsed_sec": result,
                    "delta_sec": delta_sec,
                    "min_interval_sec": min_interval_sec,
                    "retry_after_sec": retry_after_sec,
                })));
            }

            Ok(())
        })
    }
}

/// Generates a 32-byte `CSPRNG` `base64url` one-time run token.
pub fn generate_run_token() -> Result<String, AppError> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|err| {
        tracing::error!(error = %err, "CSPRNG failure while generating run_token");
        AppError::internal("Failed to generate run token")
    })?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// Generates a 16-byte `CSPRNG` deterministic game seed formatted as 32 lowercase hex chars.
pub fn generate_run_seed() -> Result<String, AppError> {
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).map_err(|err| {
        tracing::error!(error = %err, "CSPRNG failure while generating run seed");
        AppError::internal("Failed to generate run seed")
    })?;
    encode_hex(&bytes)
}

/// Derives a deterministic, unforgeable Daily Challenge seed for `(game_slug, mode_id, daily_date)`.
pub fn derive_daily_seed(
    secret: &SecretString,
    game_slug: &str,
    mode_id: &str,
    daily_date: NaiveDate,
) -> Result<String, AppError> {
    let mut mac = HmacSha256::new_from_slice(secret.expose_secret().as_bytes()).map_err(|err| {
        tracing::error!(error = %err, "failed to initialize HMAC-SHA256 for daily seed");
        AppError::internal("Failed to derive daily seed")
    })?;
    mac.update(b"gamehub-daily-seed-v1:");
    mac.update(game_slug.as_bytes());
    mac.update(b":");
    mac.update(mode_id.as_bytes());
    mac.update(b":");
    mac.update(daily_date.to_string().as_bytes());
    let digest = mac.finalize().into_bytes();
    encode_hex(&digest[..16])
}

fn encode_hex(bytes: &[u8]) -> Result<String, AppError> {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(&mut out, "{byte:02x}").map_err(|_| AppError::internal("Hex encoding failed"))?;
    }
    Ok(out)
}
