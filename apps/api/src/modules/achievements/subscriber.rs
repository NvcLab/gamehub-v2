use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex, PoisonError};

use chrono::{DateTime, NaiveDate, Utc};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::events::{DomainEvent, DomainEventBus, DomainEventFuture, DomainEventSubscriber};
use crate::core::models_progression::{NotificationKind, UnlockSource, UserAchievementRecord};
use crate::core::state::AppState;
use crate::modules::achievements::dto::UnlockedAchievementDto;
use crate::modules::achievements::evaluator::{
    AchievementEvalContext, AchievementHookRegistry, evaluate_achievement,
};
use crate::modules::achievements::repo::{
    AchievementsRepository, CreateNotificationParams, GrantUnlockParams,
    UpsertUserAchievementParams,
};
use crate::modules::catalog::ModeSortOrder;
use crate::modules::leaderboards::{LeaderboardStore, platform_season_xp_key};
use crate::modules::progression::ProgressionRepository;

const MAX_RECENT_EVALUATED_RUNS: usize = 2_048;

/// Bounded in-process deduplication ring preventing redundant DB evaluation when both
/// `POST /api/v1/runs/submit` and [`AchievementsEventSubscriber`] observe the same `run_id`.
#[derive(Default)]
pub struct EvaluatedRunDeduper {
    inner: Mutex<DeduperInner>,
}

#[derive(Default)]
struct DeduperInner {
    queue: VecDeque<Uuid>,
    set: HashSet<Uuid>,
}

impl EvaluatedRunDeduper {
    pub fn new() -> Self {
        Self::default()
    }

    /// Marks `run_id` as evaluated. Returns `true` if `run_id` was not seen recently.
    pub fn mark_if_new(&self, run_id: Uuid) -> bool {
        let mut guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        if !guard.set.insert(run_id) {
            return false;
        }
        guard.queue.push_back(run_id);
        while guard.queue.len() > MAX_RECENT_EVALUATED_RUNS {
            if let Some(evicted) = guard.queue.pop_front() {
                guard.set.remove(&evicted);
            }
        }
        true
    }
}

/// Verified run payload passed into achievement evaluation.
#[derive(Debug, Clone)]
pub struct RunAchievementInput {
    pub run_id: Uuid,
    pub user_id: Uuid,
    pub game_slug: String,
    pub mode_id: String,
    pub season_id: i32,
    pub score: i64,
    pub duration_ms: i32,
    pub is_daily: bool,
    pub daily_date: Option<NaiveDate>,
    pub is_new_best: bool,
    pub metadata: Value,
    pub occurred_at: DateTime<Utc>,
    pub leaderboard_banned: bool,
    /// Optional overrides when caller already knows updated post-run progression stats.
    pub override_total_runs: Option<i64>,
    pub override_total_xp: Option<i64>,
    pub override_daily_streak: Option<i32>,
}

/// Summary returned by [`evaluate_run_achievements`] for enriching `SubmitRunResponse`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AchievementEvaluationSummary {
    pub unlocked: Vec<UnlockedAchievementDto>,
    pub total_xp_awarded: i64,
    pub new_eternal_level: Option<i32>,
    pub new_seasonal_level: Option<i32>,
    pub new_unlocks: Vec<String>,
}

/// Dependencies required to evaluate achievements, award XP, grant unlocks, insert notifications,
/// and publish [`DomainEvent::AchievementUnlocked`] / [`DomainEvent::LevelUp`].
#[derive(Clone)]
pub struct AchievementEvaluatorDeps {
    pub repo: Arc<dyn AchievementsRepository>,
    pub hooks: Arc<AchievementHookRegistry>,
    pub progression_repo: Arc<dyn ProgressionRepository>,
    pub leaderboard_store: Option<Arc<dyn LeaderboardStore>>,
    pub event_bus: Arc<DomainEventBus>,
    pub deduper: Arc<EvaluatedRunDeduper>,
}

impl AchievementEvaluatorDeps {
    /// Builds [`AchievementEvaluatorDeps`] wired from shared [`AppState`].
    pub fn from_state(state: &AppState) -> Self {
        Self {
            repo: Arc::clone(&state.achievements.repo),
            hooks: Arc::clone(&state.achievements.hooks),
            progression_repo: Arc::clone(&state.progression.repo),
            leaderboard_store: Some(Arc::clone(&state.leaderboards.store)),
            event_bus: Arc::clone(&state.event_bus),
            deduper: Arc::clone(&state.achievements.deduper),
        }
    }
}

/// Evaluates all matching platform and per-game achievements for a verified run directly from
/// [`AppState`], intended for `POST /api/v1/runs/submit`.
pub async fn evaluate_run_achievements_for_state(
    state: &AppState,
    input: RunAchievementInput,
) -> Result<AchievementEvaluationSummary, AppError> {
    let deps = AchievementEvaluatorDeps::from_state(state);
    evaluate_run_achievements(&deps, input).await
}

