use std::time::Duration;

use clap::Parser;
use thiserror::Error;

const HEALTHCHECK_TIMEOUT: Duration = Duration::from_secs(3);

/// Command-line flags for the `gamehub-api` binary.
#[derive(Debug, Parser)]
#[command(
    name = "gamehub-api",
    version,
    about = "GameHub v2 Axum API server, OpenAPI exporter, and healthcheck runner"
)]
pub struct Cli {
    /// Print `OpenAPI` 3.1 JSON specification to stdout and exit without connecting to external services.
    #[arg(long)]
    pub export_openapi: bool,

    /// Probe the local `/api/v1/health` endpoint and exit 0 on HTTP 200 (for container `HEALTHCHECK`).
    #[arg(long)]
    pub healthcheck: bool,
}

/// Errors produced by `--healthcheck`.
#[derive(Debug, Error)]
pub enum HealthcheckError {
    #[error("failed to construct HTTP client: {0}")]
    ClientBuild(#[from] reqwest::Error),

    #[error("healthcheck endpoint returned non-200 status: {0}")]
    UnhealthyStatus(u16),
}

/// Probes `http://127.0.0.1:{port}/api/v1/health` with a 3-second timeout.
pub async fn run_healthcheck(port: u16) -> Result<(), HealthcheckError> {
    let url = format!("http://127.0.0.1:{port}/api/v1/health");
    run_healthcheck_url(&url).await
}

/// Probes an arbitrary healthcheck URL with a 3-second timeout.
pub async fn run_healthcheck_url(url: &str) -> Result<(), HealthcheckError> {
    let client = reqwest::Client::builder()
        .timeout(HEALTHCHECK_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()?;

    let response = client.get(url).send().await?;
    if response.status() == reqwest::StatusCode::OK {
        Ok(())
    } else {
        Err(HealthcheckError::UnhealthyStatus(
            response.status().as_u16(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use axum::Router;
    use axum::routing::get;
    use http::StatusCode;

    use super::*;

    #[tokio::test]
    async fn healthcheck_succeeds_on_200_and_fails_on_503() -> Result<(), Box<dyn std::error::Error>>
    {
        let app = Router::new()
            .route("/ok", get(|| async { StatusCode::OK }))
            .route(
                "/degraded",
                get(|| async { StatusCode::SERVICE_UNAVAILABLE }),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        run_healthcheck_url(&format!("http://{addr}/ok")).await?;

        let err = run_healthcheck_url(&format!("http://{addr}/degraded")).await;
        assert!(matches!(err, Err(HealthcheckError::UnhealthyStatus(503))));

        server.abort();
        Ok(())
    }
}
