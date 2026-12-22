pub mod repo;
pub mod tokens;

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use axum::extract::FromRequestParts;
use chrono::{DateTime, Utc};
use fred::clients::Client as ValkeyClient;
use http::HeaderMap;
use http::header::AUTHORIZATION;
use http::request::Parts;
use idwick_sdk::{
    IdwickClaims, IdwickClient, IdwickError, SecretString, UserInfoResponse, UserProfile,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models::{UserRecord, UserRole};
use crate::core::state::AppState;

pub use repo::{PgUserRepository, ValkeyWsTicketStore, merge_profile_json};
pub use tokens::{generate_ws_ticket, issue_tma_session_token, verify_tma_session_token};

/// Optional guest correlation header for `OptionalAuth` requests without a Bearer token.
pub const GUEST_ID_HEADER: &str = "x-guest-id";

/// Valkey key prefix for one-time WebSocket tickets (`ws:ticket:{ticket}`).
pub const WS_TICKET_KEY_PREFIX: &str = "ws:ticket:";

/// Default TTL for one-time WebSocket tickets (15 seconds).
pub const WS_TICKET_TTL_SECS: u64 = 15;

/// Default TTL for Telegram Mini App API session tokens (1 hour).
pub const TMA_SESSION_TTL_SECS: u64 = 3600;

/// Minimum allowed TTL when deriving a TMA session token from upstream expiry.
pub const TMA_SESSION_MIN_TTL_SECS: u64 = 60;

/// Maximum allowed TTL for a TMA session token (24 hours).
pub const TMA_SESSION_MAX_TTL_SECS: u64 = 86_400;

/// Maximum allowed JSON object nesting depth for `profile_json` merges.
pub const MAX_PROFILE_JSON_DEPTH: usize = 8;

const MAX_GUEST_ID_LEN: usize = 64;

/// Boxed future alias for dyn-compatible async authentication services.
pub type AuthFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Normalized identity extracted from a verified `idwick` OIDC JWT or TMA session token.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct VerifiedIdentity {
    pub sub: String,
    pub username: Option<String>,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    pub locale: Option<String>,
    pub zoneinfo: Option<String>,
    pub roles: Vec<String>,
}

impl VerifiedIdentity {
    /// Converts verified `idwick` OIDC JWT [`IdwickClaims`] into a [`VerifiedIdentity`].
    pub fn from_idwick_claims(claims: IdwickClaims) -> Self {
        let mut roles = claims.roles;
        if let Some(single_role) = claims.role
            && !single_role.trim().is_empty()
        {
            roles.push(single_role);
        }
        for key in ["client_roles", "user_client_roles"] {
            if let Some(Value::Array(items)) = claims.extra.get(key) {
                for item in items.iter().filter_map(Value::as_str) {
                    if !item.trim().is_empty() {
                        roles.push(item.to_owned());
                    }
                }
            }
        }

        Self {
            sub: claims.sub,
            username: clean_optional_string(claims.preferred_username),
            display_name: clean_optional_string(claims.name),
            avatar_url: clean_optional_string(claims.picture),
            locale: clean_optional_string(claims.locale),
            zoneinfo: clean_optional_string(claims.zoneinfo),
            roles,
        }
    }

    /// Fills any missing profile fields and RBAC roles from an `idwick` `/oauth/userinfo` response.
    pub fn merge_userinfo(&mut self, info: UserInfoResponse) {
        if self.username.is_none() {
            self.username = clean_optional_string(info.preferred_username);
        }
        if self.display_name.is_none() {
            self.display_name = clean_optional_string(info.name);
        }
        if self.avatar_url.is_none() {
            self.avatar_url = clean_optional_string(info.picture);
        }
        if self.locale.is_none() {
            self.locale = clean_optional_string(info.locale);
        }
        if self.zoneinfo.is_none() {
            self.zoneinfo = clean_optional_string(info.zoneinfo);
        }
        for role in info.roles {
            let trimmed = role.trim();
            if !trimmed.is_empty() && !self.roles.iter().any(|existing| existing == trimmed) {
                self.roles.push(trimmed.to_owned());
            }
        }
        if let Some(single_role) = info.role {
            let trimmed = single_role.trim();
            if !trimmed.is_empty() && !self.roles.iter().any(|existing| existing == trimmed) {
                self.roles.push(trimmed.to_owned());
            }
        }
        for key in ["client_roles", "user_client_roles"] {
            if let Some(Value::Array(items)) = info.extra.get(key) {
                for item in items.iter().filter_map(Value::as_str) {
                    let trimmed = item.trim();
                    if !trimmed.is_empty() && !self.roles.iter().any(|existing| existing == trimmed)
                    {
                        self.roles.push(trimmed.to_owned());
                    }
                }
            }
        }
    }

    /// Converts an `idwick` [`UserProfile`] returned by `exchange_telegram_miniapp` into a [`VerifiedIdentity`].
    pub fn from_user_profile(profile: UserProfile) -> Self {
        let mut roles = Vec::new();
        if !profile.role.trim().is_empty() {
            roles.push(profile.role);
        }

        Self {
            sub: profile.id.to_string(),
            username: clean_optional_string(profile.username),
            display_name: clean_optional_string(profile.display_name),
            avatar_url: clean_optional_string(profile.avatar_url),
            locale: clean_optional_string(profile.locale),
            zoneinfo: clean_optional_string(profile.zoneinfo),
            roles,
        }
    }
}

/// Output of exchanging Telegram Mini App `initData` with `idwick`.
#[derive(Debug, Clone)]
pub struct TmaExchangeResult {
    pub identity: VerifiedIdentity,
    pub session_expires_at: Option<DateTime<Utc>>,
}

/// Verifies upstream OIDC Bearer JWTs into a [`VerifiedIdentity`].
pub trait TokenVerifier: Send + Sync {
    fn verify_access_token<'a>(&'a self, token: &'a str) -> AuthFuture<'a, VerifiedIdentity>;
}

/// Persistence abstraction for local `users` projection and profile updates.
pub trait UserRepository: Send + Sync {
    fn upsert_from_identity<'a>(
        &'a self,
        identity: &'a VerifiedIdentity,
        resolved_role: UserRole,
    ) -> AuthFuture<'a, UserRecord>;

    fn find_by_id(&self, user_id: Uuid) -> AuthFuture<'_, Option<UserRecord>>;

    fn patch_profile_json(&self, user_id: Uuid, patch: Value) -> AuthFuture<'_, UserRecord>;
}

