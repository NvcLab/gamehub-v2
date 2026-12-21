use std::error::Error;

use chrono::NaiveDate;
use serde_json::json;
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;

use gamehub_api::core::db::run_migrations;
use gamehub_api::core::models_runs::{
    AnticheatStatus, BestScoreRecord, DeviceType, GameRunRecord, GameSaveRecord,
    MAX_GAME_SAVE_PAYLOAD_BYTES, MAX_REPLAY_BLOB_BYTES, UserGameStatsRecord,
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

async fn verify_migration_0002_indexes(pool: &PgPool) -> Result<(), Box<dyn Error>> {
    let expected = [
        ("game_runs", "idx_runs_period_warmup"),
        ("game_runs", "idx_runs_daily_warmup"),
        ("game_runs", "idx_runs_user_history"),
        ("game_runs", "idx_runs_flagged_queue"),
        ("game_runs", "idx_runs_replay_dedup"),
        ("best_scores", "idx_best_scores_warmup"),
        ("user_game_stats", "idx_user_game_stats_recent"),
    ];

    for (table, expected_index) in expected {
        let indexes: Vec<String> = sqlx::query_scalar(
            "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1",
        )
        .bind(table)
        .fetch_all(pool)
        .await?;

        assert!(
            indexes.iter().any(|name| name == expected_index),
            "missing index {expected_index} on {table}, found: {indexes:?}"
        );
    }

    Ok(())
}

async fn seed_user_and_game(pool: &PgPool, suffix: &str) -> Result<(Uuid, String), Box<dyn Error>> {
    let user_id: Uuid = sqlx::query_scalar(
        "INSERT INTO users (idwick_sub, username, display_name)
         VALUES ($1, $2, 'Runs Tester')
         RETURNING id",
    )
    .bind(format!("sub-m0002-{suffix}"))
    .bind(format!("runs_tester_{suffix}"))
    .fetch_one(pool)
    .await?;

    let slug = format!("snake-{suffix}");
    sqlx::query(
        "INSERT INTO games (slug, version, category, accent, config_json)
         VALUES ($1, '1.0.0', 'arcade', '#00E676', '{}'::JSONB)",
    )
    .bind(&slug)
    .execute(pool)
    .await?;

    Ok((user_id, slug))
}

async fn verify_game_runs_basics_and_daily_constraint(
    pool: &PgPool,
    user_id: Uuid,
    slug: &str,
) -> Result<GameRunRecord, Box<dyn Error>> {
    let run: GameRunRecord = sqlx::query_as(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, seed, anticheat_status
         )
         VALUES ($1, $2, 'classic', 1, 1, $3, 4200, 0, 'seed-1', $4)
         RETURNING *",
    )
    .bind(user_id)
    .bind(slug)
    .bind(DeviceType::Desktop)
    .bind(AnticheatStatus::Verified)
    .fetch_one(pool)
    .await?;

    assert_eq!(run.id.get_version_num(), 7);
    assert!(!run.is_daily);
    assert!(run.daily_date.is_none());
    assert_eq!(run.metadata_json, json!({}));
    assert_eq!(run.device_type, DeviceType::Desktop);
    assert_eq!(run.anticheat_status, AnticheatStatus::Verified);

    let daily_date = NaiveDate::from_ymd_opt(2026, 2, 14).ok_or("invalid test NaiveDate")?;
    let daily_run: GameRunRecord = sqlx::query_as(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, is_daily, daily_date, seed, anticheat_status
         )
         VALUES ($1, $2, 'classic', 1, 1, $3, 5100, 61000, TRUE, $4, 'daily-seed', $5)
         RETURNING *",
    )
    .bind(user_id)
    .bind(slug)
    .bind(DeviceType::Mobile)
    .bind(daily_date)
    .bind(AnticheatStatus::Flagged)
    .fetch_one(pool)
    .await?;
    assert!(daily_run.is_daily);
    assert_eq!(daily_run.daily_date, Some(daily_date));
    assert_eq!(daily_run.anticheat_status, AnticheatStatus::Flagged);

    let bad_daily_missing_date = sqlx::query(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, is_daily, daily_date, seed, anticheat_status
         )
         VALUES ($1, $2, 'classic', 1, 1, 'desktop', 100, 1000, TRUE, NULL, 's', 'verified')",
    )
    .bind(user_id)
    .bind(slug)
    .execute(pool)
    .await;
    assert!(
        bad_daily_missing_date.is_err(),
        "expected is_daily=TRUE with daily_date=NULL to violate chk_daily_date"
    );

    let bad_non_daily_with_date = sqlx::query(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, is_daily, daily_date, seed, anticheat_status
         )
         VALUES ($1, $2, 'classic', 1, 1, 'desktop', 100, 1000, FALSE, $3, 's', 'verified')",
    )
    .bind(user_id)
    .bind(slug)
    .bind(daily_date)
    .execute(pool)
    .await;
    assert!(
        bad_non_daily_with_date.is_err(),
        "expected is_daily=FALSE with non-NULL daily_date to violate chk_daily_date"
    );

    let bad_duration = sqlx::query(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, seed, anticheat_status
         )
         VALUES ($1, $2, 'classic', 1, 1, 'desktop', 100, -1, 's', 'verified')",
    )
    .bind(user_id)
    .bind(slug)
    .execute(pool)
    .await;
    assert!(
        bad_duration.is_err(),
        "expected negative duration_ms to violate CHECK"
    );

    Ok(run)
}

