use std::error::Error;

use chrono::{Duration, Utc};
use serde_json::json;
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;

use gamehub_api::core::db::run_migrations;
use gamehub_api::core::models_pvp::{
    AiBrainStateRecord, DEFAULT_PVP_RATING, FriendshipRecord, FriendshipStatus,
    MAX_WEB_PUSH_SUBSCRIPTIONS, MatchParticipantRecord, NotificationChannelRecord, PvpMatchRecord,
    PvpRatingHistoryRecord, PvpRatingRecord, RatingStrategy, ReportStatus, ReportTargetType,
    UserReportRecord, canonical_friendship_pair,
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

#[test]
fn pvp_enum_serde_and_domain_invariants() -> Result<(), Box<dyn Error>> {
    assert!((DEFAULT_PVP_RATING - 1500.0).abs() < f64::EPSILON);
    assert_eq!(MAX_WEB_PUSH_SUBSCRIPTIONS, 5);

    let strategy: RatingStrategy = serde_json::from_str("\"glicko2_1v1\"")?;
    assert_eq!(strategy, RatingStrategy::Glicko21v1);
    assert_eq!(serde_json::to_string(&strategy)?, "\"glicko2_1v1\"");

    let ffa: RatingStrategy = serde_json::from_str("\"glicko2_ffa\"")?;
    assert_eq!(ffa, RatingStrategy::Glicko2Ffa);

    let team: RatingStrategy = serde_json::from_str("\"openskill_team\"")?;
    assert_eq!(team, RatingStrategy::OpenskillTeam);

    let seasonal: RatingStrategy = serde_json::from_str("\"seasonal_points\"")?;
    assert_eq!(seasonal, RatingStrategy::SeasonalPoints);

    let friendship: FriendshipStatus = serde_json::from_str("\"accepted\"")?;
    assert_eq!(friendship, FriendshipStatus::Accepted);

    let target: ReportTargetType = serde_json::from_str("\"chat_message\"")?;
    assert_eq!(target, ReportTargetType::ChatMessage);

    let status: ReportStatus = serde_json::from_str("\"dismissed\"")?;
    assert_eq!(status, ReportStatus::Dismissed);

    let u1 = Uuid::from_u128(10);
    let u2 = Uuid::from_u128(20);
    assert_eq!(canonical_friendship_pair(u2, u1), Some((u1, u2)));
    assert_eq!(canonical_friendship_pair(u1, u1), None);

    Ok(())
}

async fn verify_migration_0004_indexes(pool: &PgPool) -> Result<(), Box<dyn Error>> {
    let expected = [
        ("pvp_matches", "idx_pvp_matches_game_mode_finished"),
        ("match_participants", "idx_match_participants_user"),
        ("pvp_ratings", "idx_pvp_ratings_warmup"),
        ("pvp_rating_history", "idx_pvp_rating_history_user"),
        ("friendships", "idx_friendships_a"),
        ("friendships", "idx_friendships_b"),
        (
            "notification_channels",
            "idx_notification_channels_active_web_push",
        ),
        ("user_reports", "idx_user_reports_open"),
        ("user_reports", "idx_user_reports_target"),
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

async fn seed_two_users_and_game(
    pool: &PgPool,
    suffix: &str,
) -> Result<(Uuid, Uuid, String), Box<dyn Error>> {
    let user_1: Uuid = sqlx::query_scalar(
        "INSERT INTO users (idwick_sub, username, display_name)
         VALUES ($1, $2, 'PvP Player One')
         RETURNING id",
    )
    .bind(format!("sub-m0004-a-{suffix}"))
    .bind(format!("pvp_a_{suffix}"))
    .fetch_one(pool)
    .await?;

    let user_2: Uuid = sqlx::query_scalar(
        "INSERT INTO users (idwick_sub, username, display_name)
         VALUES ($1, $2, 'PvP Player Two')
         RETURNING id",
    )
    .bind(format!("sub-m0004-b-{suffix}"))
    .bind(format!("pvp_b_{suffix}"))
    .fetch_one(pool)
    .await?;

    let slug = format!("tetris-{suffix}");
    sqlx::query(
        "INSERT INTO games (slug, version, category, accent, config_json)
         VALUES ($1, '1.0.0', 'puzzle', '#FF9100', '{}'::JSONB)",
    )
    .bind(&slug)
    .execute(pool)
    .await?;

    Ok((user_1, user_2, slug))
}

async fn verify_pvp_matches_and_participants(
    pool: &PgPool,
    user_1: Uuid,
    slug: &str,
) -> Result<PvpMatchRecord, Box<dyn Error>> {
    let started_at = Utc::now() - Duration::seconds(90);
    let finished_at = Utc::now();

    let pvp_match: PvpMatchRecord = sqlx::query_as(
        "INSERT INTO pvp_matches (
            room_code, game_slug, mode_id, season_id, is_ranked, winner_seat, started_at, finished_at
         )
         VALUES ('ROOM42', $1, 'duel', 1, TRUE, 0, $2, $3)
         RETURNING *",
    )
    .bind(slug)
    .bind(started_at)
    .bind(finished_at)
    .fetch_one(pool)
    .await?;

    assert_eq!(pvp_match.id.get_version_num(), 7);
    assert!(pvp_match.is_ranked);
    assert_eq!(pvp_match.winner_seat, Some(0));

    let bad_time_order = sqlx::query(
        "INSERT INTO pvp_matches (
            room_code, game_slug, mode_id, season_id, started_at, finished_at
         )
         VALUES ('ROOM99', $1, 'duel', 1, $2, $3)",
    )
    .bind(slug)
    .bind(finished_at)
    .bind(started_at)
    .execute(pool)
    .await;
    assert!(
        bad_time_order.is_err(),
        "expected finished_at < started_at to violate chk_pvp_matches_time_order"
    );

    let participant: MatchParticipantRecord = sqlx::query_as(
        "INSERT INTO match_participants (
            match_id, seat, user_id, placement, score, rating_before, rating_delta
         )
         VALUES ($1, 0, $2, 1, 12500, 1500.0, 18.5)
         RETURNING *",
    )
    .bind(pvp_match.id)
    .bind(user_1)
    .fetch_one(pool)
    .await?;
    assert_eq!(participant.match_id, pvp_match.id);
    assert_eq!(participant.user_id, Some(user_1));
    assert!(!participant.disconnected);

    let guest_participant: MatchParticipantRecord = sqlx::query_as(
        "INSERT INTO match_participants (match_id, seat, guest_label, placement, score)
         VALUES ($1, 1, 'Guest #42', 2, 9400)
         RETURNING *",
    )
    .bind(pvp_match.id)
    .fetch_one(pool)
    .await?;
    assert!(guest_participant.user_id.is_none());
    assert_eq!(guest_participant.guest_label.as_deref(), Some("Guest #42"));

    let bad_identity = sqlx::query(
        "INSERT INTO match_participants (match_id, seat, placement)
         VALUES ($1, 2, 3)",
    )
    .bind(pvp_match.id)
    .execute(pool)
    .await;
    assert!(
        bad_identity.is_err(),
        "expected both user_id and guest_label NULL to violate chk_match_participant_identity"
    );

    let bad_placement = sqlx::query(
        "INSERT INTO match_participants (match_id, seat, guest_label, placement)
         VALUES ($1, 3, 'Guest Bad', 0)",
    )
    .bind(pvp_match.id)
    .execute(pool)
    .await;
    assert!(
        bad_placement.is_err(),
        "expected placement = 0 to violate CHECK (placement >= 1)"
    );

    Ok(pvp_match)
}

