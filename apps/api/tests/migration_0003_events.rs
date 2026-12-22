use std::error::Error;
use std::sync::{Arc, Mutex, PoisonError};

use chrono::{NaiveDate, Utc};
use serde_json::json;
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;

use gamehub_api::core::db::run_migrations;
use gamehub_api::core::error::AppError;
use gamehub_api::core::events::{
    DomainEvent, DomainEventBus, DomainEventFuture, DomainEventSubscriber,
};
use gamehub_api::core::models_progression::{
    AchievementKind, AchievementRecord, DailyChallengeRecord, NotificationKind, NotificationRecord,
    SeasonalXpRecord, UnlockSource, UserAchievementRecord, UserUnlockRecord,
};

struct RecordingSubscriber {
    name: &'static str,
    events: Mutex<Vec<DomainEvent>>,
}

impl RecordingSubscriber {
    const fn new(name: &'static str) -> Self {
        Self {
            name,
            events: Mutex::new(Vec::new()),
        }
    }

    fn received(&self) -> Vec<DomainEvent> {
        self.events
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

impl DomainEventSubscriber for RecordingSubscriber {
    fn name(&self) -> &'static str {
        self.name
    }

    fn handle<'a>(&'a self, event: &'a DomainEvent) -> DomainEventFuture<'a> {
        Box::pin(async move {
            self.events
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(event.clone());
            Ok(())
        })
    }
}

struct FailingSubscriber {
    name: &'static str,
    code: &'static str,
}

impl DomainEventSubscriber for FailingSubscriber {
    fn name(&self) -> &'static str {
        self.name
    }

    fn handle<'a>(&'a self, _event: &'a DomainEvent) -> DomainEventFuture<'a> {
        Box::pin(async move {
            match self.code {
                "service_unavailable" => Err(AppError::service_unavailable("downstream timeout")),
                _ => Err(AppError::internal("simulated subscriber failure")),
            }
        })
    }
}

struct ReentrantPublisherSubscriber {
    bus: Arc<DomainEventBus>,
}

impl DomainEventSubscriber for ReentrantPublisherSubscriber {
    fn name(&self) -> &'static str {
        "reentrant_xp_subscriber"
    }

    fn handle<'a>(&'a self, event: &'a DomainEvent) -> DomainEventFuture<'a> {
        Box::pin(async move {
            if let DomainEvent::RunVerified {
                user_id, season_id, ..
            } = event
            {
                self.bus
                    .publish(DomainEvent::LevelUp {
                        user_id: *user_id,
                        is_seasonal: true,
                        season_id: Some(*season_id),
                        old_level: 1,
                        new_level: 2,
                    })
                    .await;
            }
            Ok(())
        })
    }
}

fn sample_events() -> Result<Vec<DomainEvent>, Box<dyn Error>> {
    let user_id = Uuid::now_v7();
    let friend_id = Uuid::now_v7();
    let daily_date = NaiveDate::from_ymd_opt(2026, 3, 15).ok_or("invalid test NaiveDate")?;

    Ok(vec![
        DomainEvent::RunVerified {
            run_id: Uuid::now_v7(),
            user_id,
            game_slug: "snake".to_owned(),
            mode_id: "classic".to_owned(),
            season_id: 1,
            score: 4200,
            duration_ms: 48_000,
            is_daily: true,
            daily_date: Some(daily_date),
            is_new_best: true,
            metadata: json!({ "apples": 42 }),
        },
        DomainEvent::MatchFinished {
            match_id: Uuid::now_v7(),
            game_slug: "snake".to_owned(),
            mode_id: "duel".to_owned(),
            season_id: 1,
            is_ranked: true,
            participant_user_ids: vec![user_id, friend_id],
            winner_user_id: Some(user_id),
        },
        DomainEvent::LevelUp {
            user_id,
            is_seasonal: false,
            season_id: None,
            old_level: 4,
            new_level: 5,
        },
        DomainEvent::AchievementUnlocked {
            user_id,
            achievement_id: "snake_century".to_owned(),
            tier: 1,
            xp_reward: 100,
            unlock_item_id: Some("frame_neon_viper".to_owned()),
        },
        DomainEvent::FriendAccepted { user_id, friend_id },
    ])
}

