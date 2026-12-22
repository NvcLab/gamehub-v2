use std::fmt;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;

use http::HeaderValue;
use idwick_sdk::{IdwickClient, IdwickClientConfig, SecretString};
use thiserror::Error;

const DEFAULT_HOST: &str = "0.0.0.0";
const DEFAULT_PORT: u16 = 8080;
const DEFAULT_DEV_PUBLIC_ORIGIN: &str = "http://localhost:5173";
const DEFAULT_DEV_IDWICK_ISSUER: &str = "https://id.nvclab.com";
const DEFAULT_DEV_IDWICK_AUDIENCE: &str = "gamehub-dev";
const DEFAULT_DEV_SEAT_TOKEN_SECRET: &str = "gamehub-dev-only-seat-token-key-do-not-use-in-prod";
const MIN_PROD_SEAT_TOKEN_SECRET_LEN: usize = 32;
const DEFAULT_DEV_DAILY_SECRET: &str = "gamehub-dev-only-daily-hmac-key-do-not-use-in-prod";
const MIN_PROD_DAILY_SECRET_LEN: usize = 32;
const DEFAULT_STATIC_DIR: &str = "static";
const DEFAULT_GAMES_DIR: &str = "games";

/// Runtime environment selector.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppEnv {
    Development,
    Production,
}

impl AppEnv {
    fn parse(raw: &str) -> Result<Self, ConfigError> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "development" | "dev" => Ok(Self::Development),
            "production" | "prod" => Ok(Self::Production),
            other => Err(ConfigError::InvalidValue {
                var: "APP_ENV",
                reason: format!("expected 'development' or 'production', got '{other}'"),
            }),
        }
    }

    pub const fn is_production(self) -> bool {
        matches!(self, Self::Production)
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Development => "development",
            Self::Production => "production",
        }
    }
}

/// Errors produced when loading or validating [`AppConfig`].
#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("missing required environment variable `{0}`")]
    Missing(&'static str),

    #[error("invalid value for environment variable `{var}`: {reason}")]
    InvalidValue { var: &'static str, reason: String },

    #[error("failed to initialize `idwick` client: {0}")]
    IdwickInit(#[from] idwick_sdk::IdwickError),
}

/// Typed application configuration loaded from environment variables.
#[derive(Clone)]
pub struct AppConfig {
    pub app_env: AppEnv,
    pub host: String,
    pub port: u16,
    pub public_origin: String,
    pub database_url: String,
    pub valkey_url: String,
    pub static_dir: PathBuf,
    pub games_dir: PathBuf,
    pub idwick_issuer: String,
    pub idwick_audience: String,
    pub idwick_client_id: Option<String>,
    pub idwick_internal_api_key: Option<SecretString>,
    pub admin_subs: Vec<String>,
    pub seat_token_secret: SecretString,
    pub daily_secret: SecretString,
    pub telegram_bot_id: Option<String>,
    pub glitchtip_dsn: Option<String>,
    pub infisical_api_url: Option<String>,
    pub infisical_kms_key_id: Option<String>,
    pub infisical_kms_token: Option<SecretString>,
    pub run_migrations: bool,
}

/// Optional Infisical KMS configuration resolved when all KMS settings are present.
#[derive(Clone)]
pub struct InfisicalKmsConfig {
    pub api_url: String,
    pub key_id: String,
    pub token: SecretString,
}

impl fmt::Debug for InfisicalKmsConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InfisicalKmsConfig")
            .field("api_url", &self.api_url)
            .field("key_id", &self.key_id)
            .field("token", &"[REDACTED]")
            .finish()
    }
}

impl fmt::Debug for AppConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AppConfig")
            .field("app_env", &self.app_env)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("public_origin", &self.public_origin)
            .field("database_url", &"[REDACTED]")
            .field("valkey_url", &"[REDACTED]")
            .field("static_dir", &self.static_dir)
            .field("games_dir", &self.games_dir)
            .field("idwick_issuer", &self.idwick_issuer)
            .field("idwick_audience", &self.idwick_audience)
            .field("idwick_client_id", &self.idwick_client_id)
            .field(
                "idwick_internal_api_key",
                &self.idwick_internal_api_key.as_ref().map(|_| "[REDACTED]"),
            )
            .field("admin_subs", &self.admin_subs)
            .field("seat_token_secret", &"[REDACTED]")
            .field("daily_secret", &"[REDACTED]")
            .field("telegram_bot_id", &self.telegram_bot_id)
            .field(
                "glitchtip_dsn",
                &self.glitchtip_dsn.as_ref().map(|_| "[REDACTED]"),
            )
            .field("infisical_api_url", &self.infisical_api_url)
            .field("infisical_kms_key_id", &self.infisical_kms_key_id)
            .field(
                "infisical_kms_token",
                &self.infisical_kms_token.as_ref().map(|_| "[REDACTED]"),
            )
            .field("run_migrations", &self.run_migrations)
            .finish()
    }
}