async fn verify_game_runs_match_fk(
    pool: &PgPool,
    user_1: Uuid,
    slug: &str,
    match_id: Uuid,
) -> Result<(), Box<dyn Error>> {
    // Verify fk_game_runs_match added in Migration 0004
    let run_id: Uuid = sqlx::query_scalar(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, seed, anticheat_status, match_id
         )
         VALUES ($1, $2, 'duel', 1, 1, 'desktop', 12500, 90000, 'pvp-seed', 'verified', $3)
         RETURNING id",
    )
    .bind(user_1)
    .bind(slug)
    .bind(match_id)
    .fetch_one(pool)
    .await?;
    assert_eq!(run_id.get_version_num(), 7);

    let bad_run_fk = sqlx::query(
        "INSERT INTO game_runs (
            user_id, game_slug, mode_id, engine_version, season_id,
            device_type, score, duration_ms, seed, anticheat_status, match_id
         )
         VALUES ($1, $2, 'duel', 1, 1, 'desktop', 100, 1000, 'bad-fk', 'verified', $3)",
    )
    .bind(user_1)
    .bind(slug)
    .bind(Uuid::now_v7())
    .execute(pool)
    .await;
    assert!(
        bad_run_fk.is_err(),
        "expected unknown match_id to violate fk_game_runs_match"
    );

    Ok(())
}

