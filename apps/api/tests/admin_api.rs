use std::collections::HashMap;
use std::error::Error;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use chrono::Utc;
use fred::clients::Client as ValkeyClient;
use fred::types::config::Config as ValkeyConfig;
use http::header::{AUTHORIZATION, CONTENT_TYPE};
use http::{Method, Request, StatusCode};
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

use gamehub_api::app::build_router;
use gamehub_api::core::auth::{
    AuthFuture, AuthServices, TmaExchangeResult, TmaExchanger, TokenVerifier, UserRepository,
    VerifiedIdentity, WsTicketStore,
};
use gamehub_api::core::config::AppConfig;
use gamehub_api::core::error::AppError;
use gamehub_api::core::models::{UserRecord, UserRole};
use gamehub_api::core::state::AppState;

struct MapVerifier {
    tokens: Mutex<HashMap<String, VerifiedIdentity>>,
}

impl MapVerifier {
    fn new() -> Self {
        Self {
            tokens: Mutex::new(HashMap::new()),
        }
    }

    fn insert(&self, token: &str, identity: VerifiedIdentity) -> Result<(), String> {
        self.tokens
            .lock()
            .map_err(|_| "poisoned".to_owned())?
            .insert(token.to_owned(), identity);
        Ok(())
    }
}

impl TokenVerifier for MapVerifier {
    fn verify_access_token<'a>(&'a self, token: &'a str) -> AuthFuture<'a, VerifiedIdentity> {
        let found = self
            .tokens
            .lock()
            .ok()
            .and_then(|map| map.get(token).cloned());
        Box::pin(async move { found.ok_or_else(|| AppError::unauthorized("Invalid token")) })
    }
}

struct MapUserRepo {
    users: Mutex<HashMap<String, UserRecord>>,
}

impl MapUserRepo {
    fn new() -> Self {
        Self {
            users: Mutex::new(HashMap::new()),
        }
    }
}

impl UserRepository for MapUserRepo {
    fn upsert_from_identity<'a>(
        &'a self,
        identity: &'a VerifiedIdentity,
        resolved_role: UserRole,
    ) -> AuthFuture<'a, UserRecord> {
        let identity = identity.clone();
        Box::pin(async move {
            let mut guard = self
                .users
                .lock()
                .map_err(|_| AppError::internal("poisoned"))?;
            let now = Utc::now();
            let rec = guard
                .entry(identity.sub.clone())
                .or_insert_with(|| UserRecord {
                    id: Uuid::now_v7(),
                    idwick_sub: identity.sub.clone(),
                    username: identity
                        .username
                        .clone()
                        .unwrap_or_else(|| "u_test".to_owned()),
                    display_name: identity
                        .display_name
                        .clone()
                        .unwrap_or_else(|| "Test User".to_owned()),
                    avatar_url: None,
                    role: resolved_role,
                    is_banned: false,
                    banned_until: None,
                    chat_muted_until: None,
                    leaderboard_banned: false,
                    xp: 0,
                    level: 1,
                    daily_streak: 0,
                    daily_last_completed: None,
                    streak_freezes_left: 2,
                    streak_freeze_reset_at: now.date_naive(),
                    profile_json: json!({}),
                    anonymized_at: None,
                    created_at: now,
                    last_seen_at: now,
                });
            rec.role = resolved_role;
            Ok(rec.clone())
        })
    }

    fn find_by_id(&self, user_id: Uuid) -> AuthFuture<'_, Option<UserRecord>> {
        Box::pin(async move {
            let guard = self
                .users
                .lock()
                .map_err(|_| AppError::internal("poisoned"))?;
            Ok(guard.values().find(|u| u.id == user_id).cloned())
        })
    }

    fn patch_profile_json(
        &self,
        _user_id: Uuid,
        _patch: serde_json::Value,
    ) -> AuthFuture<'_, UserRecord> {
        Box::pin(async { Err(AppError::not_found("unused")) })
    }
}

struct NoopWs;
impl WsTicketStore for NoopWs {
    fn store_ticket<'a>(&'a self, _: &'a str, _: Uuid, _: u64) -> AuthFuture<'a, ()> {
        Box::pin(async { Ok(()) })
    }
    fn consume_ticket<'a>(&'a self, _: &'a str) -> AuthFuture<'a, Option<Uuid>> {
        Box::pin(async { Ok(None) })
    }
}

struct NoopTma;
impl TmaExchanger for NoopTma {
    fn exchange_init_data<'a>(
        &'a self,
        _: &'a str,
        _: &'a idwick_sdk::SecretString,
    ) -> AuthFuture<'a, TmaExchangeResult> {
        Box::pin(async { Err(AppError::service_unavailable("unused")) })
    }
}

fn build_test_router() -> Result<(TempDir, axum::Router, Arc<MapVerifier>), Box<dyn Error>> {
    let dir = TempDir::new()?;
    let static_path = dir.path().to_string_lossy().into_owned();
    let cfg = AppConfig::from_lookup(|k| match k {
        "STATIC_DIR" => Some(static_path.clone()),
        "DATABASE_URL" => Some("postgres://postgres:postgres@127.0.0.1:1/unused".to_owned()),
        "VALKEY_URL" => Some("valkey://127.0.0.1:1".to_owned()),
        _ => None,
    })?;
    let pg =
        PgPoolOptions::new().connect_lazy("postgres://postgres:postgres@127.0.0.1:1/unused")?;
    let valkey = ValkeyClient::new(
        ValkeyConfig::from_url("redis://127.0.0.1:1")?,
        None,
        None,
        None,
    );
    let idwick = cfg.build_idwick_client()?;
    let verifier = Arc::new(MapVerifier::new());
    let auth = AuthServices {
        token_verifier: Arc::clone(&verifier) as Arc<dyn TokenVerifier>,
        user_repo: Arc::new(MapUserRepo::new()),
        ws_ticket_store: Arc::new(NoopWs),
        tma_exchanger: Arc::new(NoopTma),
    };
    let state = AppState::new(cfg, pg, valkey, idwick).with_auth_services(auth);
    Ok((dir, build_router(state), verifier))
}

#[tokio::test]
async fn admin_endpoints_enforce_authentication_and_rbac() -> Result<(), Box<dyn Error>> {
    let (_dir, router, verifier) = build_test_router()?;
    verifier.insert(
        "user-tok",
        VerifiedIdentity {
            sub: "sub-regular".to_owned(),
            username: Some("regular".to_owned()),
            display_name: Some("Regular".to_owned()),
            roles: vec![],
            ..VerifiedIdentity::default()
        },
    )?;
    verifier.insert(
        "mod-tok",
        VerifiedIdentity {
            sub: "sub-mod".to_owned(),
            username: Some("mod".to_owned()),
            display_name: Some("Moderator".to_owned()),
            roles: vec!["gamehub:moderator".to_owned()],
            ..VerifiedIdentity::default()
        },
    )?;

    // Unauthenticated -> 401
    let resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/v1/admin/overview")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // Regular user -> 403
    let resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/v1/admin/overview")
                .header(AUTHORIZATION, "Bearer user-tok")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    // Moderator on Admin-only sanctions endpoint -> 403
    let resp = router
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::PATCH)
                .uri(format!("/api/v1/admin/users/{}/sanctions", Uuid::now_v7()))
                .header(AUTHORIZATION, "Bearer mod-tok")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "is_banned": true }).to_string()))?,
        )
        .await?;
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    Ok(())
}
