use std::collections::HashMap;
use std::error::Error;

use serde_json::{Value, json};
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;

use gamehub_api::core::db::run_migrations;
use gamehub_api::core::models::{
    GameRecord, PlatformSettingRecord, UserRecord, UserRole, platform_setting_keys,
};

async fn connect_test_pool() -> Result<Option<PgPool>, Box<dyn Error>> {
    let Ok(database_url) = std::env::var("TEST_DATABASE_URL") else {
        return Ok(None);
    };
    let trimmed = database_url.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }

    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(trimmed)
        .await?;
    Ok(Some(pool))
}

async fn verify_user_indexes(pool: &PgPool) -> Result<(), Box<dyn Error>> {
    let indexes: Vec<String> = sqlx::query_scalar(
        "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'users'",
    )
    .fetch_all(pool)
    .await?;

    assert!(
        indexes
            .iter()
            .any(|name| name == "idx_users_username_lower"),
        "missing idx_users_username_lower, found: {indexes:?}"
    );
    assert!(
        indexes.iter().any(|name| name == "idx_users_last_seen"),
        "missing idx_users_last_seen, found: {indexes:?}"
    );
    Ok(())
}

async fn verify_seeded_platform_settings(pool: &PgPool) -> Result<(), Box<dyn Error>> {
    let settings: Vec<PlatformSettingRecord> = sqlx::query_as(
        "SELECT key, value_json, updated_by, updated_at FROM platform_settings ORDER BY key",
    )
    .fetch_all(pool)
    .await?;

    let settings_map: HashMap<String, PlatformSettingRecord> = settings
        .into_iter()
        .map(|row| (row.key.clone(), row))
        .collect();

    let expected_seeds: [(&str, Value); 6] = [
        (
            platform_setting_keys::MAINTENANCE_MODE,
            json!({"enabled": false, "message_en": "", "message_ru": ""}),
        ),
        (
            platform_setting_keys::FEATURE_FLAGS,
            json!({
                "daily_enabled": true,
                "pvp_enabled": true,
                "guest_play_enabled": true,
                "social_enabled": true
            }),
        ),
        (
            platform_setting_keys::ADS_CONFIG,
            json!({"provider": "disabled", "rewarded_enabled": false}),
        ),
        (
            platform_setting_keys::CURRENT_GLOBAL_SEASON,
            json!({"id": 1, "name": "Season 1", "started_at": "2026-01-01T00:00:00Z"}),
        ),
        (platform_setting_keys::CHAT_STOPWORDS, json!({"words": []})),
        (
            platform_setting_keys::XP_EVENT_CONFIG,
            json!({"multiplier": 1.0, "active": false, "ends_at": null}),
        ),
    ];

    for (key, expected_value) in expected_seeds {
        let record = settings_map
            .get(key)
            .ok_or_else(|| format!("missing seeded platform_settings key `{key}`"))?;
        assert_eq!(
            record.value_json, expected_value,
            "unexpected seed JSON for key `{key}`"
        );
        assert!(record.updated_by.is_none());
    }
    Ok(())
}

async fn verify_user_defaults_and_roles(
    pool: &PgPool,
    suffix: &str,
) -> Result<(UserRecord, UserRecord, UserRecord), Box<dyn Error>> {
    let sub = format!("sub-{suffix}");
    let username = format!("player_{suffix}");

    let user: UserRecord = sqlx::query_as(
        "INSERT INTO users (idwick_sub, username, display_name)
         VALUES ($1, $2, $3)
         RETURNING *",
    )
    .bind(&sub)
    .bind(&username)
    .bind("Arcade Tester")
    .fetch_one(pool)
    .await?;

    assert_eq!(user.id.get_version_num(), 7);
    assert_eq!(user.idwick_sub, sub);
    assert_eq!(user.username, username);
    assert_eq!(user.display_name, "Arcade Tester");
    assert!(user.avatar_url.is_none());
    assert_eq!(user.role, UserRole::User);
    assert!(!user.is_banned);
    assert!(user.banned_until.is_none());
    assert!(user.chat_muted_until.is_none());
    assert!(!user.leaderboard_banned);
    assert_eq!(user.xp, 0);
    assert_eq!(user.level, 1);
    assert_eq!(user.daily_streak, 0);
    assert!(user.daily_last_completed.is_none());
    assert_eq!(user.streak_freezes_left, 2);
    assert_eq!(user.profile_json, json!({}));
    assert!(user.anonymized_at.is_none());

    let mod_user: UserRecord = sqlx::query_as(
        "INSERT INTO users (idwick_sub, username, display_name, role)
         VALUES ($1, $2, $3, $4)
         RETURNING *",
    )
    .bind(format!("sub-mod-{suffix}"))
    .bind(format!("mod_{suffix}"))
    .bind("Moderator")
    .bind(UserRole::Moderator)
    .fetch_one(pool)
    .await?;
    assert_eq!(mod_user.role, UserRole::Moderator);

    let admin_user: UserRecord = sqlx::query_as(
        "INSERT INTO users (idwick_sub, username, display_name, role)
         VALUES ($1, $2, $3, $4)
         RETURNING *",
    )
    .bind(format!("sub-admin-{suffix}"))
    .bind(format!("admin_{suffix}"))
    .bind("Admin")
    .bind(UserRole::Admin)
    .fetch_one(pool)
    .await?;
    assert_eq!(admin_user.role, UserRole::Admin);

    Ok((user, mod_user, admin_user))
}

