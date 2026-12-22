use std::collections::HashMap;
use std::error::Error;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::routing::get;
use axum::{Json, Router};
use chrono::{Duration, Utc};
use fred::clients::Client as ValkeyClient;
use fred::types::config::Config as ValkeyConfig;
use http::header::{AUTHORIZATION, CONTENT_TYPE};
use http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use idwick_sdk::SecretString;
use secrecy::ExposeSecret;
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

use gamehub_api::app::build_router;
use gamehub_api::core::auth::{
    AdminUser, AuthFuture, AuthPrincipal, AuthServices, GUEST_ID_HEADER, ModeratorUser,
    OptionalAuth, TmaExchangeResult, TmaExchanger, TokenVerifier, UserRepository, VerifiedIdentity,
    WsTicketStore, merge_profile_json,
};
use gamehub_api::core::config::AppConfig;
use gamehub_api::core::error::{AppError, ErrorEnvelope};
use gamehub_api::core::models::{UserRecord, UserRole};
use gamehub_api::core::state::AppState;
use gamehub_api::modules::auth::dto::{MeResponse, TelegramMiniAppAuthResponse, WsTicketResponse};

struct MockTokenVerifier {
    tokens: Mutex<HashMap<String, Result<VerifiedIdentity, MockTokenErr>>>,
}

#[derive(Clone, Copy)]
enum MockTokenErr {
    Expired,
}

impl MockTokenVerifier {
    fn new() -> Self {
        Self {
            tokens: Mutex::new(HashMap::new()),
        }
    }

    fn insert_valid(&self, token: &str, identity: VerifiedIdentity) -> Result<(), String> {
        self.tokens
            .lock()
            .map_err(|_| "token mutex poisoned".to_owned())?
            .insert(token.to_owned(), Ok(identity));
        Ok(())
    }

    fn insert_expired(&self, token: &str) -> Result<(), String> {
        self.tokens
            .lock()
            .map_err(|_| "token mutex poisoned".to_owned())?
            .insert(token.to_owned(), Err(MockTokenErr::Expired));
        Ok(())
    }
}

impl TokenVerifier for MockTokenVerifier {
    fn verify_access_token<'a>(&'a self, token: &'a str) -> AuthFuture<'a, VerifiedIdentity> {
        let lookup = self
            .tokens
            .lock()
            .ok()
            .and_then(|map| map.get(token).cloned());
        Box::pin(async move {
            match lookup {
                Some(Ok(identity)) => Ok(identity),
                Some(Err(MockTokenErr::Expired)) => {
                    Err(AppError::unauthorized("Access token has expired"))
                }
                None => Err(AppError::unauthorized("Invalid access token")),
            }
        })
    }
}

struct InMemoryUserRepo {
    users: Mutex<HashMap<String, UserRecord>>,
}

impl InMemoryUserRepo {
    fn new() -> Self {
        Self {
            users: Mutex::new(HashMap::new()),
        }
    }

    fn seed_user(&self, user: UserRecord) -> Result<(), String> {
        self.users
            .lock()
            .map_err(|_| "user repo mutex poisoned".to_owned())?
            .insert(user.idwick_sub.clone(), user);
        Ok(())
    }

    fn set_ban(
        &self,
        sub: &str,
        is_banned: bool,
        banned_until: Option<chrono::DateTime<Utc>>,
    ) -> Result<(), String> {
        let mut guard = self
            .users
            .lock()
            .map_err(|_| "user repo mutex poisoned".to_owned())?;
        let user = guard
            .get_mut(sub)
            .ok_or_else(|| format!("missing user for sub {sub}"))?;
        user.is_banned = is_banned;
        user.banned_until = banned_until;
        Ok(())
    }
}

impl UserRepository for InMemoryUserRepo {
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
                .map_err(|_| AppError::internal("mock user repo poisoned"))?;
            let now = Utc::now();

