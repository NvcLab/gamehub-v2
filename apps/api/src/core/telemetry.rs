use std::borrow::Cow;

use sentry::integrations::tracing::{BreadcrumbLayer, ErrorLayer};
use tracing_subscriber::filter::LevelFilter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer};

use crate::core::config::{AppConfig, AppEnv};

/// Guard holding optional `sentry` (`GlitchTip`) telemetry state until server shutdown.
pub struct TelemetryGuard {
    _sentry: Option<sentry::ClientInitGuard>,
}

/// Initializes structured `tracing` logging (pretty in development, JSON in production)
/// and optional `GlitchTip` error reporting via `sentry` when `GLITCHTIP_DSN_V2` or `GLITCHTIP_DSN` is set.
pub fn init_telemetry(config: &AppConfig) -> TelemetryGuard {
    let sentry_guard = config.glitchtip_dsn.as_deref().map(|dsn| {
        let mut options = sentry::ClientOptions::default();
        options.release = sentry::release_name!();
        options.environment = Some(Cow::Borrowed(config.app_env.as_str()));
        sentry::init((dsn, options))
    });

    let default_filter = match config.app_env {
        AppEnv::Development => "gamehub_api=debug,tower_http=info,sqlx=warn",
        AppEnv::Production => "gamehub_api=info,tower_http=info,sqlx=warn",
    };

    let env_filter =
        EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(default_filter));

    let error_layer = ErrorLayer::new().with_filter(LevelFilter::ERROR);
    let breadcrumb_layer = BreadcrumbLayer::new().with_filter(LevelFilter::INFO);

    match config.app_env {
        AppEnv::Development => {
            let _ = tracing_subscriber::registry()
                .with(env_filter)
                .with(error_layer)
                .with(breadcrumb_layer)
                .with(tracing_subscriber::fmt::layer().pretty())
                .try_init();
        }
        AppEnv::Production => {
            let _ = tracing_subscriber::registry()
                .with(env_filter)
                .with(error_layer)
                .with(breadcrumb_layer)
                .with(
                    tracing_subscriber::fmt::layer()
                        .json()
                        .with_current_span(true)
                        .with_span_list(false),
                )
                .try_init();
        }
    }

    TelemetryGuard {
        _sentry: sentry_guard,
    }
}