async fn verify_replay_blob_and_dedup(
    pool: &PgPool,
    user_id: Uuid,
    slug: &str,
) -> Result<(), Box<dyn Error>> {
    let max_blob = vec![0xAB_u8; MAX_REPLAY_BLOB_BYTES];
    let sha_a = vec![0x11_u8; 32];

    let max_run: GameRunRecord = sqlx::query_as(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, seed, replay_sha256, replay_blob, anticheat_status
         )
         VALUES ($1, $2, 'marathon', 1, 1, 'desktop', 9000, 120000, 'seed-max', $3, $4, 'verified')
         RETURNING *",
    )
    .bind(user_id)
    .bind(slug)
    .bind(&sha_a)
    .bind(&max_blob)
    .fetch_one(pool)
    .await?;
    assert_eq!(
        max_run.replay_blob.as_ref().map(Vec::len),
        Some(MAX_REPLAY_BLOB_BYTES)
    );
    assert_eq!(max_run.replay_sha256.as_deref(), Some(sha_a.as_slice()));

    let oversized_blob = vec![0xCD_u8; MAX_REPLAY_BLOB_BYTES + 1];
    let oversized_res = sqlx::query(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, seed, replay_blob, anticheat_status
         )
         VALUES ($1, $2, 'marathon', 1, 1, 'desktop', 9001, 120000, 'seed-big', $3, 'verified')",
    )
    .bind(user_id)
    .bind(slug)
    .bind(&oversized_blob)
    .execute(pool)
    .await;
    assert!(
        oversized_res.is_err(),
        "expected replay_blob > 65536 bytes to violate CHECK"
    );

    let dup_sha = sqlx::query(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, seed, replay_sha256, anticheat_status
         )
         VALUES ($1, $2, 'marathon', 1, 1, 'desktop', 9002, 120000, 'seed-dup', $3, 'rejected')",
    )
    .bind(user_id)
    .bind(slug)
    .bind(&sha_a)
    .execute(pool)
    .await;
    assert!(
        dup_sha.is_err(),
        "expected duplicate replay_sha256 in same (user_id, game_slug, mode_id) to fail"
    );

    let different_mode_sha: GameRunRecord = sqlx::query_as(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, seed, replay_sha256, anticheat_status
         )
         VALUES ($1, $2, 'sprint', 1, 1, 'desktop', 9003, 120000, 'seed-other-mode', $3, $4)
         RETURNING *",
    )
    .bind(user_id)
    .bind(slug)
    .bind(&sha_a)
    .bind(AnticheatStatus::Rejected)
    .fetch_one(pool)
    .await?;
    assert_eq!(
        different_mode_sha.anticheat_status,
        AnticheatStatus::Rejected
    );

    Ok(())
}

async fn verify_best_scores(
    pool: &PgPool,
    user_id: Uuid,
    slug: &str,
    run_id: Uuid,
) -> Result<(), Box<dyn Error>> {
    let best: BestScoreRecord = sqlx::query_as(
        "INSERT INTO best_scores (
            user_id, game_slug, mode_id, season_id, device_type, best_score, best_run_id
         )
         VALUES ($1, $2, 'classic', 1, $3, 4200, $4)
         RETURNING *",
    )
    .bind(user_id)
    .bind(slug)
    .bind(DeviceType::Desktop)
    .bind(run_id)
    .fetch_one(pool)
    .await?;
    assert_eq!(best.best_score, 4200);
    assert_eq!(best.best_run_id, run_id);

    let dup_pk = sqlx::query(
        "INSERT INTO best_scores (
            user_id, game_slug, mode_id, season_id, device_type, best_score, best_run_id
         )
         VALUES ($1, $2, 'classic', 1, 'desktop', 5000, $3)",
    )
    .bind(user_id)
    .bind(slug)
    .bind(run_id)
    .execute(pool)
    .await;
    assert!(dup_pk.is_err(), "expected duplicate best_scores PK to fail");

    let invalid_fk = sqlx::query(
        "INSERT INTO best_scores (
            user_id, game_slug, mode_id, season_id, device_type, best_score, best_run_id
         )
         VALUES ($1, $2, 'classic', 1, 'mobile', 5000, $3)",
    )
    .bind(user_id)
    .bind(slug)
    .bind(Uuid::now_v7())
    .execute(pool)
    .await;
    assert!(
        invalid_fk.is_err(),
        "expected non-existent best_run_id to violate FK"
    );

    Ok(())
}