/// One-time WebSocket ticket store supporting TTL storage and atomic `GETDEL` consumption.
pub trait WsTicketStore: Send + Sync {
    fn store_ticket<'a>(
        &'a self,
        ticket: &'a str,
        user_id: Uuid,
        ttl_secs: u64,
    ) -> AuthFuture<'a, ()>;

    fn consume_ticket<'a>(&'a self, ticket: &'a str) -> AuthFuture<'a, Option<Uuid>>;
}

/// Exchanges Telegram Mini App `initData` with `idwick`.
pub trait TmaExchanger: Send + Sync {
    fn exchange_init_data<'a>(
        &'a self,
        bot_id: &'a str,
        init_data: &'a SecretString,
    ) -> AuthFuture<'a, TmaExchangeResult>;
}

/// Bundled auth dependencies stored on [`AppState`].
#[derive(Clone)]
pub struct AuthServices {
    pub token_verifier: Arc<dyn TokenVerifier>,
    pub user_repo: Arc<dyn UserRepository>,
    pub ws_ticket_store: Arc<dyn WsTicketStore>,
    pub tma_exchanger: Arc<dyn TmaExchanger>,
}

impl AuthServices {
    /// Builds production [`AuthServices`] wired to `PostgreSQL` 18, `Valkey` 9, and `idwick-sdk`.
    pub fn live(pg: PgPool, valkey: ValkeyClient, idwick: IdwickClient) -> Self {
        Self {
            token_verifier: Arc::new(IdwickTokenVerifier::new(idwick.clone())),
            user_repo: Arc::new(PgUserRepository::new(pg)),
            ws_ticket_store: Arc::new(ValkeyWsTicketStore::new(valkey)),
            tma_exchanger: Arc::new(IdwickTmaExchanger::new(idwick)),
        }
    }
}

/// Production [`TokenVerifier`] backed by `idwick-sdk` 0.6.0.
#[derive(Clone)]
pub struct IdwickTokenVerifier {
    client: IdwickClient,
}

impl IdwickTokenVerifier {
    pub const fn new(client: IdwickClient) -> Self {
        Self { client }
    }
}