async fn verify_ratings_and_history(
    pool: &PgPool,
    user_1: Uuid,
    slug: &str,
    match_id: Uuid,
) -> Result<(), Box<dyn Error>> {
    let rating: PvpRatingRecord = sqlx::query_as(
        "INSERT INTO pvp_ratings (
            user_id, game_slug, mode_id, season_id, strategy, matches_played, wins
         )
         VALUES ($1, $2, 'duel', 1, $3, 1, 1)
         RETURNING *",
    )
    .bind(user_1)
    .bind(slug)
    .bind(RatingStrategy::Glicko21v1)
    .fetch_one(pool)
    .await?;

    assert!((rating.rating - DEFAULT_PVP_RATING).abs() < f64::EPSILON);
    assert_eq!(rating.strategy, RatingStrategy::Glicko21v1);
    assert_eq!(rating.params_json, json!({}));

    let bad_totals = sqlx::query(
        "INSERT INTO pvp_ratings (
            user_id, game_slug, mode_id, season_id, strategy, matches_played, wins, losses
         )
         VALUES ($1, $2, 'ffa', 1, 'glicko2_ffa', 1, 1, 1)",
    )
    .bind(user_1)
    .bind(slug)
    .execute(pool)
    .await;
    assert!(
        bad_totals.is_err(),
        "expected wins + losses + draws > matches_played to violate chk_pvp_ratings_match_totals"
    );

    let history: PvpRatingHistoryRecord = sqlx::query_as(
        "INSERT INTO pvp_rating_history (
            user_id, match_id, game_slug, mode_id, rating_after, delta, params_after_json
         )
         VALUES ($1, $2, $3, 'duel', 1518.5, 18.5, $4)
         RETURNING *",
    )
    .bind(user_1)
    .bind(match_id)
    .bind(slug)
    .bind(json!({ "rd": 280.0, "volatility": 0.06 }))
    .fetch_one(pool)
    .await?;

    assert_eq!(history.id.get_version_num(), 7);
    assert!((history.delta - 18.5).abs() < f64::EPSILON);

    Ok(())
}

