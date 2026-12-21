use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use idwick_sdk::SecretString;
use secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};

use crate::core::config::{AppConfig, InfisicalKmsConfig};
use crate::core::error::AppError;

const KMS_HTTP_TIMEOUT: Duration = Duration::from_secs(10);

/// Boxed future alias for dyn-compatible async KMS encryption/decryption operations.
pub type KmsFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Abstraction for encrypting and decrypting sensitive fields (e.g., notification tokens) via KMS.
pub trait KmsCipher: Send + Sync {
    /// Encrypts raw `plaintext` bytes into an opaque KMS ciphertext string.
    fn encrypt<'a>(&'a self, plaintext: &'a [u8]) -> KmsFuture<'a, String>;

    /// Decrypts a KMS `ciphertext` string back into raw plaintext bytes.
    fn decrypt<'a>(&'a self, ciphertext: &'a str) -> KmsFuture<'a, Vec<u8>>;
}

/// Fail-closed [`KmsCipher`] used when Infisical KMS environment variables are not configured.
#[derive(Debug, Clone, Copy, Default)]
pub struct DisabledKmsCipher;

impl KmsCipher for DisabledKmsCipher {
    fn encrypt<'a>(&'a self, _plaintext: &'a [u8]) -> KmsFuture<'a, String> {
        Box::pin(async {
            Err(AppError::service_unavailable(
                "Infisical KMS is not configured",
            ))
        })
    }

    fn decrypt<'a>(&'a self, _ciphertext: &'a str) -> KmsFuture<'a, Vec<u8>> {
        Box::pin(async {
            Err(AppError::service_unavailable(
                "Infisical KMS is not configured",
            ))
        })
    }
}

/// Production [`KmsCipher`] calling Infisical KMS `/api/v1/kms/keys/{key_id}/encrypt` and `/decrypt`.
#[derive(Clone)]
pub struct InfisicalKmsCipher {
    http: reqwest::Client,
    api_url: String,
    key_id: String,
    token: SecretString,
}

impl fmt::Debug for InfisicalKmsCipher {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InfisicalKmsCipher")
            .field("api_url", &self.api_url)
            .field("key_id", &self.key_id)
            .field("token", &"[REDACTED]")
            .finish_non_exhaustive()
    }
}

#[derive(Serialize)]
struct KmsEncryptRequest {
    plaintext: String,
}

#[derive(Deserialize)]
struct KmsEncryptResponse {
    ciphertext: String,
}

#[derive(Serialize)]
struct KmsDecryptRequest<'a> {
    ciphertext: &'a str,
}

#[derive(Deserialize)]
struct KmsDecryptResponse {
    plaintext: String,
}

impl InfisicalKmsCipher {
    /// Builds a new [`InfisicalKmsCipher`] with a dedicated timeout-bounded HTTP client.
    pub fn new(config: InfisicalKmsConfig) -> Result<Self, AppError> {
        let http = reqwest::Client::builder()
            .timeout(KMS_HTTP_TIMEOUT)
            .build()
            .map_err(|err| {
                tracing::error!(error = %err, "failed to build HTTP client for Infisical KMS");
                AppError::internal("Failed to initialize KMS client")
            })?;

        Ok(Self {
            http,
            api_url: config.api_url.trim_end_matches('/').to_owned(),
            key_id: config.key_id,
            token: config.token,
        })
    }

    fn encrypt_url(&self) -> String {
        format!("{}/api/v1/kms/keys/{}/encrypt", self.api_url, self.key_id)
    }

    fn decrypt_url(&self) -> String {
        format!("{}/api/v1/kms/keys/{}/decrypt", self.api_url, self.key_id)
    }
}

impl KmsCipher for InfisicalKmsCipher {
    fn encrypt<'a>(&'a self, plaintext: &'a [u8]) -> KmsFuture<'a, String> {
        let encoded = BASE64_STANDARD.encode(plaintext);
        let url = self.encrypt_url();
        Box::pin(async move {
            let response = self
                .http
                .post(&url)
                .bearer_auth(self.token.expose_secret())
                .json(&KmsEncryptRequest { plaintext: encoded })
                .send()
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "Infisical KMS encrypt request failed");
                    AppError::service_unavailable("KMS encryption service unavailable")
                })?;

            let status = response.status();
            if !status.is_success() {
                tracing::error!(status = %status, "Infisical KMS encrypt returned non-success status");
                return Err(AppError::service_unavailable(
                    "KMS encryption request rejected",
                ));
            }

            let parsed: KmsEncryptResponse = response.json().await.map_err(|err| {
                tracing::error!(error = %err, "invalid JSON returned by Infisical KMS encrypt");
                AppError::internal("Invalid response from KMS encryption service")
            })?;

            if parsed.ciphertext.trim().is_empty() {
                return Err(AppError::internal(
                    "KMS encryption service returned empty ciphertext",
                ));
            }