impl TokenVerifier for IdwickTokenVerifier {
    fn verify_access_token<'a>(&'a self, token: &'a str) -> AuthFuture<'a, VerifiedIdentity> {
        Box::pin(async move {
            match self.client.verify_access_token(token).await {
                Ok(claims) => {
                    let mut identity = VerifiedIdentity::from_idwick_claims(claims);
                    if identity.username.is_none()
                        || identity.display_name.is_none()
                        || identity.locale.is_none()
                        || identity.roles.is_empty()
                    {
                        let secret_token = SecretString::from(token.to_owned());
                        match self.client.userinfo(&secret_token).await {
                            Ok(info) => identity.merge_userinfo(info),
                            Err(err) => {
                                tracing::debug!(
                                    error = %err,
                                    "optional idwick userinfo enrichment failed; continuing with JWT claims"
                                );
                            }
                        }
                    }
                    Ok(identity)
                }
                Err(IdwickError::JwksFetch(err)) => {
                    tracing::warn!(error = %err, "idwick JWKS fetch failed");
                    Err(AppError::service_unavailable(
                        "Identity provider JWKS temporarily unavailable",
                    ))
                }
                Err(IdwickError::TokenExpired) => {
                    Err(AppError::unauthorized("Access token has expired"))
                }
                Err(err) => {
                    tracing::debug!(error = %err, "idwick access token verification failed");
                    Err(AppError::unauthorized("Invalid access token"))
                }
            }
        })
    }
}

/// Production [`TmaExchanger`] calling `IdwickClient::exchange_telegram_miniapp`.
#[derive(Clone)]
pub struct IdwickTmaExchanger {
    client: IdwickClient,
}

impl IdwickTmaExchanger {
    pub const fn new(client: IdwickClient) -> Self {
        Self { client }
    }
}

impl TmaExchanger for IdwickTmaExchanger {
    fn exchange_init_data<'a>(
        &'a self,
        bot_id: &'a str,
        init_data: &'a SecretString,
    ) -> AuthFuture<'a, TmaExchangeResult> {
        Box::pin(async move {
            match self
                .client
                .exchange_telegram_miniapp(bot_id, init_data)
                .await
            {
                Ok(resp) => {
                    let session_expires_at = DateTime::parse_from_rfc3339(&resp.session_expires_at)
                        .ok()
                        .map(|dt| dt.with_timezone(&Utc));
                    Ok(TmaExchangeResult {
                        identity: VerifiedIdentity::from_user_profile(resp.user),
                        session_expires_at,
                    })
                }
                Err(IdwickError::MissingCredential(cred)) => {
                    tracing::error!(credential = cred, "idwick TMA exchange missing credential");
                    Err(AppError::service_unavailable(
                        "Telegram Mini App authentication is not configured",
                    ))
                }
                Err(IdwickError::Config(reason)) => {
                    tracing::error!(reason = %reason, "idwick TMA exchange configuration error");
                    Err(AppError::service_unavailable(
                        "Telegram Mini App authentication is not configured",
                    ))
                }
                Err(IdwickError::Api {
                    status,
                    code,
                    message,
                }) if matches!(status, 400 | 401 | 403) => {
                    tracing::debug!(
                        status,
                        code = ?code,
                        message = %message,
                        "idwick rejected Telegram Mini App initData"
                    );
                    Err(AppError::unauthorized(
                        "Invalid or expired Telegram Mini App initData",
                    ))
                }
                Err(err) => {
                    tracing::warn!(error = %err, "idwick TMA exchange failed");
                    Err(AppError::service_unavailable(
                        "Authentication service temporarily unavailable",
                    ))
                }
            }
        })
    }
}

/// Resolves the canonical platform [`UserRole`] from per-client RBAC claims and `ADMIN_SUBS` fallback.
pub fn resolve_role(identity: &VerifiedIdentity, admin_subs: &[String]) -> UserRole {
    if admin_subs.iter().any(|sub| sub == &identity.sub) {
        return UserRole::Admin;
    }

    let mut is_moderator = false;
    for raw_role in &identity.roles {
        match raw_role.trim().to_ascii_lowercase().as_str() {
            "gamehub:admin" | "admin" => return UserRole::Admin,
            "gamehub:moderator" | "moderator" => is_moderator = true,
            _ => {}
        }
    }

    if is_moderator {
        UserRole::Moderator
    } else {
        UserRole::User
    }
}

/// Enforces account ban sanctions (`is_banned` with permanent or future `banned_until`).
pub fn ensure_user_not_banned(user: &UserRecord, now: DateTime<Utc>) -> Result<(), AppError> {
    if user.is_banned && user.banned_until.is_none_or(|until| until > now) {
        let details = match user.banned_until {
            Some(until) => json!({ "banned_until": until.to_rfc3339() }),
            None => json!({ "permanent": true }),
        };
        return Err(AppError::user_banned("Account is banned").with_details(details));
    }
    Ok(())
}

/// Authenticated platform user extracted from `Authorization: Bearer <token>`.
#[derive(Debug, Clone)]
pub struct AuthUser(pub UserRecord);

