use std::error::Error;

use fred::clients::Client as ValkeyClient;
use fred::interfaces::ClientLike;
use fred::prelude::KeysInterface;
use fred::types::config::Config as ValkeyConfig;
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;

use gamehub_api::core::auth::{
    PgUserRepository, UserRepository, ValkeyWsTicketStore, VerifiedIdentity, WS_TICKET_KEY_PREFIX,
    WS_TICKET_TTL_SECS, WsTicketStore, generate_ws_ticket,
};
use gamehub_api::core::db::run_migrations;
use gamehub_api::core::models::UserRole;

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn pg_user_repository_upsert_handles_collisions_role_sync_and_profile_patch()
-> Result<(), Box<dyn Error>> {
    let Ok(database_url) = std::env::var("TEST_DATABASE_URL") else {
        eprintln!("skipping pg_user_repository live test (TEST_DATABASE_URL not set)");
        return Ok(());
    };
    if database_url.trim().is_empty() {
        return Ok(());
    }

    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(database_url.trim())
        .await?;
    run_migrations(&pool).await?;

    let repo = PgUserRepository::new(pool.clone());
    let suffix = Uuid::now_v7().simple().to_string();
    let shared_username = format!("dupe_{}", &suffix[..8]);

    let first_identity = VerifiedIdentity {
        sub: format!("sub-live-1-{suffix}"),
        username: Some(shared_username.clone()),
        display_name: Some("First Player".to_owned()),
        avatar_url: Some("https://cdn.example/1.png".to_owned()),
        locale: Some("en-US".to_owned()),
        zoneinfo: Some("UTC".to_owned()),
        roles: Vec::new(),
    };
    let created = repo
        .upsert_from_identity(&first_identity, UserRole::User)
        .await?;
    assert_eq!(created.username, shared_username);
    assert_eq!(created.display_name, "First Player");
    assert_eq!(created.role, UserRole::User);

    // Second distinct sub with the same preferred_username triggers safe collision suffixing.
    let colliding_identity = VerifiedIdentity {
        sub: format!("sub-live-2-{suffix}"),
        username: Some(shared_username.clone()),
        display_name: Some("Second Player".to_owned()),
        avatar_url: None,
        roles: vec!["gamehub:moderator".to_owned()],
        ..VerifiedIdentity::default()
    };
    let collided = repo
        .upsert_from_identity(&colliding_identity, UserRole::Moderator)
        .await?;
    assert_ne!(collided.id, created.id);
    assert_ne!(collided.username, created.username);
    assert_eq!(collided.role, UserRole::Moderator);

    // Updating the first user syncs role, username, display_name, locale, and zoneinfo from idwick.
    let synced_username = format!("synced_{suffix}");
    let promoted_identity = VerifiedIdentity {
        sub: first_identity.sub.clone(),
        username: Some(synced_username.clone()),
        display_name: Some("First Admin".to_owned()),
        avatar_url: Some("https://cdn.example/1-admin.png".to_owned()),
        locale: Some("ru-RU".to_owned()),
        zoneinfo: Some("Europe/Moscow".to_owned()),
        roles: vec!["gamehub:admin".to_owned()],
    };
    let promoted = repo
        .upsert_from_identity(&promoted_identity, UserRole::Admin)
        .await?;
    assert_eq!(promoted.id, created.id);
    assert_eq!(promoted.username, synced_username);
    assert_eq!(promoted.display_name, "First Admin");
    assert_eq!(promoted.role, UserRole::Admin);
    assert_eq!(promoted.profile_json["locale"], "ru");
    assert_eq!(promoted.profile_json["idwick_locale"], "ru-RU");
    assert_eq!(promoted.profile_json["zoneinfo"], "Europe/Moscow");

    // find_by_id returns the persisted record.
    let fetched = repo
        .find_by_id(created.id)
        .await?
        .ok_or("expected user from find_by_id")?;
    assert_eq!(fetched.id, created.id);

    // patch_profile_json performs recursive merge cleanly in a transaction.
    let patched1 = repo
        .patch_profile_json(
            created.id,
            json!({
                "theme": "arcade",
                "controls": { "das_ms": 120, "arr_ms": 20 }
            }),
        )
        .await?;
    assert_eq!(
        patched1.profile_json,
        json!({
            "theme": "arcade",
            "controls": { "das_ms": 120, "arr_ms": 20 }
        })
    );

    let patched2 = repo
        .patch_profile_json(
            created.id,
            json!({
                "controls": { "arr_ms": 10 },
                "favorites": ["snake", "tetris"]
            }),
        )
        .await?;
    assert_eq!(
        patched2.profile_json,
        json!({
            "theme": "arcade",
            "controls": { "das_ms": 120, "arr_ms": 10 },
            "favorites": ["snake", "tetris"]
        })
    );

    sqlx::query("DELETE FROM users WHERE id IN ($1, $2)")
        .bind(created.id)
        .bind(collided.id)
        .execute(&pool)
        .await?;

    Ok(())
}

#[tokio::test]
async fn valkey_ws_ticket_store_sets_ttl_15_and_consumes_atomically_via_getdel()
-> Result<(), Box<dyn Error>> {
    let Ok(valkey_url) = std::env::var("TEST_VALKEY_URL") else {
        eprintln!("skipping valkey_ws_ticket_store live test (TEST_VALKEY_URL not set)");
        return Ok(());
    };
    if valkey_url.trim().is_empty() {
        return Ok(());
    }

    let normalized = valkey_url
        .trim()
        .replace("valkeys://", "rediss://")
        .replace("valkey://", "redis://");
    let cfg = ValkeyConfig::from_url(&normalized)?;
    let client = ValkeyClient::new(cfg, None, None, None);
    let _task = client.init().await?;

    let store = ValkeyWsTicketStore::new(client.clone());
    let ticket = generate_ws_ticket()?;
    let user_id = Uuid::now_v7();

    store
        .store_ticket(&ticket, user_id, WS_TICKET_TTL_SECS)
        .await?;

    // Verify TTL is set (1..=15 seconds) on ws:ticket:{ticket}.
    let key = format!("{WS_TICKET_KEY_PREFIX}{ticket}");
    let ttl: i64 = client.ttl(&key).await?;
    assert!(
        (1..=15).contains(&ttl),
        "expected Valkey TTL in 1..=15s, got {ttl}"
    );

    // Concurrent GETDEL race: exactly one consumer succeeds and receives user_id.
    let (res_a, res_b) =
        tokio::join!(store.consume_ticket(&ticket), store.consume_ticket(&ticket),);
    let outcomes = [res_a?, res_b?];
    let wins = outcomes.iter().filter(|opt| **opt == Some(user_id)).count();
    let misses = outcomes.iter().filter(|opt| opt.is_none()).count();
    assert_eq!(
        wins, 1,
        "expected exactly 1 GETDEL winner, got {outcomes:?}"
    );
    assert_eq!(
        misses, 1,
        "expected exactly 1 GETDEL miss, got {outcomes:?}"
    );

    // Subsequent consume always returns None.
    assert_eq!(store.consume_ticket(&ticket).await?, None);

    let _ = client.quit().await;
    Ok(())
}