            if let Some(existing) = guard.get_mut(&identity.sub) {
                if let Some(display_name) = &identity.display_name {
                    existing.display_name.clone_from(display_name);
                }
                if let Some(avatar_url) = &identity.avatar_url {
                    existing.avatar_url = Some(avatar_url.clone());
                }
                existing.role = resolved_role;
                existing.last_seen_at = now;
                return Ok(existing.clone());
            }

            let base = identity
                .username
                .clone()
                .unwrap_or_else(|| format!("player_{}", Uuid::now_v7().simple()));
            let mut candidate = base.clone();
            let mut counter = 1_u32;
            while guard.values().any(|u| u.username == candidate) {
                candidate = format!("{base}_{counter}");
                counter += 1;
            }

            let record = UserRecord {
                id: Uuid::now_v7(),
                idwick_sub: identity.sub.clone(),
                username: candidate.clone(),
                display_name: identity.display_name.unwrap_or(candidate),
                avatar_url: identity.avatar_url,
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
            };

            guard.insert(identity.sub, record.clone());
            Ok(record)
        })
    }

    fn find_by_id(&self, user_id: Uuid) -> AuthFuture<'_, Option<UserRecord>> {
        Box::pin(async move {
            let guard = self
                .users
                .lock()
                .map_err(|_| AppError::internal("mock user repo poisoned"))?;
            Ok(guard.values().find(|u| u.id == user_id).cloned())
        })
    }

    fn patch_profile_json(&self, user_id: Uuid, patch: Value) -> AuthFuture<'_, UserRecord> {
        Box::pin(async move {
            let mut guard = self
                .users
                .lock()
                .map_err(|_| AppError::internal("mock user repo poisoned"))?;
            let user = guard
                .values_mut()
                .find(|u| u.id == user_id)
                .ok_or_else(|| AppError::not_found("User not found"))?;
            merge_profile_json(&mut user.profile_json, &patch)?;
            user.last_seen_at = Utc::now();
            Ok(user.clone())
        })
    }
}

struct InMemoryWsTicketStore {
    tickets: Mutex<HashMap<String, (Uuid, u64)>>,
}

impl InMemoryWsTicketStore {
    fn new() -> Self {
        Self {
            tickets: Mutex::new(HashMap::new()),
        }
    }
}

impl WsTicketStore for InMemoryWsTicketStore {
    fn store_ticket<'a>(
        &'a self,
        ticket: &'a str,
        user_id: Uuid,
        ttl_secs: u64,
    ) -> AuthFuture<'a, ()> {
        let ticket = ticket.to_owned();
        Box::pin(async move {
            self.tickets
                .lock()
                .map_err(|_| AppError::internal("mock ticket store poisoned"))?
                .insert(ticket, (user_id, ttl_secs));
            Ok(())
        })
    }

    fn consume_ticket<'a>(&'a self, ticket: &'a str) -> AuthFuture<'a, Option<Uuid>> {
        let ticket = ticket.to_owned();
        Box::pin(async move {
            let removed = self
                .tickets
                .lock()
                .map_err(|_| AppError::internal("mock ticket store poisoned"))?
                .remove(&ticket)
                .map(|(user_id, _ttl)| user_id);
            Ok(removed)
        })
    }
}

struct MockTmaExchanger {
    expected_init_data: String,
    result_identity: VerifiedIdentity,
}

impl TmaExchanger for MockTmaExchanger {
    fn exchange_init_data<'a>(
        &'a self,
        _bot_id: &'a str,
        init_data: &'a SecretString,
    ) -> AuthFuture<'a, TmaExchangeResult> {
        let provided = init_data.expose_secret().to_owned();
        let expected = self.expected_init_data.clone();
        let identity = self.result_identity.clone();
        Box::pin(async move {
            if provided == expected {
                Ok(TmaExchangeResult {
                    identity,
                    session_expires_at: Some(Utc::now() + Duration::hours(2)),
                })
            } else {
                Err(AppError::unauthorized(
                    "Invalid or expired Telegram Mini App initData",
                ))
            }
        })
    }
}

struct TestHarness {
    _tmp: TempDir,
    state: AppState,
    verifier: Arc<MockTokenVerifier>,
    repo: Arc<InMemoryUserRepo>,
}