/// Principal for routes accessible by both authenticated users and anonymous guests.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthPrincipal {
    User(Box<UserRecord>),
    Guest { guest_id: Option<String> },
}

/// Optional authentication extractor supporting both Bearer tokens and anonymous guests.
#[derive(Debug, Clone)]
pub struct OptionalAuth(pub AuthPrincipal);

/// RBAC extractor requiring `Moderator` or `Admin` role.
#[derive(Debug, Clone)]
pub struct ModeratorUser(pub UserRecord);

/// RBAC extractor requiring `Admin` role.
#[derive(Debug, Clone)]
pub struct AdminUser(pub UserRecord);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if let Some(existing) = parts.extensions.get::<AuthUser>() {
            return Ok(existing.clone());
        }

        let token = extract_bearer_token(&parts.headers)
            .ok_or_else(|| AppError::unauthorized("Missing or malformed Bearer token"))?;
        let user = authenticate_bearer_token(state, token).await?;
        let auth_user = Self(user);
        parts.extensions.insert(auth_user.clone());
        Ok(auth_user)
    }
}

impl FromRequestParts<AppState> for OptionalAuth {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if parts.headers.contains_key(AUTHORIZATION) {
            let AuthUser(user) = AuthUser::from_request_parts(parts, state).await?;
            return Ok(Self(AuthPrincipal::User(Box::new(user))));
        }

        let guest_id = extract_guest_id(&parts.headers);
        Ok(Self(AuthPrincipal::Guest { guest_id }))
    }
}

impl FromRequestParts<AppState> for ModeratorUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let AuthUser(user) = AuthUser::from_request_parts(parts, state).await?;
        if matches!(user.role, UserRole::Moderator | UserRole::Admin) {
            Ok(Self(user))
        } else {
            Err(AppError::forbidden("Moderator privileges required"))
        }
    }
}

impl FromRequestParts<AppState> for AdminUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let AuthUser(user) = AuthUser::from_request_parts(parts, state).await?;
        if user.role == UserRole::Admin {
            Ok(Self(user))
        } else {
            Err(AppError::forbidden("Administrator privileges required"))
        }
    }
}

async fn authenticate_bearer_token(state: &AppState, token: &str) -> Result<UserRecord, AppError> {
    let identity = if token.starts_with(tokens::TMA_TOKEN_PREFIX) {
        verify_tma_session_token(token, &state.config.seat_token_secret)?
    } else {
        state.auth.token_verifier.verify_access_token(token).await?
    };

    let role = resolve_role(&identity, &state.config.admin_subs);
    let user = state
        .auth
        .user_repo
        .upsert_from_identity(&identity, role)
        .await?;
    ensure_user_not_banned(&user, Utc::now())?;
    Ok(user)
}

fn extract_bearer_token(headers: &HeaderMap) -> Option<&str> {
    let raw = headers.get(AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = raw.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") {
        return None;
    }
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed)
}

fn extract_guest_id(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(GUEST_ID_HEADER)?.to_str().ok()?.trim();
    if raw.is_empty() || raw.len() > MAX_GUEST_ID_LEN {
        return None;
    }
    Some(raw.to_owned())
}

pub(crate) fn clean_optional_string(value: Option<String>) -> Option<String> {
    value.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_identity(roles: &[&str]) -> VerifiedIdentity {
        VerifiedIdentity {
            sub: "sub-test-123".to_owned(),
            username: Some("Arcade_Player".to_owned()),
            display_name: Some("Arcade Player".to_owned()),
            avatar_url: Some("https://cdn.example/avatar.png".to_owned()),
            locale: Some("ru-RU".to_owned()),
            zoneinfo: Some("Europe/Moscow".to_owned()),
            roles: roles.iter().map(|r| (*r).to_owned()).collect(),
        }
    }

    #[test]
    fn resolves_rbac_roles_from_client_claims_and_admin_subs_fallback() {
        assert_eq!(resolve_role(&sample_identity(&[]), &[]), UserRole::User);
        assert_eq!(
            resolve_role(&sample_identity(&["gamehub:moderator"]), &[]),
            UserRole::Moderator
        );
        assert_eq!(
            resolve_role(&sample_identity(&["moderator"]), &[]),
            UserRole::Moderator
        );
        assert_eq!(
            resolve_role(
                &sample_identity(&["gamehub:moderator", "gamehub:admin"]),
                &[]
            ),
            UserRole::Admin
        );
        assert_eq!(
            resolve_role(&sample_identity(&[]), &["sub-test-123".to_owned()]),
            UserRole::Admin
        );
    }
}