async fn verify_friendships_ai_channels_and_reports(
    pool: &PgPool,
    user_1: Uuid,
    user_2: Uuid,
    slug: &str,
) -> Result<(), Box<dyn Error>> {
    let (user_a, user_b) =
        canonical_friendship_pair(user_1, user_2).ok_or("expected two distinct seeded users")?;

    let friendship: FriendshipRecord = sqlx::query_as(
        "INSERT INTO friendships (user_a_id, user_b_id, status, requester_id)
         VALUES ($1, $2, $3, $1)
         RETURNING *",
    )
    .bind(user_a)
    .bind(user_b)
    .bind(FriendshipStatus::Pending)
    .fetch_one(pool)
    .await?;
    assert_eq!(friendship.status, FriendshipStatus::Pending);

    let bad_order = sqlx::query(
        "INSERT INTO friendships (user_a_id, user_b_id, status, requester_id)
         VALUES ($1, $2, 'pending', $1)",
    )
    .bind(user_b)
    .bind(user_a)
    .execute(pool)
    .await;
    assert!(
        bad_order.is_err(),
        "expected user_a_id > user_b_id to violate chk_user_order"
    );

    let ai_state: AiBrainStateRecord = sqlx::query_as(
        "INSERT INTO ai_brain_states (game_slug, mode_id, variant, state_json)
         VALUES ($1, 'duel', 'hard', $2)
         RETURNING *",
    )
    .bind(slug)
    .bind(json!({ "weights": [0.5, -0.3], "games_trained": 120 }))
    .fetch_one(pool)
    .await?;
    assert_eq!(ai_state.variant, "hard");

    let channel: NotificationChannelRecord = sqlx::query_as(
        "INSERT INTO notification_channels (user_id, web_push_subscriptions, telegram_chat_id)
         VALUES ($1, $2, 987654321)
         RETURNING *",
    )
    .bind(user_1)
    .bind(json!([{"endpoint": "https://fcm.googleapis.com/fcm/send/demo"}]))
    .fetch_one(pool)
    .await?;
    assert_eq!(channel.telegram_chat_id, Some(987_654_321));

    let too_many_subs = sqlx::query(
        "INSERT INTO notification_channels (user_id, web_push_subscriptions)
         VALUES ($1, $2)",
    )
    .bind(user_2)
    .bind(json!([{}, {}, {}, {}, {}, {}]))
    .execute(pool)
    .await;
    assert!(
        too_many_subs.is_err(),
        "expected >5 web_push_subscriptions to violate CHECK"
    );

    let report: UserReportRecord = sqlx::query_as(
        "INSERT INTO user_reports (
            reporter_id, target_type, target_id, reason, details, evidence_snapshot_json
         )
         VALUES ($1, $2, $3, 'harassment', 'toxic chat', $4)
         RETURNING *",
    )
    .bind(user_1)
    .bind(ReportTargetType::ChatMessage)
    .bind("msg-001")
    .bind(json!({ "room": "ROOM42", "text": "redacted" }))
    .fetch_one(pool)
    .await?;
    assert_eq!(report.id.get_version_num(), 7);
    assert_eq!(report.status, ReportStatus::Open);
    assert!(report.resolved_at.is_none());

    let bad_resolved_report = sqlx::query(
        "INSERT INTO user_reports (reporter_id, target_type, target_id, reason, status)
         VALUES ($1, 'user', 'target-1', 'cheating', 'resolved')",
    )
    .bind(user_1)
    .execute(pool)
    .await;
    assert!(
        bad_resolved_report.is_err(),
        "expected resolved report without resolved_at to violate chk_user_reports_resolution"
    );

    Ok(())
}

#[tokio::test]
async fn migration_0004_schema_and_constraints_work_on_postgres_18() -> Result<(), Box<dyn Error>> {
    let Some(pool) = connect_test_pool().await? else {
        return Ok(());
    };

    run_migrations(&pool).await?;
    verify_migration_0004_indexes(&pool).await?;

    let suffix = Uuid::now_v7().simple().to_string();
    let (user_1, user_2, slug) = seed_two_users_and_game(&pool, &suffix).await?;

    let pvp_match = verify_pvp_matches_and_participants(&pool, user_1, &slug).await?;
    verify_game_runs_match_fk(&pool, user_1, &slug, pvp_match.id).await?;
    verify_ratings_and_history(&pool, user_1, &slug, pvp_match.id).await?;
    verify_friendships_ai_channels_and_reports(&pool, user_1, user_2, &slug).await?;

    Ok(())
}