impl TestHarness {
    fn new(admin_subs: Vec<String>) -> Result<Self, Box<dyn Error>> {
        let tmp = TempDir::new()?;
        let mut config = AppConfig::for_test(tmp.path().to_path_buf());
        config.admin_subs = admin_subs;
        let idwick = config.build_idwick_client()?;
        let pg = PgPoolOptions::new().connect_lazy(&config.database_url)?;
        let valkey = ValkeyClient::new(ValkeyConfig::default(), None, None, None);

        let verifier = Arc::new(MockTokenVerifier::new());
        let repo = Arc::new(InMemoryUserRepo::new());
        let ticket_store = Arc::new(InMemoryWsTicketStore::new());
        let tma = Arc::new(MockTmaExchanger {
            expected_init_data: "query_id=AAHd&user=%7B%22id%22%3A42%7D&hash=valid".to_owned(),
            result_identity: VerifiedIdentity {
                sub: "sub-tma-42".to_owned(),
                username: Some("tma_pilot".to_owned()),
                display_name: Some("TMA Pilot".to_owned()),
                avatar_url: Some("https://t.me/i/userpic/pilot.jpg".to_owned()),
                roles: vec!["user".to_owned()],
                ..VerifiedIdentity::default()
            },
        });

        let auth = AuthServices {
            token_verifier: verifier.clone(),
            user_repo: repo.clone(),
            ws_ticket_store: ticket_store,
            tma_exchanger: tma,
        };
        let state = AppState::new(config, pg, valkey, idwick).with_auth_services(auth);

        Ok(Self {
            _tmp: tmp,
            state,
            verifier,
            repo,
        })
    }

    fn app_router(&self) -> Router {
        build_router(self.state.clone())
    }

    fn rbac_probe_router(&self) -> Router {
        async fn optional_probe(OptionalAuth(principal): OptionalAuth) -> Json<Value> {
            match principal {
                AuthPrincipal::User(user) => {
                    Json(json!({ "kind": "user", "id": user.id, "role": user.role }))
                }
                AuthPrincipal::Guest { guest_id } => {
                    Json(json!({ "kind": "guest", "guest_id": guest_id }))
                }
            }
        }

        async fn moderator_probe(ModeratorUser(user): ModeratorUser) -> Json<Value> {
            Json(json!({ "role": user.role, "sub": user.idwick_sub }))
        }

        async fn admin_probe(AdminUser(user): AdminUser) -> Json<Value> {
            Json(json!({ "role": user.role, "sub": user.idwick_sub }))
        }

        Router::new()
            .route("/probe/optional", get(optional_probe))
            .route("/probe/moderator", get(moderator_probe))
            .route("/probe/admin", get(admin_probe))
            .with_state(self.state.clone())
    }
}

fn identity(sub: &str, username: &str, roles: &[&str]) -> VerifiedIdentity {
    VerifiedIdentity {
        sub: sub.to_owned(),
        username: Some(username.to_owned()),
        display_name: Some(format!("{username} Display")),
        avatar_url: Some(format!("https://cdn.example/{username}.png")),
        roles: roles.iter().map(|r| (*r).to_owned()).collect(),
        ..VerifiedIdentity::default()
    }
}

