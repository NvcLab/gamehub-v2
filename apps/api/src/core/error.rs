use axum::Json;
use axum::extract::Request;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use utoipa::ToSchema;

/// Canonical header name used for request correlation.
pub const REQUEST_ID_HEADER: &str = "x-request-id";

/// Structured error body returned inside [`ErrorEnvelope`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ErrorBody {
    /// Machine-readable `snake_case` error code (e.g. `not_found`, `validation_failed`).
    pub code: String,
    /// Human-readable error description safe to expose to API callers.
    pub message: String,
    /// Correlation identifier copied from the `x-request-id` header.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// Optional structured metadata for specific error codes (e.g. conflict details).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
}

/// Unified REST API error envelope defined by `docs/API_PROTOCOL.md`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ErrorEnvelope {
    pub error: ErrorBody,
}

impl ErrorEnvelope {
    /// Builds a new [`ErrorEnvelope`].
    pub fn new(
        code: impl Into<String>,
        message: impl Into<String>,
        request_id: Option<String>,
        details: Option<serde_json::Value>,
    ) -> Self {
        Self {
            error: ErrorBody {
                code: code.into(),
                message: message.into(),
                request_id,
                details,
            },
        }
    }
}

/// Marker extension inserted on responses produced from [`AppError`] when `request_id` was not
/// explicitly attached by the handler, allowing middleware to inject `x-request-id`.
#[derive(Debug, Clone)]
struct PendingErrorBody(ErrorBody);

/// Unified application error converted into an HTTP JSON [`ErrorEnvelope`].
#[derive(Debug, Error)]
#[error("{code}: {message}")]
pub struct AppError {
    status: StatusCode,
    code: &'static str,
    message: String,
    request_id: Option<String>,
    details: Option<serde_json::Value>,
}

impl AppError {
    /// Creates an [`AppError`] with explicit HTTP status, machine code, and message.
    pub fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            request_id: None,
            details: None,
        }
    }

    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "unauthorized", message)
    }

    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "forbidden", message)
    }

    pub fn user_banned(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "user_banned", message)
    }

    pub fn server_authoritative_only(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "server_authoritative_only", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", message)
    }

    pub fn save_revision_conflict(details: serde_json::Value) -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "save_revision_conflict",
            "Cloud save has a newer revision from another device",
        )
        .with_details(details)
    }

    pub fn payload_too_large(message: impl Into<String>) -> Self {
        Self::new(StatusCode::PAYLOAD_TOO_LARGE, "payload_too_large", message)
    }

    pub fn validation_failed(message: impl Into<String>) -> Self {
        Self::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "validation_failed",
            message,
        )
    }

    pub fn rate_limited(message: impl Into<String>) -> Self {
        Self::new(StatusCode::TOO_MANY_REQUESTS, "rate_limited", message)
    }

    pub fn service_unavailable(message: impl Into<String>) -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "service_unavailable",
            message,
        )
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "internal_error", message)
    }

    /// Attaches a correlation `request_id`.
    #[must_use]
    pub fn with_request_id(mut self, request_id: impl Into<String>) -> Self {
        self.request_id = Some(request_id.into());
        self
    }

    /// Attaches structured JSON error `details`.
    #[must_use]
    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = Some(details);
        self
    }

    pub const fn status(&self) -> StatusCode {
        self.status
    }

    pub const fn code(&self) -> &'static str {
        self.code
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let body = ErrorBody {
            code: self.code.to_owned(),
            message: self.message,
            request_id: self.request_id,
            details: self.details,
        };
        let needs_request_id = body.request_id.is_none();
        let envelope = ErrorEnvelope {
            error: body.clone(),
        };
        let mut response = (self.status, Json(envelope)).into_response();
        if needs_request_id {
            response.extensions_mut().insert(PendingErrorBody(body));
        }
        response
    }
}

/// Axum middleware that stamps the `x-request-id` header onto JSON [`ErrorEnvelope`] responses
/// generated by [`AppError`].
pub async fn enrich_error_request_id(request: Request, next: Next) -> Response {
    let request_id = request
        .headers()
        .get(REQUEST_ID_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);

    let mut response = next.run(request).await;

    let Some(PendingErrorBody(mut body)) = response.extensions_mut().remove::<PendingErrorBody>()
    else {
        return response;
    };

    let resolved_id = request_id.or_else(|| {
        response
            .headers()
            .get(REQUEST_ID_HEADER)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
    });

    if let Some(id) = resolved_id {
        body.request_id = Some(id);
        let status = response.status();
        let mut rebuilt = (status, Json(ErrorEnvelope { error: body })).into_response();
        for (name, value) in response.headers() {
            if name != http::header::CONTENT_LENGTH && name != http::header::CONTENT_TYPE {
                rebuilt.headers_mut().append(name.clone(), value.clone());
            }
        }
        return rebuilt;
    }

    response
}

#[cfg(test)]
mod tests {
    use http_body_util::BodyExt;

    use super::*;

    #[tokio::test]
    async fn app_error_serializes_canonical_error_envelope()
    -> Result<(), Box<dyn std::error::Error>> {
        let err = AppError::not_found("Resource not found")
            .with_request_id("req-123")
            .with_details(serde_json::json!({ "slug": "snake" }));

        let response = err.into_response();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);

        let bytes = response.into_body().collect().await?.to_bytes();
        let envelope: ErrorEnvelope = serde_json::from_slice(&bytes)?;
        assert_eq!(envelope.error.code, "not_found");
        assert_eq!(envelope.error.message, "Resource not found");
        assert_eq!(envelope.error.request_id.as_deref(), Some("req-123"));
        assert_eq!(
            envelope.error.details,
            Some(serde_json::json!({ "slug": "snake" }))
        );
        Ok(())
    }
}