impl AppConfig {
    /// Loads configuration from process environment variables (reading `.env` if present).
    pub fn from_env() -> Result<Self, ConfigError> {
        let _ = dotenvy::dotenv();
        Self::from_lookup(|key| std::env::var(key).ok())
    }

    /// Loads and validates configuration using a custom lookup function (for deterministic tests).
    pub fn from_lookup<F>(lookup: F) -> Result<Self, ConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let get = |key: &str| -> Option<String> {
            lookup(key)
                .map(|val| val.trim().to_owned())
                .filter(|val| !val.is_empty())
        };

        let app_env = match get("APP_ENV") {
            Some(raw) => AppEnv::parse(&raw)?,
            None => AppEnv::Development,
        };

        let host = parse_host(get("HOST"))?;
        let port = parse_port(get("PORT"))?;

        let public_origin = match get("PUBLIC_ORIGIN") {
            Some(raw) => raw.trim_end_matches('/').to_owned(),
            None if !app_env.is_production() => DEFAULT_DEV_PUBLIC_ORIGIN.to_owned(),
            None => return Err(ConfigError::Missing("PUBLIC_ORIGIN")),
        };
        validate_http_origin("PUBLIC_ORIGIN", &public_origin)?;

        let database_url = get("DATABASE_URL").ok_or(ConfigError::Missing("DATABASE_URL"))?;
        if !database_url.starts_with("postgres://") && !database_url.starts_with("postgresql://") {
            return Err(ConfigError::InvalidValue {
                var: "DATABASE_URL",
                reason: "must start with `postgres://` or `postgresql://`".to_owned(),
            });
        }

        let valkey_url = get("VALKEY_URL").ok_or(ConfigError::Missing("VALKEY_URL"))?;
        if !valkey_url.starts_with("redis://")
            && !valkey_url.starts_with("rediss://")
            && !valkey_url.starts_with("valkey://")
            && !valkey_url.starts_with("valkeys://")
        {
            return Err(ConfigError::InvalidValue {
                var: "VALKEY_URL",
                reason: "must start with `redis://`, `rediss://`, `valkey://`, or `valkeys://`"
                    .to_owned(),
            });
        }

        let static_dir =
            get("STATIC_DIR").map_or_else(|| PathBuf::from(DEFAULT_STATIC_DIR), PathBuf::from);
        let games_dir =
            get("GAMES_DIR").map_or_else(|| PathBuf::from(DEFAULT_GAMES_DIR), PathBuf::from);

        let idwick_issuer = match get("IDWICK_ISSUER") {
            Some(raw) => raw.trim_end_matches('/').to_owned(),
            None if !app_env.is_production() => DEFAULT_DEV_IDWICK_ISSUER.to_owned(),
            None => return Err(ConfigError::Missing("IDWICK_ISSUER")),
        };
        validate_http_origin("IDWICK_ISSUER", &idwick_issuer)?;

        let idwick_audience = match get("IDWICK_AUDIENCE") {
            Some(raw) => raw,
            None if !app_env.is_production() => DEFAULT_DEV_IDWICK_AUDIENCE.to_owned(),
            None => return Err(ConfigError::Missing("IDWICK_AUDIENCE")),
        };

        let idwick_client_id = get("IDWICK_CLIENT_ID");
        let idwick_internal_api_key = get("IDWICK_INTERNAL_API_KEY").map(SecretString::from);
        let admin_subs = get("ADMIN_SUBS")
            .map(|raw| parse_csv_list(&raw))
            .unwrap_or_default();

        let seat_token_secret = parse_seat_token_secret(app_env, get("SEAT_TOKEN_SECRET"))?;
        let daily_secret = parse_daily_secret(app_env, get("DAILY_SECRET"))?;

        let telegram_bot_id = get("TELEGRAM_BOT_ID");
        let glitchtip_dsn = get("GLITCHTIP_DSN_V2").or_else(|| get("GLITCHTIP_DSN"));
        let kms = parse_infisical_kms_fields(&get)?;