#[tokio::test]
async fn valid_jwt_returns_200_on_me_and_syncs_upsert() -> Result<(), Box<dyn Error>> {
    let harness = TestHarness::new(Vec::new())?;
    harness
        .verifier
        .insert_valid("jwt-player-1", identity("sub-1", "alice", &[]))?;

    let response = harness
        .app_router()
        .oneshot(
            Request::builder()
                .uri("/api/v1/me")
                .header(AUTHORIZATION, "Bearer jwt-player-1")
                .body(Body::empty())?,
        )
        .await?;

    assert_eq!(response.status(), StatusCode::OK);
    let body = response.into_body().collect().await?.to_bytes();
    let me: MeResponse = serde_json::from_slice(&body)?;
    assert_eq!(me.username, "alice");
    assert_eq!(me.display_name, "alice Display");
    assert_eq!(me.role, UserRole::User);
    assert_eq!(me.level, 1);
    assert_eq!(me.streak_freezes_left, 2);
    assert_eq!(me.unread_notifications, 0);
    assert_eq!(me.unlocks, Vec::<String>::new());

    // Re-authenticating with updated display_name and promoted role syncs cleanly.
    harness.verifier.insert_valid(
        "jwt-player-1-promoted",
        VerifiedIdentity {
            sub: "sub-1".to_owned(),
            username: Some("alice".to_owned()),
            display_name: Some("Alice Prime".to_owned()),
            avatar_url: Some("https://cdn.example/alice-v2.png".to_owned()),
            roles: vec!["gamehub:moderator".to_owned()],
            ..VerifiedIdentity::default()
        },
    )?;

    let response2 = harness
        .app_router()
        .oneshot(
            Request::builder()
                .uri("/api/v1/me")
                .header(AUTHORIZATION, "Bearer jwt-player-1-promoted")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(response2.status(), StatusCode::OK);
    let me2: MeResponse =
        serde_json::from_slice(&response2.into_body().collect().await?.to_bytes())?;
    assert_eq!(me2.id, me.id);
    assert_eq!(me2.display_name, "Alice Prime");
    assert_eq!(
        me2.avatar_url.as_deref(),
        Some("https://cdn.example/alice-v2.png")
    );
    assert_eq!(me2.role, UserRole::Moderator);
    Ok(())
}

#[tokio::test]
async fn expired_and_forged_jwt_return_401_unauthorized() -> Result<(), Box<dyn Error>> {
    let harness = TestHarness::new(Vec::new())?;
    harness.verifier.insert_expired("jwt-expired")?;

    for token in ["jwt-expired", "jwt-forged-unknown"] {
        let response = harness
            .app_router()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/me")
                    .header(AUTHORIZATION, format!("Bearer {token}"))
                    .body(Body::empty())?,
            )
            .await?;

        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let env: ErrorEnvelope =
            serde_json::from_slice(&response.into_body().collect().await?.to_bytes())?;
        assert_eq!(env.error.code, "unauthorized");
    }

    // Missing Authorization header also returns 401 unauthorized.
    let missing = harness
        .app_router()
        .oneshot(Request::builder().uri("/api/v1/me").body(Body::empty())?)
        .await?;
    assert_eq!(missing.status(), StatusCode::UNAUTHORIZED);
    Ok(())
}

