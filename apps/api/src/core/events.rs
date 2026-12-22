use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, PoisonError, RwLock};

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::core::error::AppError;

/// Boxed future alias for dyn-compatible async domain event subscribers.
pub type DomainEventFuture<'a> = Pin<Box<dyn Future<Output = Result<(), AppError>> + Send + 'a>>;

/// Typed internal domain events decoupling `runs` and `realtime` from progression,
/// notifications, and future modules (`docs/DESIGN.md` §7.4).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum DomainEvent {
    RunVerified {
        run_id: Uuid,
        user_id: Uuid,
        game_slug: String,
        mode_id: String,
        season_id: i32,
        score: i64,
        duration_ms: i32,
        is_daily: bool,
        daily_date: Option<NaiveDate>,
        is_new_best: bool,
        metadata: Value,
    },
    MatchFinished {
        match_id: Uuid,
        game_slug: String,
        mode_id: String,
        season_id: i32,
        is_ranked: bool,
        participant_user_ids: Vec<Uuid>,
        winner_user_id: Option<Uuid>,
    },
    LevelUp {
        user_id: Uuid,
        is_seasonal: bool,
        season_id: Option<i32>,
        old_level: i32,
        new_level: i32,
    },
    AchievementUnlocked {
        user_id: Uuid,
        achievement_id: String,
        tier: i16,
        xp_reward: i32,
        unlock_item_id: Option<String>,
    },
    FriendAccepted {
        user_id: Uuid,
        friend_id: Uuid,
    },
}

impl DomainEvent {
    /// Returns a stable `snake_case` variant identifier for structured logs and telemetry.
    pub const fn kind(&self) -> &'static str {
        match self {
            Self::RunVerified { .. } => "run_verified",
            Self::MatchFinished { .. } => "match_finished",
            Self::LevelUp { .. } => "level_up",
            Self::AchievementUnlocked { .. } => "achievement_unlocked",
            Self::FriendAccepted { .. } => "friend_accepted",
        }
    }
}

/// Async subscriber invoked whenever a [`DomainEvent`] is published on [`DomainEventBus`].
pub trait DomainEventSubscriber: Send + Sync {
    /// Human-readable subscriber name used in logs and error reports.
    fn name(&self) -> &'static str;

    /// Handles a published [`DomainEvent`]. Returning `Err` is isolated by the bus so other
    /// subscribers still run and the originating request is never aborted.
    fn handle<'a>(&'a self, event: &'a DomainEvent) -> DomainEventFuture<'a>;
}

/// Error returned by a single subscriber during [`DomainEventBus::publish_and_collect_errors`].
#[derive(Debug)]
pub struct SubscriberError {
    pub subscriber: &'static str,
    pub error: AppError,
}

/// In-process fan-out bus for [`DomainEvent`] subscribers.
pub struct DomainEventBus {
    subscribers: RwLock<Vec<Arc<dyn DomainEventSubscriber>>>,
}

impl DomainEventBus {
    /// Creates an empty [`DomainEventBus`] with no registered subscribers.
    pub const fn new() -> Self {
        Self {
            subscribers: RwLock::new(Vec::new()),
        }
    }

    /// Creates a [`DomainEventBus`] pre-populated with the given subscribers.
    pub const fn with_subscribers(subscribers: Vec<Arc<dyn DomainEventSubscriber>>) -> Self {
        Self {
            subscribers: RwLock::new(subscribers),
        }
    }

    /// Registers a subscriber to receive subsequent events in registration order.
    pub fn subscribe(&self, subscriber: Arc<dyn DomainEventSubscriber>) {
        let mut guard = self
            .subscribers
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        guard.push(subscriber);
    }

    /// Returns the number of currently registered subscribers.
    pub fn subscriber_count(&self) -> usize {
        self.subscribers
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .len()
    }

    /// Publishes `event` to every registered subscriber in registration order.
    ///
    /// Subscriber failures are isolated and recorded via `tracing::error!` so one failing
    /// subscriber never blocks subsequent subscribers or fails the caller.
    pub async fn publish(&self, event: DomainEvent) {
        let _ = self.publish_and_collect_errors(event).await;
    }

    /// Publishes `event` to every registered subscriber, logging and returning all subscriber
    /// failures while ensuring every subscriber is still invoked.
    pub async fn publish_and_collect_errors(&self, event: DomainEvent) -> Vec<SubscriberError> {
        let subscribers = self
            .subscribers
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();

        let event_kind = event.kind();
        let mut errors = Vec::new();

        for subscriber in subscribers {
            let subscriber_name = subscriber.name();
            if let Err(error) = subscriber.handle(&event).await {
                tracing::error!(
                    subscriber = subscriber_name,
                    event_kind,
                    error_code = error.code(),
                    error = %error,
                    "domain event subscriber failed"
                );
                errors.push(SubscriberError {
                    subscriber: subscriber_name,
                    error,
                });
            }
        }

        errors
    }
}

impl Default for DomainEventBus {
    fn default() -> Self {
        Self::new()
    }
}

impl fmt::Debug for DomainEventBus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let names: Vec<&'static str> = self
            .subscribers
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .map(|sub| sub.name())
            .collect();
        f.debug_struct("DomainEventBus")
            .field("subscribers", &names)
            .finish()
    }
}