#[tokio::test]
async fn domain_event_bus_zero_subscribers_succeeds() -> Result<(), Box<dyn Error>> {
    let bus = DomainEventBus::default();
    assert_eq!(bus.subscriber_count(), 0);

    for event in sample_events()? {
        let errors = bus.publish_and_collect_errors(event.clone()).await;
        assert!(errors.is_empty());
        bus.publish(event).await;
    }

    Ok(())
}

#[tokio::test]
async fn domain_event_bus_delivers_all_five_variants_to_multiple_subscribers()
-> Result<(), Box<dyn Error>> {
    let bus = DomainEventBus::new();
    let sub_a = Arc::new(RecordingSubscriber::new("progression_xp"));
    let sub_b = Arc::new(RecordingSubscriber::new("achievements_engine"));
    bus.subscribe(Arc::clone(&sub_a) as Arc<dyn DomainEventSubscriber>);
    bus.subscribe(Arc::clone(&sub_b) as Arc<dyn DomainEventSubscriber>);
    assert_eq!(bus.subscriber_count(), 2);

    let events = sample_events()?;
    assert_eq!(events.len(), 5);
    assert_eq!(
        events.iter().map(DomainEvent::kind).collect::<Vec<_>>(),
        vec![
            "run_verified",
            "match_finished",
            "level_up",
            "achievement_unlocked",
            "friend_accepted",
        ]
    );

    for event in &events {
        let errors = bus.publish_and_collect_errors(event.clone()).await;
        assert!(errors.is_empty());
    }

    assert_eq!(sub_a.received(), events);
    assert_eq!(sub_b.received(), events);

    Ok(())
}

#[tokio::test]
async fn domain_event_bus_isolates_subscriber_errors() -> Result<(), Box<dyn Error>> {
    let bus = DomainEventBus::new();
    let failing_first = Arc::new(FailingSubscriber {
        name: "broken_first",
        code: "internal_error",
    });
    let healthy_middle = Arc::new(RecordingSubscriber::new("healthy_middle"));
    let failing_third = Arc::new(FailingSubscriber {
        name: "broken_third",
        code: "service_unavailable",
    });
    let healthy_last = Arc::new(RecordingSubscriber::new("healthy_last"));

    bus.subscribe(failing_first);
    bus.subscribe(Arc::clone(&healthy_middle) as Arc<dyn DomainEventSubscriber>);
    bus.subscribe(failing_third);
    bus.subscribe(Arc::clone(&healthy_last) as Arc<dyn DomainEventSubscriber>);

    let event = DomainEvent::FriendAccepted {
        user_id: Uuid::now_v7(),
        friend_id: Uuid::now_v7(),
    };

    let errors = bus.publish_and_collect_errors(event.clone()).await;
    assert_eq!(errors.len(), 2);
    assert_eq!(errors[0].subscriber, "broken_first");
    assert_eq!(errors[0].error.code(), "internal_error");
    assert_eq!(errors[1].subscriber, "broken_third");
    assert_eq!(errors[1].error.code(), "service_unavailable");

    assert_eq!(healthy_middle.received(), vec![event.clone()]);
    assert_eq!(healthy_last.received(), vec![event.clone()]);

    bus.publish(event.clone()).await;
    assert_eq!(healthy_middle.received().len(), 2);
    assert_eq!(healthy_last.received().len(), 2);

    Ok(())
}

#[tokio::test]
async fn domain_event_bus_supports_reentrant_publish() -> Result<(), Box<dyn Error>> {
    let bus = Arc::new(DomainEventBus::new());
    let recorder = Arc::new(RecordingSubscriber::new("audit_recorder"));

    bus.subscribe(Arc::new(ReentrantPublisherSubscriber {
        bus: Arc::clone(&bus),
    }));
    bus.subscribe(Arc::clone(&recorder) as Arc<dyn DomainEventSubscriber>);

    let user_id = Uuid::now_v7();
    let run_event = DomainEvent::RunVerified {
        run_id: Uuid::now_v7(),
        user_id,
        game_slug: "snake".to_owned(),
        mode_id: "classic".to_owned(),
        season_id: 2,
        score: 1200,
        duration_ms: 25_000,
        is_daily: false,
        daily_date: None,
        is_new_best: false,
        metadata: json!({}),
    };

    let errors = bus.publish_and_collect_errors(run_event.clone()).await;
    assert!(errors.is_empty());

    let received = recorder.received();
    assert_eq!(received.len(), 2);
    assert_eq!(received[0].kind(), "level_up");
    assert_eq!(received[1], run_event);

    Ok(())
}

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