async fn verify_user_constraints(
    pool: &PgPool,
    existing: &UserRecord,
    suffix: &str,
) -> Result<(), Box<dyn Error>> {
    let invalid_cases = [
        (
            "negative xp",
            "INSERT INTO users (idwick_sub, username, display_name, xp) VALUES ($1, $2, 'Bad', -1)",
        ),
        (
            "level < 1",
            "INSERT INTO users (idwick_sub, username, display_name, level) VALUES ($1, $2, 'Bad', 0)",
        ),
        (
            "negative daily_streak",
            "INSERT INTO users (idwick_sub, username, display_name, daily_streak) VALUES ($1, $2, 'Bad', -1)",
        ),
        (
            "negative streak_freezes_left",
            "INSERT INTO users (idwick_sub, username, display_name, streak_freezes_left) VALUES ($1, $2, 'Bad', -1)",
        ),
    ];

    for (idx, (label, sql)) in invalid_cases.iter().enumerate() {
        let res = sqlx::query(sql)
            .bind(format!("sub-bad-{idx}-{suffix}"))
            .bind(format!("bad_{idx}_{suffix}"))
            .execute(pool)
            .await;
        assert!(res.is_err(), "expected {label} to violate CHECK constraint");
    }

    let dup_sub = sqlx::query(
        "INSERT INTO users (idwick_sub, username, display_name) VALUES ($1, $2, 'DupSub')",
    )
    .bind(&existing.idwick_sub)
    .bind(format!("dup_sub_{suffix}"))
    .execute(pool)
    .await;
    assert!(dup_sub.is_err(), "expected duplicate idwick_sub to fail");

    let dup_username = sqlx::query(
        "INSERT INTO users (idwick_sub, username, display_name) VALUES ($1, $2, 'DupUser')",
    )
    .bind(format!("sub-dup-user-{suffix}"))
    .bind(&existing.username)
    .execute(pool)
    .await;
    assert!(dup_username.is_err(), "expected duplicate username to fail");

    Ok(())
}

async fn verify_games_table(pool: &PgPool, suffix: &str) -> Result<String, Box<dyn Error>> {
    let slug = format!("tetris-{suffix}");
    let game: GameRecord = sqlx::query_as(
        "INSERT INTO games (slug, version, category, accent, config_json)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *",
    )
    .bind(&slug)
    .bind("1.0.0")
    .bind("puzzle")
    .bind("#FF5722")
    .bind(json!({"slug": slug, "modes": ["marathon"]}))
    .fetch_one(pool)
    .await?;

    assert_eq!(game.engine_version, 1);
    assert_eq!(game.current_season_id, 1);
    assert_eq!(game.admin_overrides_json, json!({}));
    assert!(game.is_enabled);
    assert!(!game.is_featured);
    assert_eq!(game.sort_order, 100);

    let bad_engine = sqlx::query(
        "INSERT INTO games (slug, version, engine_version, category, accent, config_json)
         VALUES ($1, '1.0.0', 0, 'puzzle', '#000000', '{}'::JSONB)",
    )
    .bind(format!("bad-engine-{suffix}"))
    .execute(pool)
    .await;
    assert!(
        bad_engine.is_err(),
        "expected engine_version < 1 to violate CHECK"
    );

    let bad_season = sqlx::query(
        "INSERT INTO games (slug, version, current_season_id, category, accent, config_json)
         VALUES ($1, '1.0.0', 0, 'puzzle', '#000000', '{}'::JSONB)",
    )
    .bind(format!("bad-season-{suffix}"))
    .execute(pool)
    .await;
    assert!(
        bad_season.is_err(),
        "expected current_season_id < 1 to violate CHECK"
    );

    Ok(slug)
}

async fn verify_platform_settings_fk(
    pool: &PgPool,
    admin_id: Uuid,
    suffix: &str,
) -> Result<String, Box<dyn Error>> {
    let invalid_fk = sqlx::query(
        "INSERT INTO platform_settings (key, value_json, updated_by)
         VALUES ($1, '{}'::JSONB, $2)",
    )
    .bind(format!("test_fk_{suffix}"))
    .bind(Uuid::now_v7())
    .execute(pool)
    .await;
    assert!(
        invalid_fk.is_err(),
        "expected non-existent updated_by to violate FK"
    );

    let custom_key = format!("test_setting_{suffix}");
    let setting: PlatformSettingRecord = sqlx::query_as(
        "INSERT INTO platform_settings (key, value_json, updated_by)
         VALUES ($1, $2, $3)
         RETURNING *",
    )
    .bind(&custom_key)
    .bind(json!({"ok": true}))
    .bind(admin_id)
    .fetch_one(pool)
    .await?;
    assert_eq!(setting.updated_by, Some(admin_id));

    Ok(custom_key)
}

#[tokio::test]
async fn migration_0001_applies_enforces_constraints_and_seeds_platform_settings()
-> Result<(), Box<dyn Error>> {
    let Some(pool) = connect_test_pool().await? else {
        return Ok(());
    };

    run_migrations(&pool).await?;
    run_migrations(&pool).await?;

    verify_user_indexes(&pool).await?;
    verify_seeded_platform_settings(&pool).await?;

    let suffix = Uuid::now_v7().simple().to_string();
    let (user, mod_user, admin_user) = verify_user_defaults_and_roles(&pool, &suffix).await?;
    verify_user_constraints(&pool, &user, &suffix).await?;
    let slug = verify_games_table(&pool, &suffix).await?;
    let custom_key = verify_platform_settings_fk(&pool, admin_user.id, &suffix).await?;

    sqlx::query("DELETE FROM platform_settings WHERE key = $1")
        .bind(&custom_key)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM games WHERE slug = $1")
        .bind(&slug)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM users WHERE id = ANY($1)")
        .bind(vec![user.id, mod_user.id, admin_user.id])
        .execute(&pool)
        .await?;

    Ok(())
}