async fn verify_user_game_stats(
    pool: &PgPool,
    user_id: Uuid,
    slug: &str,
) -> Result<(), Box<dyn Error>> {
    let stats: UserGameStatsRecord = sqlx::query_as(
        "INSERT INTO user_game_stats (user_id, game_slug)
         VALUES ($1, $2)
         RETURNING *",
    )
    .bind(user_id)
    .bind(slug)
    .fetch_one(pool)
    .await?;
    assert_eq!(stats.playtime_sec, 0);
    assert_eq!(stats.sessions_count, 0);

    let neg_playtime = sqlx::query(
        "UPDATE user_game_stats SET playtime_sec = -1 WHERE user_id = $1 AND game_slug = $2",
    )
    .bind(user_id)
    .bind(slug)
    .execute(pool)
    .await;
    assert!(
        neg_playtime.is_err(),
        "expected negative playtime_sec to violate CHECK"
    );

    let neg_sessions = sqlx::query(
        "UPDATE user_game_stats SET sessions_count = -1 WHERE user_id = $1 AND game_slug = $2",
    )
    .bind(user_id)
    .bind(slug)
    .execute(pool)
    .await;
    assert!(
        neg_sessions.is_err(),
        "expected negative sessions_count to violate CHECK"
    );

    Ok(())
}

async fn verify_game_saves(pool: &PgPool, user_id: Uuid, slug: &str) -> Result<(), Box<dyn Error>> {
    let save: GameSaveRecord = sqlx::query_as(
        "INSERT INTO game_saves (user_id, game_slug, schema_version, payload_json)
         VALUES ($1, $2, 1, $3)
         RETURNING *",
    )
    .bind(user_id)
    .bind(slug)
    .bind(json!({"level": 4, "inventory": ["key"]}))
    .fetch_one(pool)
    .await?;
    assert_eq!(save.schema_version, 1);
    assert_eq!(save.revision, 1);
    assert_eq!(save.device_label, "");

    let bad_schema = sqlx::query(
        "UPDATE game_saves SET schema_version = 0 WHERE user_id = $1 AND game_slug = $2",
    )
    .bind(user_id)
    .bind(slug)
    .execute(pool)
    .await;
    assert!(
        bad_schema.is_err(),
        "expected schema_version < 1 to violate CHECK"
    );

    let bad_revision =
        sqlx::query("UPDATE game_saves SET revision = 0 WHERE user_id = $1 AND game_slug = $2")
            .bind(user_id)
            .bind(slug)
            .execute(pool)
            .await;
    assert!(
        bad_revision.is_err(),
        "expected revision < 1 to violate CHECK"
    );

    let oversized_payload = json!({ "blob": "a".repeat(MAX_GAME_SAVE_PAYLOAD_BYTES) });
    let bad_payload = sqlx::query(
        "UPDATE game_saves SET payload_json = $3 WHERE user_id = $1 AND game_slug = $2",
    )
    .bind(user_id)
    .bind(slug)
    .bind(&oversized_payload)
    .execute(pool)
    .await;
    assert!(
        bad_payload.is_err(),
        "expected payload_json > 262144 bytes to violate CHECK"
    );

    let max_ok_payload = json!({ "blob": "b".repeat(MAX_GAME_SAVE_PAYLOAD_BYTES - 16) });
    let updated: GameSaveRecord = sqlx::query_as(
        "UPDATE game_saves
         SET revision = revision + 1, device_label = 'Desktop Chrome', payload_json = $3
         WHERE user_id = $1 AND game_slug = $2
         RETURNING *",
    )
    .bind(user_id)
    .bind(slug)
    .bind(&max_ok_payload)
    .fetch_one(pool)
    .await?;
    assert_eq!(updated.revision, 2);
    assert_eq!(updated.device_label, "Desktop Chrome");

    Ok(())
}

#[tokio::test]
async fn migration_0002_applies_and_enforces_runs_leaderboards_stats_and_saves_constraints()
-> Result<(), Box<dyn Error>> {
    let Some(pool) = connect_test_pool().await? else {
        return Ok(());
    };

    run_migrations(&pool).await?;
    run_migrations(&pool).await?;

    verify_migration_0002_indexes(&pool).await?;

    let suffix = Uuid::now_v7().simple().to_string();
    let (user_id, slug) = seed_user_and_game(&pool, &suffix).await?;

    let first_run = verify_game_runs_basics_and_daily_constraint(&pool, user_id, &slug).await?;
    verify_replay_blob_and_dedup(&pool, user_id, &slug).await?;
    verify_best_scores(&pool, user_id, &slug, first_run.id).await?;
    verify_user_game_stats(&pool, user_id, &slug).await?;
    verify_game_saves(&pool, user_id, &slug).await?;

    sqlx::query("DELETE FROM game_saves WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM user_game_stats WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM best_scores WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM game_runs WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM games WHERE slug = $1")
        .bind(&slug)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;

    Ok(())
}