#[tokio::test]
async fn optional_auth_resolves_guest_with_and_without_guest_id_header()
-> Result<(), Box<dyn Error>> {
    let harness = TestHarness::new(Vec::new())?;
    let router = harness.rbac_probe_router();

    let guest_with_id = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/probe/optional")
                .header(GUEST_ID_HEADER, "guest-uuid-42")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(guest_with_id.status(), StatusCode::OK);
    let json_with_id: Value =
        serde_json::from_slice(&guest_with_id.into_body().collect().await?.to_bytes())?;
    assert_eq!(
        json_with_id,
        json!({ "kind": "guest", "guest_id": "guest-uuid-42" })
    );

    let guest_no_id = router
        .oneshot(
            Request::builder()
                .uri("/probe/optional")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(guest_no_id.status(), StatusCode::OK);
    let json_no_id: Value =
        serde_json::from_slice(&guest_no_id.into_body().collect().await?.to_bytes())?;
    assert_eq!(json_no_id, json!({ "kind": "guest", "guest_id": null }));
    Ok(())
}

#[tokio::test]
async fn moderator_and_admin_rbac_guards_enforce_roles_and_admin_subs() -> Result<(), Box<dyn Error>>
{
    let harness = TestHarness::new(vec!["sub-fallback-admin".to_owned()])?;
    harness
        .verifier
        .insert_valid("tok-user", identity("sub-user", "player", &[]))?;
    harness.verifier.insert_valid(
        "tok-mod",
        identity("sub-mod", "mod", &["gamehub:moderator"]),
    )?;
    harness.verifier.insert_valid(
        "tok-admin",
        identity("sub-admin", "adm", &["gamehub:admin"]),
    )?;
    harness.verifier.insert_valid(
        "tok-fallback-admin",
        identity("sub-fallback-admin", "super", &[]),
    )?;

    let router = harness.rbac_probe_router();

    // ModeratorUser: denies User (403 forbidden), allows Moderator and Admin.
    let user_on_mod = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/probe/moderator")
                .header(AUTHORIZATION, "Bearer tok-user")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(user_on_mod.status(), StatusCode::FORBIDDEN);
    let env: ErrorEnvelope =
        serde_json::from_slice(&user_on_mod.into_body().collect().await?.to_bytes())?;
    assert_eq!(env.error.code, "forbidden");

    for token in ["tok-mod", "tok-admin", "tok-fallback-admin"] {
        let res = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/probe/moderator")
                    .header(AUTHORIZATION, format!("Bearer {token}"))
                    .body(Body::empty())?,
            )
            .await?;
        assert_eq!(res.status(), StatusCode::OK);
    }

    // AdminUser: denies User and Moderator (403 forbidden), allows Admin + ADMIN_SUBS.
    for token in ["tok-user", "tok-mod"] {
        let res = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/probe/admin")
                    .header(AUTHORIZATION, format!("Bearer {token}"))
                    .body(Body::empty())?,
            )
            .await?;
        assert_eq!(res.status(), StatusCode::FORBIDDEN);
        let env: ErrorEnvelope =
            serde_json::from_slice(&res.into_body().collect().await?.to_bytes())?;
        assert_eq!(env.error.code, "forbidden");
    }

    for token in ["tok-admin", "tok-fallback-admin"] {
        let res = router
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/probe/admin")
                    .header(AUTHORIZATION, format!("Bearer {token}"))
                    .body(Body::empty())?,
            )
            .await?;
        assert_eq!(res.status(), StatusCode::OK);
    }

    Ok(())
}