async fn verify_migration_0003_indexes(pool: &PgPool) -> Result<(), Box<dyn Error>> {
    let expected = [
        ("user_achievements", "idx_user_achievements_rarity"),
        ("seasonal_xp", "idx_seasonal_xp_lb"),
        ("notifications", "idx_notifications_unread"),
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
         VALUES ($1, $2, 'Progression Tester')
         RETURNING id",
    )
    .bind(format!("sub-m0003-{suffix}"))
    .bind(format!("prog_tester_{suffix}"))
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

async fn verify_daily_challenges(pool: &PgPool, slug: &str) -> Result<(), Box<dyn Error>> {
    let daily_date = NaiveDate::from_ymd_opt(2026, 3, 20).ok_or("invalid test NaiveDate")?;

    let challenge: DailyChallengeRecord = sqlx::query_as(
        "INSERT INTO daily_challenges (daily_date, game_slug, mode_id, seed)
         VALUES ($1, $2, 'classic', 'hmac-seed-001')
         RETURNING *",
    )
    .bind(daily_date)
    .bind(slug)
    .fetch_one(pool)
    .await?;

    assert_eq!(challenge.daily_date, daily_date);
    assert_eq!(challenge.game_slug, slug);
    assert_eq!(challenge.mode_id, "classic");
    assert_eq!(challenge.seed, "hmac-seed-001");
    assert_eq!(challenge.config_json, json!({}));

    let dup_pk = sqlx::query(
        "INSERT INTO daily_challenges (daily_date, game_slug, mode_id, seed)
         VALUES ($1, $2, 'classic', 'hmac-seed-002')",
    )
    .bind(daily_date)
    .bind(slug)
    .execute(pool)
    .await;
    assert!(
        dup_pk.is_err(),
        "expected duplicate daily_challenges PK to fail"
    );

    let bad_fk = sqlx::query(
        "INSERT INTO daily_challenges (daily_date, game_slug, mode_id, seed)
         VALUES ($1, 'missing-game-slug', 'classic', 'hmac-seed-003')",
    )
    .bind(daily_date)
    .execute(pool)
    .await;
    assert!(bad_fk.is_err(), "expected unknown game_slug to violate FK");

    Ok(())
}

async fn verify_achievements(
    pool: &PgPool,
    slug: &str,
    suffix: &str,
) -> Result<Vec<String>, Box<dyn Error>> {
    let platform_id = format!("platform_first_run_{suffix}");
    let tiered_id = format!("snake_marathon_{suffix}");
    let secret_id = format!("snake_easter_egg_{suffix}");

    let platform_ach: AchievementRecord = sqlx::query_as(
        "INSERT INTO achievements (id, game_slug, kind, icon, rule_json, locales_json)
         VALUES ($1, NULL, $2, 'trophy', $3, $4)
         RETURNING *",
    )
    .bind(&platform_id)
    .bind(AchievementKind::OneShot)
    .bind(json!({"metric": "runs_total", "op": ">=", "target": 1}))
    .bind(json!({"en": {"title": "First Steps"}, "ru": {"title": "Первые шаги"}}))
    .fetch_one(pool)
    .await?;
    assert!(platform_ach.game_slug.is_none());
    assert_eq!(platform_ach.kind, AchievementKind::OneShot);
    assert_eq!(platform_ach.xp_reward, 50);
    assert_eq!(platform_ach.tiers_json, json!([]));

    let tiered_ach: AchievementRecord = sqlx::query_as(
        "INSERT INTO achievements (id, game_slug, kind, tiers_json, xp_reward, icon, rule_json, locales_json)
         VALUES ($1, $2, $3, $4, 150, 'flame', $5, $6)
         RETURNING *",
    )
    .bind(&tiered_id)
    .bind(slug)
    .bind(AchievementKind::Tiered)
    .bind(json!([{"tier": 1, "target": 10}, {"tier": 2, "target": 50}]))
    .bind(json!({"metric": "matches_played", "op": ">="}))
    .bind(json!({"en": {"title": "Marathon"}, "ru": {"title": "Марафон"}}))
    .fetch_one(pool)
    .await?;
    assert_eq!(tiered_ach.game_slug.as_deref(), Some(slug));
    assert_eq!(tiered_ach.kind, AchievementKind::Tiered);
    assert_eq!(tiered_ach.xp_reward, 150);

    let secret_ach: AchievementRecord = sqlx::query_as(
        "INSERT INTO achievements (id, game_slug, kind, xp_reward, icon, rule_json, locales_json)
         VALUES ($1, $2, $3, 0, 'sparkles', $4, $5)
         RETURNING *",
    )
    .bind(&secret_id)
    .bind(slug)
    .bind(AchievementKind::Secret)
    .bind(json!({"metric": "secret_code", "op": "==", "target": 1}))
    .bind(json!({"en": {"title": "Hidden"}, "ru": {"title": "Секрет"}}))
    .fetch_one(pool)
    .await?;
    assert_eq!(secret_ach.kind, AchievementKind::Secret);
    assert_eq!(secret_ach.xp_reward, 0);

    let neg_xp = sqlx::query(
        "INSERT INTO achievements (id, kind, xp_reward, icon, rule_json, locales_json)
         VALUES ($1, 'one_shot', -1, 'trophy', '{}'::JSONB, '{}'::JSONB)",
    )
    .bind(format!("bad_xp_{suffix}"))
    .execute(pool)
    .await;
    assert!(
        neg_xp.is_err(),
        "expected negative xp_reward to violate CHECK"
    );

    Ok(vec![platform_id, tiered_id, secret_id])
}

async fn verify_user_achievements(
    pool: &PgPool,
    user_id: Uuid,
    tiered_id: &str,
) -> Result<(), Box<dyn Error>> {
    let progress: UserAchievementRecord = sqlx::query_as(
        "INSERT INTO user_achievements (user_id, achievement_id)
         VALUES ($1, $2)
         RETURNING *",
    )
    .bind(user_id)
    .bind(tiered_id)
    .fetch_one(pool)
    .await?;
    assert_eq!(progress.tier_unlocked, 0);
    assert_eq!(progress.progress_value, 0);
    assert!(progress.unlocked_at.is_none());

    let unlocked_at = Utc::now();
    let unlocked: UserAchievementRecord = sqlx::query_as(
        "UPDATE user_achievements
         SET tier_unlocked = 2, progress_value = 50, unlocked_at = $3
         WHERE user_id = $1 AND achievement_id = $2
         RETURNING *",
    )
    .bind(user_id)
    .bind(tiered_id)
    .bind(unlocked_at)
    .fetch_one(pool)
    .await?;
    assert_eq!(unlocked.tier_unlocked, 2);
    assert_eq!(unlocked.progress_value, 50);
    assert!(unlocked.unlocked_at.is_some());

    let dup_user_ach = sqlx::query(
        "INSERT INTO user_achievements (user_id, achievement_id)
         VALUES ($1, $2)",
    )
    .bind(user_id)
    .bind(tiered_id)
    .execute(pool)
    .await;
    assert!(
        dup_user_ach.is_err(),
        "expected duplicate user_achievements PK to fail"
    );

    let bad_tier = sqlx::query(
        "UPDATE user_achievements SET tier_unlocked = -1 WHERE user_id = $1 AND achievement_id = $2",
    )
    .bind(user_id)
    .bind(tiered_id)
    .execute(pool)
    .await;
    assert!(
        bad_tier.is_err(),
        "expected negative tier_unlocked to violate CHECK"
    );

    let bad_progress = sqlx::query(
        "UPDATE user_achievements SET progress_value = -1 WHERE user_id = $1 AND achievement_id = $2",
    )
    .bind(user_id)
    .bind(tiered_id)
    .execute(pool)
    .await;
    assert!(
        bad_progress.is_err(),
        "expected negative progress_value to violate CHECK"
    );

    Ok(())
}

async fn verify_seasonal_xp(pool: &PgPool, user_id: Uuid) -> Result<(), Box<dyn Error>> {
    let record: SeasonalXpRecord = sqlx::query_as(
        "INSERT INTO seasonal_xp (user_id, season_id)
         VALUES ($1, 1)
         RETURNING *",
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;
    assert_eq!(record.season_id, 1);
    assert_eq!(record.xp, 0);
    assert_eq!(record.level, 1);

    let dup_pk = sqlx::query(
        "INSERT INTO seasonal_xp (user_id, season_id, xp, level)
         VALUES ($1, 1, 100, 2)",
    )
    .bind(user_id)
    .execute(pool)
    .await;
    assert!(dup_pk.is_err(), "expected duplicate seasonal_xp PK to fail");

    let bad_season = sqlx::query("INSERT INTO seasonal_xp (user_id, season_id) VALUES ($1, 0)")
        .bind(user_id)
        .execute(pool)
        .await;
    assert!(
        bad_season.is_err(),
        "expected season_id < 1 to violate CHECK"
    );

    let bad_xp = sqlx::query("UPDATE seasonal_xp SET xp = -5 WHERE user_id = $1 AND season_id = 1")
        .bind(user_id)
        .execute(pool)
        .await;
    assert!(bad_xp.is_err(), "expected negative xp to violate CHECK");

    let bad_level =
        sqlx::query("UPDATE seasonal_xp SET level = 0 WHERE user_id = $1 AND season_id = 1")
            .bind(user_id)
            .execute(pool)
            .await;
    assert!(bad_level.is_err(), "expected level < 1 to violate CHECK");

    Ok(())
}

async fn verify_user_unlocks_and_notifications(
    pool: &PgPool,
    user_id: Uuid,
) -> Result<(), Box<dyn Error>> {
    let sources = [
        ("avatar_frame", "frame_level_5", UnlockSource::Level),
        ("title", "title_viper", UnlockSource::Achievement),
        ("card_accent", "accent_gold", UnlockSource::RedeemCode),
        ("tournament_trophy", "cup_2026", UnlockSource::Tournament),
        ("season_badge", "badge_s1", UnlockSource::Admin),
        ("avatar_frame", "frame_ad_bonus", UnlockSource::RewardedAd),
    ];

    for (kind, item_id, source) in sources {
        let unlock: UserUnlockRecord = sqlx::query_as(
            "INSERT INTO user_unlocks (user_id, kind, item_id, source)
             VALUES ($1, $2, $3, $4)
             RETURNING *",
        )
        .bind(user_id)
        .bind(kind)
        .bind(item_id)
        .bind(source)
        .fetch_one(pool)
        .await?;
        assert_eq!(unlock.source, source);
        assert_eq!(unlock.metadata_json, json!({}));
    }

    let dup_unlock = sqlx::query(
        "INSERT INTO user_unlocks (user_id, kind, item_id, source)
         VALUES ($1, 'avatar_frame', 'frame_level_5', 'admin')",
    )
    .bind(user_id)
    .execute(pool)
    .await;
    assert!(
        dup_unlock.is_err(),
        "expected duplicate user_unlocks PK to fail"
    );

    let notification_kinds = [
        NotificationKind::Invite,
        NotificationKind::FriendRequest,
        NotificationKind::Achievement,
        NotificationKind::Challenge,
        NotificationKind::Announcement,
    ];

    for kind in notification_kinds {
        let notif: NotificationRecord = sqlx::query_as(
            "INSERT INTO notifications (user_id, kind, payload_json)
             VALUES ($1, $2, $3)
             RETURNING *",
        )
        .bind(user_id)
        .bind(kind)
        .bind(json!({"kind": kind.as_str()}))
        .fetch_one(pool)
        .await?;
        assert_eq!(notif.id.get_version_num(), 7);
        assert_eq!(notif.kind, kind);
        assert!(notif.read_at.is_none());
    }

    Ok(())
}

#[tokio::test]
async fn migration_0003_applies_and_enforces_progression_daily_and_notifications_constraints()
-> Result<(), Box<dyn Error>> {
    let Some(pool) = connect_test_pool().await? else {
        return Ok(());
    };

    run_migrations(&pool).await?;
    run_migrations(&pool).await?;

    verify_migration_0003_indexes(&pool).await?;

    let suffix = Uuid::now_v7().simple().to_string();
    let (user_id, slug) = seed_user_and_game(&pool, &suffix).await?;

    verify_daily_challenges(&pool, &slug).await?;
    let achievement_ids = verify_achievements(&pool, &slug, &suffix).await?;
    verify_user_achievements(&pool, user_id, &achievement_ids[1]).await?;
    verify_seasonal_xp(&pool, user_id).await?;
    verify_user_unlocks_and_notifications(&pool, user_id).await?;

    sqlx::query("DELETE FROM notifications WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM user_unlocks WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM seasonal_xp WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM user_achievements WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    for ach_id in achievement_ids {
        sqlx::query("DELETE FROM achievements WHERE id = $1")
            .bind(ach_id)
            .execute(&pool)
            .await?;
    }
    sqlx::query("DELETE FROM daily_challenges WHERE game_slug = $1")
        .bind(&slug)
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