        let run_migrations = match get("RUN_MIGRATIONS") {
            Some(raw) => parse_bool("RUN_MIGRATIONS", &raw)?,
            None => true,
        };

        Ok(Self {
            app_env,
            host,
            port,
            public_origin,
            database_url,
            valkey_url,
            static_dir,
            games_dir,
            idwick_issuer,
            idwick_audience,
            idwick_client_id,
            idwick_internal_api_key,
            admin_subs,
            seat_token_secret,
            daily_secret,
            telegram_bot_id,
            glitchtip_dsn,
            infisical_api_url: kms.api_url,
            infisical_kms_key_id: kms.key_id,
            infisical_kms_token: kms.token,
            run_migrations,
        })
    }

    /// Returns the bind [`SocketAddr`] computed from `host` and `port`.
    pub fn bind_addr(&self) -> Result<SocketAddr, ConfigError> {
        let ip: IpAddr = self.host.parse().map_err(|err| ConfigError::InvalidValue {
            var: "HOST",
            reason: format!("invalid IP address '{}': {err}", self.host),
        })?;
        Ok(SocketAddr::new(ip, self.port))
    }

    /// Returns a `fred`-compatible connection URL (normalizing `valkey://` -> `redis://`).
    pub fn fred_valkey_url(&self) -> String {
        if let Some(rest) = self.valkey_url.strip_prefix("valkeys://") {
            format!("rediss://{rest}")
        } else if let Some(rest) = self.valkey_url.strip_prefix("valkey://") {
            format!("redis://{rest}")
        } else {
            self.valkey_url.clone()
        }
    }

    /// Builds an [`IdwickClient`] from the configured `idwick` OIDC settings.
    pub fn build_idwick_client(&self) -> Result<IdwickClient, ConfigError> {
        let mut cfg = IdwickClientConfig::new(&self.idwick_issuer, &self.idwick_audience);
        if let Some(client_id) = &self.idwick_client_id {
            cfg.client_id = Some(client_id.clone());
        }
        if let Some(internal_key) = &self.idwick_internal_api_key {
            cfg = cfg.with_internal_api_key(internal_key.clone());
        }
        Ok(IdwickClient::new(cfg)?)
    }

    /// Parses `PORT` from environment for `--healthcheck` without requiring full server config.
    pub fn port_from_env() -> Result<u16, ConfigError> {
        match std::env::var("PORT") {
            Ok(raw) if !raw.trim().is_empty() => {
                raw.trim()
                    .parse::<u16>()
                    .map_err(|err| ConfigError::InvalidValue {
                        var: "PORT",
                        reason: format!("expected valid TCP port, got '{raw}': {err}"),
                    })
            }
            _ => Ok(DEFAULT_PORT),
        }
    }

    /// Returns complete Infisical KMS configuration if all three KMS env vars are set.
    pub fn infisical_kms_config(&self) -> Option<InfisicalKmsConfig> {
        match (
            &self.infisical_api_url,
            &self.infisical_kms_key_id,
            &self.infisical_kms_token,
        ) {
            (Some(api_url), Some(key_id), Some(token)) => Some(InfisicalKmsConfig {
                api_url: api_url.clone(),
                key_id: key_id.clone(),
                token: token.clone(),
            }),
            _ => None,
        }
    }

    /// Creates a deterministic test configuration pointing at a custom static directory.
    pub fn for_test(static_dir: PathBuf) -> Self {
        Self {
            app_env: AppEnv::Development,
            host: "127.0.0.1".to_owned(),
            port: DEFAULT_PORT,
            public_origin: DEFAULT_DEV_PUBLIC_ORIGIN.to_owned(),
            database_url: "postgres://postgres:postgres@127.0.0.1:5432/gamehub".to_owned(),
            valkey_url: "redis://127.0.0.1:6379".to_owned(),
            static_dir,
            games_dir: PathBuf::from(DEFAULT_GAMES_DIR),
            idwick_issuer: DEFAULT_DEV_IDWICK_ISSUER.to_owned(),
            idwick_audience: DEFAULT_DEV_IDWICK_AUDIENCE.to_owned(),
            idwick_client_id: Some(DEFAULT_DEV_IDWICK_AUDIENCE.to_owned()),
            idwick_internal_api_key: None,
            admin_subs: Vec::new(),
            seat_token_secret: SecretString::from(DEFAULT_DEV_SEAT_TOKEN_SECRET.to_owned()),
            daily_secret: SecretString::from(DEFAULT_DEV_DAILY_SECRET.to_owned()),
            telegram_bot_id: Some("gamehub-test-bot".to_owned()),
            glitchtip_dsn: None,
            infisical_api_url: None,
            infisical_kms_key_id: None,
            infisical_kms_token: None,
            run_migrations: false,
        }
    }
}