/// Evaluates matching game + platform achievements for a verified run, persists progress/unlocks,
/// awards achievement XP, inserts `user_unlocks` and `notifications`, and publishes
/// [`DomainEvent::AchievementUnlocked`].
pub async fn evaluate_run_achievements(
    deps: &AchievementEvaluatorDeps,
    input: RunAchievementInput,
) -> Result<AchievementEvaluationSummary, AppError> {
    let definitions = deps.repo.list_definitions(None).await?;
    if definitions.is_empty() {
        return Ok(AchievementEvaluationSummary::default());
    }

    let existing_rows = deps.repo.list_user_achievements(input.user_id).await?;
    let existing_map: HashMap<String, UserAchievementRecord> = existing_rows
        .into_iter()
        .map(|row| (row.achievement_id.clone(), row))
        .collect();

    let stats = deps.repo.fetch_user_eval_stats(input.user_id).await?;
    let eval_ctx = AchievementEvalContext {
        run_id: input.run_id,
        user_id: input.user_id,
        game_slug: input.game_slug.clone(),
        mode_id: input.mode_id.clone(),
        season_id: input.season_id,
        score: input.score,
        duration_ms: input.duration_ms,
        is_daily: input.is_daily,
        daily_date: input.daily_date,
        is_new_best: input.is_new_best,
        metadata: input.metadata.clone(),
        occurred_at: input.occurred_at,
        user_total_runs: input
            .override_total_runs
            .unwrap_or_else(|| stats.total_runs.max(1)),
        user_total_xp: input.override_total_xp.unwrap_or(stats.total_xp),
        user_daily_streak: input.override_daily_streak.unwrap_or(stats.daily_streak),
    };

    let mut summary = AchievementEvaluationSummary::default();

    for def in &definitions {
        let existing = existing_map.get(&def.id);
        let Some(delta) = evaluate_achievement(def, &eval_ctx, existing, deps.hooks.as_ref())
        else {
            continue;
        };

        persist_and_reward_delta(deps, &input, def, existing, &delta, &mut summary).await?;
    }

    let _ = deps.deduper.mark_if_new(input.run_id);
    Ok(summary)
}

async fn persist_and_reward_delta(
    deps: &AchievementEvaluatorDeps,
    input: &RunAchievementInput,
    def: &crate::core::models_progression::AchievementRecord,
    existing: Option<&UserAchievementRecord>,
    delta: &crate::modules::achievements::evaluator::EvaluatedAchievementDelta,
    summary: &mut AchievementEvaluationSummary,
) -> Result<(), AppError> {
    let unlocked_at = if delta.new_tier > 0 {
        Some(
            existing
                .and_then(|row| row.unlocked_at)
                .unwrap_or(input.occurred_at),
        )
    } else {
        None
    };

    let _persisted = deps
        .repo
        .upsert_user_achievement(UpsertUserAchievementParams {
            user_id: input.user_id,
            achievement_id: def.id.clone(),
            tier_unlocked: delta.new_tier,
            progress_value: delta.new_progress,
            unlocked_at,
        })
        .await?;

    if !delta.newly_unlocked {
        return Ok(());
    }

    let primary_unlock_id = grant_achievement_unlocks(
        deps,
        input.user_id,
        &def.id,
        delta.new_tier,
        &delta.unlocks,
        &mut summary.new_unlocks,
    )
    .await?;

    if delta.xp_reward > 0 {
        apply_achievement_xp(
            deps,
            input.user_id,
            input.season_id,
            i64::from(delta.xp_reward),
            input.leaderboard_banned,
            summary,
        )
        .await?;
    }

    let _notif = deps
        .repo
        .insert_notification(CreateNotificationParams {
            user_id: input.user_id,
            kind: NotificationKind::Achievement,
            payload_json: json!({
                "achievement_id": def.id,
                "game_slug": def.game_slug,
                "tier": delta.new_tier,
                "xp_reward": delta.xp_reward,
                "icon": def.icon,
                "unlock_item_id": primary_unlock_id,
                "locales": def.locales_json,
            }),
        })
        .await?;

    deps.event_bus
        .publish(DomainEvent::AchievementUnlocked {
            user_id: input.user_id,
            achievement_id: def.id.clone(),
            tier: delta.new_tier,
            xp_reward: delta.xp_reward,
            unlock_item_id: primary_unlock_id.clone(),
        })
        .await;

    summary.unlocked.push(UnlockedAchievementDto {
        achievement_id: def.id.clone(),
        tier: delta.new_tier,
        xp_reward: delta.xp_reward,
        icon: def.icon.clone(),
        unlock_item_id: primary_unlock_id,
        locales: def.locales_json.clone(),
    });
    Ok(())
}