#[tokio::test]
async fn ban_enforcement_blocks_permanent_and_future_bans_but_allows_expired_ban()
-> Result<(), Box<dyn Error>> {
    let harness = TestHarness::new(Vec::new())?;
    harness
        .verifier
        .insert_valid("tok-ban", identity("sub-ban", "troublemaker", &[]))?;

    // Seed initial user via /api/v1/me.
    let initial = harness
        .app_router()
        .oneshot(
            Request::builder()
                .uri("/api/v1/me")
                .header(AUTHORIZATION, "Bearer tok-ban")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(initial.status(), StatusCode::OK);

    // 1. Permanent ban (is_banned = true, banned_until = None) -> 403 user_banned
    harness.repo.set_ban("sub-ban", true, None)?;
    let perm = harness
        .app_router()
        .oneshot(
            Request::builder()
                .uri("/api/v1/me")
                .header(AUTHORIZATION, "Bearer tok-ban")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(perm.status(), StatusCode::FORBIDDEN);
    let perm_env: ErrorEnvelope =
        serde_json::from_slice(&perm.into_body().collect().await?.to_bytes())?;
    assert_eq!(perm_env.error.code, "user_banned");

    // 2. Temporary future ban -> 403 user_banned
    harness
        .repo
        .set_ban("sub-ban", true, Some(Utc::now() + Duration::hours(6)))?;
    let temp = harness
        .app_router()
        .oneshot(
            Request::builder()
                .uri("/api/v1/me")
                .header(AUTHORIZATION, "Bearer tok-ban")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(temp.status(), StatusCode::FORBIDDEN);
    let temp_env: ErrorEnvelope =
        serde_json::from_slice(&temp.into_body().collect().await?.to_bytes())?;
    assert_eq!(temp_env.error.code, "user_banned");

    // 3. Expired ban (banned_until in the past) -> 200 OK
    harness
        .repo
        .set_ban("sub-ban", true, Some(Utc::now() - Duration::minutes(5)))?;
    let expired = harness
        .app_router()
        .oneshot(
            Request::builder()
                .uri("/api/v1/me")
                .header(AUTHORIZATION, "Bearer tok-ban")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(expired.status(), StatusCode::OK);
    Ok(())
}

#[tokio::test]
async fn ws_ticket_is_issued_and_consumed_exactly_once() -> Result<(), Box<dyn Error>> {
    let harness = TestHarness::new(Vec::new())?;
    harness
        .verifier
        .insert_valid("tok-ws", identity("sub-ws", "ws_player", &[]))?;

    let me_res = harness
        .app_router()
        .oneshot(
            Request::builder()
                .uri("/api/v1/me")
                .header(AUTHORIZATION, "Bearer tok-ws")
                .body(Body::empty())?,
        )
        .await?;
    let me: MeResponse = serde_json::from_slice(&me_res.into_body().collect().await?.to_bytes())?;

    let ticket_res = harness
        .app_router()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/ws/ticket")
                .header(AUTHORIZATION, "Bearer tok-ws")
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(ticket_res.status(), StatusCode::OK);
    let issued: WsTicketResponse =
        serde_json::from_slice(&ticket_res.into_body().collect().await?.to_bytes())?;
    assert_eq!(issued.expires_in_sec, 15);
    assert!(issued.ticket.len() >= 40);

    // First consume returns Some(user_id); second consume returns None (atomic GETDEL semantics).
    let first = harness.state.consume_ws_ticket(&issued.ticket).await?;
    assert_eq!(first, Some(me.id));

    let second = harness.state.consume_ws_ticket(&issued.ticket).await?;
    assert_eq!(second, None);
    Ok(())
}

#[tokio::test]
async fn telegram_miniapp_issues_signed_token_accepted_by_me_and_rejects_tampering()
-> Result<(), Box<dyn Error>> {
    let harness = TestHarness::new(Vec::new())?;

    let auth_res = harness
        .app_router()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/telegram-miniapp")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "init_data": "query_id=AAHd&user=%7B%22id%22%3A42%7D&hash=valid"
                    })
                    .to_string(),
                ))?,
        )
        .await?;

    assert_eq!(auth_res.status(), StatusCode::OK);
    let session: TelegramMiniAppAuthResponse =
        serde_json::from_slice(&auth_res.into_body().collect().await?.to_bytes())?;
    assert_eq!(session.token_type, "Bearer");
    assert!(session.expires_in_sec >= 60);
    assert_eq!(session.user.username, "tma_pilot");

    // Signed TMA token is accepted by GET /api/v1/me.
    let me_res = harness
        .app_router()
        .oneshot(
            Request::builder()
                .uri("/api/v1/me")
                .header(AUTHORIZATION, format!("Bearer {}", session.access_token))
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(me_res.status(), StatusCode::OK);
    let me: MeResponse = serde_json::from_slice(&me_res.into_body().collect().await?.to_bytes())?;
    assert_eq!(me.id, session.user.id);
    assert_eq!(me.username, "tma_pilot");

    // Tampered TMA token is rejected with 401 unauthorized.
    let tampered_token = format!("{}Z", session.access_token);
    let tampered_res = harness
        .app_router()
        .oneshot(
            Request::builder()
                .uri("/api/v1/me")
                .header(AUTHORIZATION, format!("Bearer {tampered_token}"))
                .body(Body::empty())?,
        )
        .await?;
    assert_eq!(tampered_res.status(), StatusCode::UNAUTHORIZED);
    let env: ErrorEnvelope =
        serde_json::from_slice(&tampered_res.into_body().collect().await?.to_bytes())?;
    assert_eq!(env.error.code, "unauthorized");

    // Invalid initData is rejected with 401 unauthorized.
    let bad_init = harness
        .app_router()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/telegram-miniapp")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "init_data": "hash=forged" }).to_string(),
                ))?,
        )
        .await?;
    assert_eq!(bad_init.status(), StatusCode::UNAUTHORIZED);
    Ok(())
}