struct ParsedKmsFields {
    api_url: Option<String>,
    key_id: Option<String>,
    token: Option<SecretString>,
}

fn parse_host(raw: Option<String>) -> Result<String, ConfigError> {
    let host = raw.unwrap_or_else(|| DEFAULT_HOST.to_owned());
    host.parse::<IpAddr>()
        .map_err(|err| ConfigError::InvalidValue {
            var: "HOST",
            reason: format!("invalid IP address '{host}': {err}"),
        })?;
    Ok(host)
}

fn parse_port(raw: Option<String>) -> Result<u16, ConfigError> {
    match raw {
        Some(value) => value
            .parse::<u16>()
            .map_err(|err| ConfigError::InvalidValue {
                var: "PORT",
                reason: format!("expected valid TCP port, got '{value}': {err}"),
            }),
        None => Ok(DEFAULT_PORT),
    }
}

fn parse_infisical_kms_fields(
    get: &impl Fn(&str) -> Option<String>,
) -> Result<ParsedKmsFields, ConfigError> {
    let api_url = get("INFISICAL_API_URL").map(|raw| raw.trim_end_matches('/').to_owned());
    if let Some(url) = &api_url {
        validate_http_origin("INFISICAL_API_URL", url)?;
    }

    let key_id = get("INFISICAL_KMS_KEY_ID");
    if let Some(id) = &key_id
        && (id.contains('/') || id.contains('?') || id.contains('#'))
    {
        return Err(ConfigError::InvalidValue {
            var: "INFISICAL_KMS_KEY_ID",
            reason: "must be a valid KMS key identifier without path separators".to_owned(),
        });
    }

    let token = get("INFISICAL_KMS_TOKEN").map(SecretString::from);
    Ok(ParsedKmsFields {
        api_url,
        key_id,
        token,
    })
}

fn parse_seat_token_secret(
    app_env: AppEnv,
    raw: Option<String>,
) -> Result<SecretString, ConfigError> {
    parse_hmac_secret(
        app_env,
        raw,
        "SEAT_TOKEN_SECRET",
        DEFAULT_DEV_SEAT_TOKEN_SECRET,
        MIN_PROD_SEAT_TOKEN_SECRET_LEN,
    )
}

fn parse_daily_secret(app_env: AppEnv, raw: Option<String>) -> Result<SecretString, ConfigError> {
    parse_hmac_secret(
        app_env,
        raw,
        "DAILY_SECRET",
        DEFAULT_DEV_DAILY_SECRET,
        MIN_PROD_DAILY_SECRET_LEN,
    )
}

fn parse_hmac_secret(
    app_env: AppEnv,
    raw: Option<String>,
    var: &'static str,
    dev_default: &str,
    min_prod_len: usize,
) -> Result<SecretString, ConfigError> {
    match raw {
        Some(value) => {
            if app_env.is_production() && value.len() < min_prod_len {
                return Err(ConfigError::InvalidValue {
                    var,
                    reason: format!("must be at least {min_prod_len} characters in production"),
                });
            }
            Ok(SecretString::from(value))
        }
        None if !app_env.is_production() => Ok(SecretString::from(dev_default.to_owned())),
        None => Err(ConfigError::Missing(var)),
    }
}

fn parse_csv_list(raw: &str) -> Vec<String> {
    let mut items = Vec::new();
    for entry in raw.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        if !items.iter().any(|existing| existing == entry) {
            items.push(entry.to_owned());
        }
    }
    items
}

fn validate_http_origin(var: &'static str, value: &str) -> Result<(), ConfigError> {
    if !value.starts_with("http://") && !value.starts_with("https://") {
        return Err(ConfigError::InvalidValue {
            var,
            reason: "must start with `http://` or `https://`".to_owned(),
        });
    }
    HeaderValue::from_str(value).map_err(|err| ConfigError::InvalidValue {
        var,
        reason: format!("not a valid HTTP header value: {err}"),
    })?;
    Ok(())
}