            Ok(parsed.ciphertext)
        })
    }

    fn decrypt<'a>(&'a self, ciphertext: &'a str) -> KmsFuture<'a, Vec<u8>> {
        let ciphertext = ciphertext.to_owned();
        let url = self.decrypt_url();
        Box::pin(async move {
            let response = self
                .http
                .post(&url)
                .bearer_auth(self.token.expose_secret())
                .json(&KmsDecryptRequest {
                    ciphertext: &ciphertext,
                })
                .send()
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "Infisical KMS decrypt request failed");
                    AppError::service_unavailable("KMS decryption service unavailable")
                })?;

            let status = response.status();
            if !status.is_success() {
                tracing::error!(status = %status, "Infisical KMS decrypt returned non-success status");
                return Err(AppError::service_unavailable(
                    "KMS decryption request rejected",
                ));
            }

            let parsed: KmsDecryptResponse = response.json().await.map_err(|err| {
                tracing::error!(error = %err, "invalid JSON returned by Infisical KMS decrypt");
                AppError::internal("Invalid response from KMS decryption service")
            })?;

            BASE64_STANDARD.decode(parsed.plaintext.trim()).map_err(|err| {
                tracing::error!(error = %err, "Infisical KMS decrypt returned invalid base64 plaintext");
                AppError::internal("Invalid plaintext payload from KMS decryption service")
            })
        })
    }
}

/// Builds the active [`KmsCipher`] from [`AppConfig`], falling back to [`DisabledKmsCipher`]
/// when KMS settings are omitted.
pub fn build_kms_cipher(config: &AppConfig) -> Arc<dyn KmsCipher> {
    if let Some(kms_cfg) = config.infisical_kms_config() {
        match InfisicalKmsCipher::new(kms_cfg) {
            Ok(cipher) => return Arc::new(cipher),
            Err(err) => {
                tracing::error!(
                    error = %err,
                    "failed to initialize InfisicalKmsCipher; falling back to DisabledKmsCipher"
                );
            }
        }
    } else if config.infisical_api_url.is_some()
        || config.infisical_kms_key_id.is_some()
        || config.infisical_kms_token.is_some()
    {
        tracing::warn!(
            "partial Infisical KMS configuration detected; set INFISICAL_API_URL, INFISICAL_KMS_KEY_ID, and INFISICAL_KMS_TOKEN to enable KMS"
        );
    }

    Arc::new(DisabledKmsCipher)
}

#[cfg(test)]
mod tests {
    use std::error::Error;

    use axum::extract::Path as AxumPath;
    use axum::routing::post;
    use axum::{Json, Router};
    use http::{HeaderMap, StatusCode};
    use serde_json::json;

    use super::*;

    #[tokio::test]
    async fn disabled_kms_cipher_returns_explicit_error() {
        let cipher = DisabledKmsCipher;

        let enc = cipher.encrypt(b"secret").await;
        assert!(matches!(
            enc,
            Err(err) if err.status() == StatusCode::SERVICE_UNAVAILABLE
        ));

        let dec = cipher.decrypt("opaque").await;
        assert!(matches!(
            dec,
            Err(err) if err.status() == StatusCode::SERVICE_UNAVAILABLE
        ));
    }

    #[tokio::test]
    async fn infisical_kms_cipher_encrypts_and_decrypts_with_base64_payloads()
    -> Result<(), Box<dyn Error>> {
        let expected_token = "Bearer test-kms-token";

        let app = Router::new()
            .route(
                "/api/v1/kms/keys/{key_id}/encrypt",
                post(
                    move |AxumPath(key_id): AxumPath<String>,
                          headers: HeaderMap,
                          Json(body): Json<serde_json::Value>| async move {
                        let auth = headers
                            .get(http::header::AUTHORIZATION)
                            .and_then(|v| v.to_str().ok());
                        if auth != Some(expected_token) || key_id != "key-123" {
                            return (StatusCode::UNAUTHORIZED, Json(json!({"error": "denied"})));
                        }
                        let plaintext = body
                            .get("plaintext")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or_default();
                        (
                            StatusCode::OK,
                            Json(json!({ "ciphertext": format!("enc:{plaintext}") })),
                        )
                    },
                ),
            )
            .route(
                "/api/v1/kms/keys/{key_id}/decrypt",
                post(
                    move |AxumPath(key_id): AxumPath<String>,
                          headers: HeaderMap,
                          Json(body): Json<serde_json::Value>| async move {
                        let auth = headers
                            .get(http::header::AUTHORIZATION)
                            .and_then(|v| v.to_str().ok());
                        if auth != Some(expected_token) || key_id != "key-123" {
                            return (StatusCode::UNAUTHORIZED, Json(json!({"error": "denied"})));
                        }
                        let ciphertext = body
                            .get("ciphertext")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or_default();
                        let decoded_part = ciphertext.strip_prefix("enc:").unwrap_or_default();
                        (StatusCode::OK, Json(json!({ "plaintext": decoded_part })))
                    },
                ),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let cipher = InfisicalKmsCipher::new(InfisicalKmsConfig {
            api_url: format!("http://{addr}"),
            key_id: "key-123".to_owned(),
            token: SecretString::from("test-kms-token".to_owned()),
        })?;

        assert!(!format!("{cipher:?}").contains("test-kms-token"));

        let secret_bytes = b"push-subscription-auth-token";
        let ciphertext = cipher.encrypt(secret_bytes).await?;
        assert!(ciphertext.starts_with("enc:"));

        let decrypted = cipher.decrypt(&ciphertext).await?;
        assert_eq!(decrypted, secret_bytes);

        let bad_cipher = InfisicalKmsCipher::new(InfisicalKmsConfig {
            api_url: format!("http://{addr}"),
            key_id: "key-123".to_owned(),
            token: SecretString::from("wrong-token".to_owned()),
        })?;
        let rejected = bad_cipher.encrypt(secret_bytes).await;
        assert!(matches!(
            rejected,
            Err(err) if err.status() == StatusCode::SERVICE_UNAVAILABLE
        ));

        server.abort();
        Ok(())
    }
}