async fn grant_achievement_unlocks(
    deps: &AchievementEvaluatorDeps,
    user_id: Uuid,
    achievement_id: &str,
    tier: i16,
    unlocks: &[crate::modules::achievements::definitions::AchievementCosmeticUnlock],
    new_unlocks_out: &mut Vec<String>,
) -> Result<Option<String>, AppError> {
    let mut primary_item_id: Option<String> = None;
    for unlock in unlocks {
        if primary_item_id.is_none() {
            primary_item_id = Some(unlock.item_id.clone());
        }
        let inserted = deps
            .repo
            .grant_user_unlock(GrantUnlockParams {
                user_id,
                kind: unlock.kind.clone(),
                item_id: unlock.item_id.clone(),
                source: UnlockSource::Achievement,
                metadata_json: json!({
                    "achievement_id": achievement_id,
                    "tier": tier,
                }),
            })
            .await?;
        if inserted {
            new_unlocks_out.push(unlock.item_id.clone());
        }
    }
    Ok(primary_item_id)
}

async fn apply_achievement_xp(
    deps: &AchievementEvaluatorDeps,
    user_id: Uuid,
    season_id: i32,
    xp_delta: i64,
    leaderboard_banned: bool,
    summary: &mut AchievementEvaluationSummary,
) -> Result<(), AppError> {
    let outcome = deps
        .progression_repo
        .award_xp(user_id, season_id, xp_delta)
        .await?;

    summary.total_xp_awarded = summary.total_xp_awarded.saturating_add(outcome.xp_gained);
    summary.new_eternal_level = Some(outcome.new_eternal_level);
    summary.new_seasonal_level = Some(outcome.new_seasonal_level);
    summary.new_unlocks.extend(outcome.new_unlocks);

    if !leaderboard_banned
        && outcome.new_seasonal_xp > 0
        && let Some(store) = &deps.leaderboard_store
    {
        let season_key = platform_season_xp_key(outcome.season_id);
        if let Err(err) = store
            .upsert_key_scores(
                season_key,
                vec![(user_id, outcome.new_seasonal_xp)],
                ModeSortOrder::Desc,
                None,
            )
            .await
        {
            tracing::warn!(
                error = %err,
                %user_id,
                season_id = outcome.season_id,
                "failed to sync seasonal leaderboard after achievement XP award"
            );
        }
    }

    if outcome.new_eternal_level > outcome.old_eternal_level {
        deps.event_bus
            .publish(DomainEvent::LevelUp {
                user_id,
                is_seasonal: false,
                season_id: None,
                old_level: outcome.old_eternal_level,
                new_level: outcome.new_eternal_level,
            })
            .await;
    }

    if outcome.new_seasonal_level > outcome.old_seasonal_level {
        deps.event_bus
            .publish(DomainEvent::LevelUp {
                user_id,
                is_seasonal: true,
                season_id: Some(outcome.season_id),
                old_level: outcome.old_seasonal_level,
                new_level: outcome.new_seasonal_level,
            })
            .await;
    }

    Ok(())
}

/// [`DomainEventSubscriber`] reacting to [`DomainEvent::RunVerified`] to evaluate achievements,
/// award XP, grant `user_unlocks`, insert `notifications`, and emit
/// [`DomainEvent::AchievementUnlocked`].
pub struct AchievementsEventSubscriber {
    deps: AchievementEvaluatorDeps,
}

impl AchievementsEventSubscriber {
    /// Creates a new [`AchievementsEventSubscriber`] from explicit dependencies.
    pub const fn new(deps: AchievementEvaluatorDeps) -> Self {
        Self { deps }
    }

    /// Creates an [`AchievementsEventSubscriber`] wired to shared [`AppState`].
    pub fn from_state(state: &AppState) -> Self {
        Self::new(AchievementEvaluatorDeps::from_state(state))
    }
}

impl DomainEventSubscriber for AchievementsEventSubscriber {
    fn name(&self) -> &'static str {
        "achievements"
    }

    fn handle<'a>(&'a self, event: &'a DomainEvent) -> DomainEventFuture<'a> {
        Box::pin(async move {
            let DomainEvent::RunVerified {
                run_id,
                user_id,
                game_slug,
                mode_id,
                season_id,
                score,
                duration_ms,
                is_daily,
                daily_date,
                is_new_best,
                metadata,
            } = event
            else {
                return Ok(());
            };

            if !self.deps.deduper.mark_if_new(*run_id) {
                return Ok(());
            }

            let _summary = evaluate_run_achievements(
                &self.deps,
                RunAchievementInput {
                    run_id: *run_id,
                    user_id: *user_id,
                    game_slug: game_slug.clone(),
                    mode_id: mode_id.clone(),
                    season_id: *season_id,
                    score: *score,
                    duration_ms: *duration_ms,
                    is_daily: *is_daily,
                    daily_date: *daily_date,
                    is_new_best: *is_new_best,
                    metadata: metadata.clone(),
                    occurred_at: Utc::now(),
                    leaderboard_banned: false,
                    override_total_runs: None,
                    override_total_xp: None,
                    override_daily_streak: None,
                },
            )
            .await?;

            Ok(())
        })
    }
}