#[tokio::test]
async fn patch_me_profile_merges_fields_and_rejects_oversized_or_non_object_payload()
-> Result<(), Box<dyn Error>> {
    let harness = TestHarness::new(Vec::new())?;
    harness
        .verifier
        .insert_valid("tok-prof", identity("sub-prof", "prof_user", &[]))?;

    // First patch sets nested settings.
    let res1 = harness
        .app_router()
        .oneshot(
            Request::builder()
                .method(Method::PATCH)
                .uri("/api/v1/me/profile")
                .header(AUTHORIZATION, "Bearer tok-prof")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "title": "Arcade Ace",
                        "controls": { "das_ms": 133, "arr_ms": 33 }
                    })
                    .to_string(),
                ))?,
        )
        .await?;
    assert_eq!(res1.status(), StatusCode::OK);

    // Second patch merges nested object and adds favorites while preserving das_ms.
    let res2 = harness
        .app_router()
        .oneshot(
            Request::builder()
                .method(Method::PATCH)
                .uri("/api/v1/me/profile")
                .header(AUTHORIZATION, "Bearer tok-prof")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "controls": { "arr_ms": 16 },
                        "favorites": ["tetris"]
                    })
                    .to_string(),
                ))?,
        )
        .await?;
    assert_eq!(res2.status(), StatusCode::OK);
    let me2: MeResponse = serde_json::from_slice(&res2.into_body().collect().await?.to_bytes())?;
    assert_eq!(
        me2.profile_json,
        json!({
            "title": "Arcade Ace",
            "controls": { "das_ms": 133, "arr_ms": 16 },
            "favorites": ["tetris"]
        })
    );

    // Non-object JSON payload is rejected with 422 validation_failed.
    let non_obj = harness
        .app_router()
        .oneshot(
            Request::builder()
                .method(Method::PATCH)
                .uri("/api/v1/me/profile")
                .header(AUTHORIZATION, "Bearer tok-prof")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(r#"["not", "an", "object"]"#))?,
        )
        .await?;
    assert_eq!(non_obj.status(), StatusCode::UNPROCESSABLE_ENTITY);
    let non_obj_env: ErrorEnvelope =
        serde_json::from_slice(&non_obj.into_body().collect().await?.to_bytes())?;
    assert_eq!(non_obj_env.error.code, "validation_failed");

    // Oversized (> 16 KiB) JSON payload is rejected with 413 payload_too_large.
    let huge_value = "a".repeat(17 * 1024);
    let oversized = harness
        .app_router()
        .oneshot(
            Request::builder()
                .method(Method::PATCH)
                .uri("/api/v1/me/profile")
                .header(AUTHORIZATION, "Bearer tok-prof")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(json!({ "bio": huge_value }).to_string()))?,
        )
        .await?;
    assert_eq!(oversized.status(), StatusCode::PAYLOAD_TOO_LARGE);
    let oversized_env: ErrorEnvelope =
        serde_json::from_slice(&oversized.into_body().collect().await?.to_bytes())?;
    assert_eq!(oversized_env.error.code, "payload_too_large");
    Ok(())
}

#[tokio::test]
async fn telegram_miniapp_rejects_banned_user_with_403_user_banned() -> Result<(), Box<dyn Error>> {
    let harness = TestHarness::new(Vec::new())?;
    let now = Utc::now();
    harness.repo.seed_user(UserRecord {
        id: Uuid::now_v7(),
        idwick_sub: "sub-tma-42".to_owned(),
        username: "banned_tma".to_owned(),
        display_name: "Banned TMA".to_owned(),
        avatar_url: None,
        role: UserRole::User,
        is_banned: true,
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
    })?;

    let banned_tma = harness
        .app_router()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/telegram-miniapp")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "init_data": "query_id=AAHd&user=%7B%22id%22%3A42%7D&hash=valid"
                    })
                    .to_string(),
                ))?,
        )
        .await?;
    assert_eq!(banned_tma.status(), StatusCode::FORBIDDEN);
    let banned_env: ErrorEnvelope =
        serde_json::from_slice(&banned_tma.into_body().collect().await?.to_bytes())?;
    assert_eq!(banned_env.error.code, "user_banned");

    Ok(())
}
