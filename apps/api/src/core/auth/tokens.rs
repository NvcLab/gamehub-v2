use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::Utc;
use hmac::{Hmac, KeyInit, Mac};
use idwick_sdk::SecretString;
use secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::core::auth::{VerifiedIdentity, clean_optional_string};
use crate::core::error::AppError;

/// Prefix distinguishing locally-signed TMA session tokens from upstream OIDC JWTs.
pub(crate) const TMA_TOKEN_PREFIX: &str = "tma.";

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct TmaSessionClaims {
    sub: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    display_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    avatar_url: Option<String>,
    #[serde(default)]
    roles: Vec<String>,
    iat: i64,
    exp: i64,
}

/// Signs a locally-verified `HMAC-SHA256` Telegram Mini App Bearer session token.
pub fn issue_tma_session_token(
    identity: &VerifiedIdentity,
    secret: &SecretString,
    ttl_secs: u64,
) -> Result<String, AppError> {
    let now = Utc::now().timestamp();
    let ttl_i64 = i64::try_from(ttl_secs).unwrap_or(3600).max(1);
    let claims = TmaSessionClaims {
        sub: identity.sub.clone(),
        username: identity.username.clone(),
        display_name: identity.display_name.clone(),
        avatar_url: identity.avatar_url.clone(),
        roles: identity.roles.clone(),
        iat: now,
        exp: now.saturating_add(ttl_i64),
    };

    let payload_bytes = serde_json::to_vec(&claims).map_err(|err| {
        tracing::error!(error = %err, "failed to serialize TMA session claims");
        AppError::internal("Failed to issue session token")
    })?;
    let payload_b64 = URL_SAFE_NO_PAD.encode(&payload_bytes);
    let signing_input = format!("{TMA_TOKEN_PREFIX}{payload_b64}");

    let mut mac = HmacSha256::new_from_slice(secret.expose_secret().as_bytes()).map_err(|err| {
        tracing::error!(error = %err, "failed to initialize HMAC-SHA256 for TMA token");
        AppError::internal("Failed to issue session token")
    })?;
    mac.update(signing_input.as_bytes());
    let sig_b64 = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());

    Ok(format!("{signing_input}.{sig_b64}"))
}

/// Verifies a locally-signed `HMAC-SHA256` Telegram Mini App session token using constant-time MAC check.
pub fn verify_tma_session_token(
    token: &str,
    secret: &SecretString,
) -> Result<VerifiedIdentity, AppError> {
    let Some(rest) = token.strip_prefix(TMA_TOKEN_PREFIX) else {
        return Err(AppError::unauthorized("Invalid session token"));
    };
    let Some((payload_b64, sig_b64)) = rest.split_once('.') else {
        return Err(AppError::unauthorized("Malformed session token"));
    };
    if payload_b64.is_empty() || sig_b64.is_empty() || sig_b64.contains('.') {
        return Err(AppError::unauthorized("Malformed session token"));
    }

    let sig_bytes = URL_SAFE_NO_PAD
        .decode(sig_b64)
        .map_err(|_| AppError::unauthorized("Invalid session token signature"))?;

    let signing_input = format!("{TMA_TOKEN_PREFIX}{payload_b64}");
    let mut mac = HmacSha256::new_from_slice(secret.expose_secret().as_bytes()).map_err(|err| {
        tracing::error!(error = %err, "failed to initialize HMAC-SHA256 verifier");
        AppError::internal("Failed to verify session token")
    })?;
    mac.update(signing_input.as_bytes());
    mac.verify_slice(&sig_bytes)
        .map_err(|_| AppError::unauthorized("Invalid session token signature"))?;

    let payload_bytes = URL_SAFE_NO_PAD
        .decode(payload_b64)
        .map_err(|_| AppError::unauthorized("Malformed session token payload"))?;
    let claims: TmaSessionClaims = serde_json::from_slice(&payload_bytes)
        .map_err(|_| AppError::unauthorized("Malformed session token payload"))?;

    if claims.sub.trim().is_empty() {
        return Err(AppError::unauthorized("Invalid session token subject"));
    }
    if claims.exp <= Utc::now().timestamp() {
        return Err(AppError::unauthorized("Session token has expired"));
    }

    Ok(VerifiedIdentity {
        sub: claims.sub,
        username: clean_optional_string(claims.username),
        display_name: clean_optional_string(claims.display_name),
        avatar_url: clean_optional_string(claims.avatar_url),
        locale: None,
        zoneinfo: None,
        roles: claims.roles,
    })
}

/// Generates a 32-byte `CSPRNG` `base64url` WebSocket ticket.
pub fn generate_ws_ticket() -> Result<String, AppError> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|err| {
        tracing::error!(error = %err, "CSPRNG failure while generating ws ticket");
        AppError::internal("Failed to generate WebSocket ticket")
    })?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

#[cfg(test)]
mod tests {
    use chrono::Duration;

    use super::*;

    fn sample_identity(roles: &[&str]) -> VerifiedIdentity {
        VerifiedIdentity {
            sub: "sub-test-123".to_owned(),
            username: Some("Arcade_Player".to_owned()),
            display_name: Some("Arcade Player".to_owned()),
            avatar_url: Some("https://cdn.example/avatar.png".to_owned()),
            locale: None,
            zoneinfo: None,
            roles: roles.iter().map(|r| (*r).to_owned()).collect(),
        }
    }

    #[test]
    fn issues_and_verifies_tma_session_tokens_and_rejects_tampering()
    -> Result<(), Box<dyn std::error::Error>> {
        let secret = SecretString::from("test-tma-signing-secret-32-bytes-long".to_owned());
        let other_secret = SecretString::from("different-tma-signing-secret-value".to_owned());
        let identity = sample_identity(&["gamehub:moderator"]);

        let token = issue_tma_session_token(&identity, &secret, 600)?;
        assert!(token.starts_with("tma."));

        let verified = verify_tma_session_token(&token, &secret)?;
        assert_eq!(verified, identity);

        assert!(verify_tma_session_token(&token, &other_secret).is_err());

        let tampered = format!("{token}x");
        assert!(verify_tma_session_token(&tampered, &secret).is_err());
        Ok(())
    }

    #[test]
    fn rejects_expired_tma_session_token() -> Result<(), Box<dyn std::error::Error>> {
        let secret = SecretString::from("test-tma-signing-secret-32-bytes-long".to_owned());
        let expired_claims = TmaSessionClaims {
            sub: "sub-expired".to_owned(),
            username: Some("expired".to_owned()),
            display_name: None,
            avatar_url: None,
            roles: Vec::new(),
            iat: (Utc::now() - Duration::hours(2)).timestamp(),
            exp: (Utc::now() - Duration::minutes(1)).timestamp(),
        };
        let payload_b64 = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&expired_claims)?);
        let signing_input = format!("{TMA_TOKEN_PREFIX}{payload_b64}");
        let mut mac = HmacSha256::new_from_slice(secret.expose_secret().as_bytes())?;
        mac.update(signing_input.as_bytes());
        let sig_b64 = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
        let token = format!("{signing_input}.{sig_b64}");

        let err = verify_tma_session_token(&token, &secret);
        assert!(matches!(err, Err(app_err) if app_err.code() == "unauthorized"));
        Ok(())
    }
}