fn parse_bool(var: &'static str, raw: &str) -> Result<bool, ConfigError> {
    match raw.to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" => Ok(true),
        "false" | "0" | "no" => Ok(false),
        other => Err(ConfigError::InvalidValue {
            var,
            reason: format!("expected boolean ('true'/'false'), got '{other}'"),
        }),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn map_lookup(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |key: &str| map.get(key).cloned()
    }

    #[test]
    fn loads_dev_defaults_when_db_and_valkey_are_present() -> Result<(), Box<dyn std::error::Error>>
    {
        let cfg = AppConfig::from_lookup(map_lookup(&[
            (
                "DATABASE_URL",
                "postgres://user:pass@localhost:5432/gamehub",
            ),
            ("VALKEY_URL", "valkey://localhost:6379/0"),
        ]))?;

        assert_eq!(cfg.app_env, AppEnv::Development);
        assert_eq!(cfg.host, "0.0.0.0");
        assert_eq!(cfg.port, 8080);
        assert_eq!(cfg.public_origin, "http://localhost:5173");
        assert_eq!(cfg.fred_valkey_url(), "redis://localhost:6379/0");
        assert!(cfg.run_migrations);
        let client = cfg.build_idwick_client()?;
        assert_eq!(client.issuer(), "https://id.nvclab.com");
        Ok(())
    }

    #[test]
    fn requires_production_origin_and_idwick_vars_in_prod() {
        let err = AppConfig::from_lookup(map_lookup(&[
            ("APP_ENV", "production"),
            ("DATABASE_URL", "postgresql://user:pass@db:5432/gamehub"),
            ("VALKEY_URL", "redis://valkey:6379"),
        ]));

        assert!(matches!(err, Err(ConfigError::Missing("PUBLIC_ORIGIN"))));
    }

    #[test]
    fn rejects_invalid_port_and_redacts_secrets_in_debug() -> Result<(), Box<dyn std::error::Error>>
    {
        let bad = AppConfig::from_lookup(map_lookup(&[
            ("DATABASE_URL", "postgres://u:p@localhost:5432/db"),
            ("VALKEY_URL", "redis://localhost:6379"),
            ("PORT", "not-a-port"),
        ]));
        assert!(matches!(
            bad,
            Err(ConfigError::InvalidValue { var: "PORT", .. })
        ));

        let ok = AppConfig::from_lookup(map_lookup(&[
            (
                "DATABASE_URL",
                "postgres://secret-user:super-secret@db/gamehub",
            ),
            ("VALKEY_URL", "redis://:redis-pass@valkey:6379"),
            ("IDWICK_INTERNAL_API_KEY", "top-secret-key"),
            ("SEAT_TOKEN_SECRET", "super-secret-seat-signing-key-value"),
            ("DAILY_SECRET", "super-secret-daily-hmac-signing-key-value"),
            ("GLITCHTIP_DSN", "https://secret@glitchtip.example/1"),
            ("ADMIN_SUBS", " sub-1 , sub-2, , sub-1 "),
            ("TELEGRAM_BOT_ID", "bot-123"),
        ]))?;
        let debug_str = format!("{ok:?}");
        assert!(!debug_str.contains("super-secret"));
        assert!(!debug_str.contains("redis-pass"));
        assert!(!debug_str.contains("top-secret-key"));
        assert!(!debug_str.contains("super-secret-seat-signing-key-value"));
        assert!(!debug_str.contains("super-secret-daily-hmac-signing-key-value"));
        assert!(!debug_str.contains("glitchtip.example"));
        assert_eq!(ok.admin_subs, vec!["sub-1", "sub-2"]);
        assert_eq!(ok.telegram_bot_id.as_deref(), Some("bot-123"));
        Ok(())
    }

    #[test]
    fn requires_seat_token_secret_in_production() {
        let missing = AppConfig::from_lookup(map_lookup(&[
            ("APP_ENV", "production"),
            ("PUBLIC_ORIGIN", "https://games.nvclab.com"),
            ("DATABASE_URL", "postgresql://user:pass@db:5432/gamehub"),
            ("VALKEY_URL", "redis://valkey:6379"),
            ("IDWICK_ISSUER", "https://id.nvclab.com"),
            ("IDWICK_AUDIENCE", "gamehub"),
        ]));
        assert!(matches!(
            missing,
            Err(ConfigError::Missing("SEAT_TOKEN_SECRET"))
        ));

        let too_short = AppConfig::from_lookup(map_lookup(&[
            ("APP_ENV", "production"),
            ("PUBLIC_ORIGIN", "https://games.nvclab.com"),
            ("DATABASE_URL", "postgresql://user:pass@db:5432/gamehub"),
            ("VALKEY_URL", "redis://valkey:6379"),
            ("IDWICK_ISSUER", "https://id.nvclab.com"),
            ("IDWICK_AUDIENCE", "gamehub"),
            ("SEAT_TOKEN_SECRET", "short"),
        ]));
        assert!(matches!(
            too_short,
            Err(ConfigError::InvalidValue {
                var: "SEAT_TOKEN_SECRET",
                ..
            })
        ));
    }

    #[test]
    fn requires_daily_secret_in_production() {
        let missing = AppConfig::from_lookup(map_lookup(&[
            ("APP_ENV", "production"),
            ("PUBLIC_ORIGIN", "https://games.nvclab.com"),
            ("DATABASE_URL", "postgresql://user:pass@db:5432/gamehub"),
            ("VALKEY_URL", "redis://valkey:6379"),
            ("IDWICK_ISSUER", "https://id.nvclab.com"),
            ("IDWICK_AUDIENCE", "gamehub"),
            (
                "SEAT_TOKEN_SECRET",
                "a-valid-32-plus-char-seat-token-signing-secret",
            ),
        ]));
        assert!(matches!(missing, Err(ConfigError::Missing("DAILY_SECRET"))));

        let too_short = AppConfig::from_lookup(map_lookup(&[
            ("APP_ENV", "production"),
            ("PUBLIC_ORIGIN", "https://games.nvclab.com"),
            ("DATABASE_URL", "postgresql://user:pass@db:5432/gamehub"),
            ("VALKEY_URL", "redis://valkey:6379"),
            ("IDWICK_ISSUER", "https://id.nvclab.com"),
            ("IDWICK_AUDIENCE", "gamehub"),
            (
                "SEAT_TOKEN_SECRET",
                "a-valid-32-plus-char-seat-token-signing-secret",
            ),
            ("DAILY_SECRET", "too-short"),
        ]));
        assert!(matches!(
            too_short,
            Err(ConfigError::InvalidValue {
                var: "DAILY_SECRET",
                ..
            })
        ));
    }

    #[test]
    fn prefers_glitchtip_dsn_v2_and_parses_games_dir_and_kms_config()
    -> Result<(), Box<dyn std::error::Error>> {
        let cfg = AppConfig::from_lookup(map_lookup(&[
            ("DATABASE_URL", "postgres://u:p@localhost:5432/gamehub"),
            ("VALKEY_URL", "redis://localhost:6379"),
            ("GAMES_DIR", "/app/custom-games"),
            ("GLITCHTIP_DSN", "https://legacy@glitchtip.example/1"),
            ("GLITCHTIP_DSN_V2", "https://v2@glitchtip.example/2"),
            ("INFISICAL_API_URL", "https://infisical.nvclab.com/"),
            ("INFISICAL_KMS_KEY_ID", "kms-key-01"),
            ("INFISICAL_KMS_TOKEN", "kms-secret-token-value"),
        ]))?;

        assert_eq!(cfg.games_dir, PathBuf::from("/app/custom-games"));
        assert_eq!(
            cfg.glitchtip_dsn.as_deref(),
            Some("https://v2@glitchtip.example/2")
        );
        let kms = cfg
            .infisical_kms_config()
            .ok_or("expected KMS config to be present")?;
        assert_eq!(kms.api_url, "https://infisical.nvclab.com");
        assert_eq!(kms.key_id, "kms-key-01");

        let debug_str = format!("{cfg:?} {kms:?}");
        assert!(!debug_str.contains("kms-secret-token-value"));
        assert!(!debug_str.contains("glitchtip.example"));

        let fallback = AppConfig::from_lookup(map_lookup(&[
            ("DATABASE_URL", "postgres://u:p@localhost:5432/gamehub"),
            ("VALKEY_URL", "redis://localhost:6379"),
            ("GLITCHTIP_DSN", "https://legacy@glitchtip.example/1"),
        ]))?;
        assert_eq!(fallback.games_dir, PathBuf::from("games"));
        assert_eq!(
            fallback.glitchtip_dsn.as_deref(),
            Some("https://legacy@glitchtip.example/1")
        );
        assert!(fallback.infisical_kms_config().is_none());

        let bad_kms_url = AppConfig::from_lookup(map_lookup(&[
            ("DATABASE_URL", "postgres://u:p@localhost:5432/gamehub"),
            ("VALKEY_URL", "redis://localhost:6379"),
            ("INFISICAL_API_URL", "ftp://invalid.local"),
        ]));
        assert!(matches!(
            bad_kms_url,
            Err(ConfigError::InvalidValue {
                var: "INFISICAL_API_URL",
                ..
            })
        ));
        Ok(())
    }
}
