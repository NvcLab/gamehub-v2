use std::collections::HashMap;
use std::sync::Arc;

use chrono::{DateTime, NaiveDate, Timelike, Utc};
use serde_json::Value;
use uuid::Uuid;

use crate::core::models_progression::{AchievementKind, AchievementRecord, UserAchievementRecord};
use crate::modules::achievements::definitions::{
    AchievementCosmeticUnlock, AchievementTier, parse_cosmetic_unlock, tiers_from_record,
};

/// Comparison operator supported in declarative `achievements.rule_json`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuleOperator {
    Gte,
    Gt,
    Lte,
    Lt,
    Eq,
}

impl RuleOperator {
    /// Parses both canonical named operators (`gte`, `gt`, `lte`, `lt`, `eq`) and symbolic
    /// operators (`>=`, `>`, `<=`, `<`, `==`) used in `games/*/game.json`.
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "gte" | ">=" => Some(Self::Gte),
            "gt" | ">" => Some(Self::Gt),
            "lte" | "<=" => Some(Self::Lte),
            "lt" | "<" => Some(Self::Lt),
            "eq" | "==" | "=" => Some(Self::Eq),
            _ => None,
        }
    }

    /// Evaluates `observed <op> target`.
    pub const fn matches(self, observed: i64, target: i64) -> bool {
        match self {
            Self::Gte => observed >= target,
            Self::Gt => observed > target,
            Self::Lte => observed <= target,
            Self::Lt => observed < target,
            Self::Eq => observed == target,
        }
    }

    /// Returns `true` when smaller observed values represent better progress (e.g. sprint time).
    pub const fn is_lower_better(self) -> bool {
        matches!(self, Self::Lte | Self::Lt)
    }
}

/// Parsed declarative rule from `achievements.rule_json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedRule {
    pub metric: String,
    pub op: RuleOperator,
    pub target: Option<i64>,
    pub mode_id: Option<String>,
    pub unlock: Option<AchievementCosmeticUnlock>,
}

impl ParsedRule {
    /// Parses a declarative rule JSON object (`metric`, `op`, optional `target`, `modeId`/`mode_id`,
    /// and optional `unlock`).
    pub fn from_json(value: &Value) -> Option<Self> {
        let obj = value.as_object()?;
        let metric = obj
            .get("metric")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())?
            .to_owned();
        let op = obj
            .get("op")
            .and_then(Value::as_str)
            .and_then(RuleOperator::parse)?;
        let target = obj.get("target").and_then(json_value_to_i64);
        let mode_id = obj
            .get("modeId")
            .or_else(|| obj.get("mode_id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let unlock = parse_cosmetic_unlock(obj.get("unlock"));

        Some(Self {
            metric,
            op,
            target,
            mode_id,
            unlock,
        })
    }
}

/// Context passed to declarative achievement rules and optional custom Rust hooks.
#[derive(Debug, Clone)]
pub struct AchievementEvalContext {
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
    pub user_total_runs: i64,
    pub user_total_xp: i64,
    pub user_daily_streak: i32,
}

/// Result returned by a custom [`AchievementHook`] implementation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HookOutcome {
    pub tier_unlocked: i16,
    pub progress_value: i64,
}

/// Optional Rust hook for complex game-specific achievement conditions beyond declarative JSON.
pub trait AchievementHook: Send + Sync {
    /// Identifier of the achievement this hook evaluates.
    fn achievement_id(&self) -> &str;

    /// Evaluates custom conditions for `def` given the verified run context and existing progress.
    fn evaluate(
        &self,
        def: &AchievementRecord,
        ctx: &AchievementEvalContext,
        existing: Option<&UserAchievementRecord>,
    ) -> Option<HookOutcome>;
}

/// Registry mapping achievement IDs to optional custom [`AchievementHook`] evaluators.
#[derive(Default)]
pub struct AchievementHookRegistry {
    hooks: HashMap<String, Arc<dyn AchievementHook>>,
}

impl AchievementHookRegistry {
    /// Creates an empty hook registry.
    pub fn new() -> Self {
        Self::default()
    }

    /// Registers a custom [`AchievementHook`] for its [`AchievementHook::achievement_id`].
    #[must_use]
    pub fn with_hook(mut self, hook: Arc<dyn AchievementHook>) -> Self {
        self.hooks.insert(hook.achievement_id().to_owned(), hook);
        self
    }

    /// Registers a custom [`AchievementHook`] in place.
    pub fn register(&mut self, hook: Arc<dyn AchievementHook>) {
        self.hooks.insert(hook.achievement_id().to_owned(), hook);
    }

    /// Looks up a registered hook for `achievement_id`.
    pub fn get(&self, achievement_id: &str) -> Option<&Arc<dyn AchievementHook>> {
        self.hooks.get(achievement_id)
    }
}

/// Persistence and reward delta produced when evaluating a single achievement against a run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EvaluatedAchievementDelta {
    pub achievement_id: String,
    pub new_tier: i16,
    pub previous_tier: i16,
    pub new_progress: i64,
    pub newly_unlocked: bool,
    pub xp_reward: i32,
    pub unlocks: Vec<AchievementCosmeticUnlock>,
}

/// Extracts an integer metric from [`AchievementEvalContext`] according to `metric`.
///
/// Supported metrics:
/// - `score`
/// - `duration_ms` / `duration`
/// - `is_daily` (`0` or `1`)
/// - `is_new_best` (`0` or `1`)
/// - `total_runs`
/// - `total_xp`
/// - `daily_streak`
/// - `utc_hour` (`0..=23`)
/// - `metadata.<field>` (supports nested `.` paths inside `ctx.metadata`)
pub fn extract_metric(metric: &str, ctx: &AchievementEvalContext) -> Option<i64> {
    match metric {
        "score" => Some(ctx.score),
        "duration_ms" | "duration" => Some(i64::from(ctx.duration_ms)),
        "is_daily" => Some(i64::from(ctx.is_daily)),
        "is_new_best" => Some(i64::from(ctx.is_new_best)),
        "total_runs" => Some(ctx.user_total_runs),
        "total_xp" => Some(ctx.user_total_xp),
        "daily_streak" => Some(i64::from(ctx.user_daily_streak)),
        "utc_hour" => Some(i64::from(ctx.occurred_at.hour())),
        _ => {
            let path = metric.strip_prefix("metadata.")?;
            extract_metadata_field(&ctx.metadata, path)
        }
    }
}

fn extract_metadata_field(metadata: &Value, path: &str) -> Option<i64> {
    let mut current = metadata;
    for segment in path.split('.') {
        if segment.is_empty() {
            return None;
        }
        current = current.get(segment)?;
    }
    json_value_to_i64(current)
}

#[allow(clippy::cast_possible_truncation)]
fn json_value_to_i64(value: &Value) -> Option<i64> {
    if let Some(int_val) = value.as_i64() {
        return Some(int_val);
    }
    if let Some(uint_val) = value.as_u64() {
        return i64::try_from(uint_val).ok();
    }
    if let Some(bool_val) = value.as_bool() {
        return Some(i64::from(bool_val));
    }
    if let Some(float_val) = value.as_f64()
        && float_val.is_finite()
        && (-9_007_199_254_740_992.0..=9_007_199_254_740_992.0).contains(&float_val)
    {
        return Some(float_val.trunc() as i64);
    }
    None
}

/// Evaluates `def` against `ctx`, using a registered [`AchievementHook`] if present or falling
/// back to declarative `rule_json` + `tiers_json`. Returns `None` if nothing changed.
pub fn evaluate_achievement(
    def: &AchievementRecord,
    ctx: &AchievementEvalContext,
    existing: Option<&UserAchievementRecord>,
    hooks: &AchievementHookRegistry,
) -> Option<EvaluatedAchievementDelta> {
    if let Some(ref required_slug) = def.game_slug
        && required_slug != &ctx.game_slug
    {
        return None;
    }

    let previous_tier = existing.map_or(0, |row| row.tier_unlocked.max(0));
    let previous_progress = existing.map_or(0, |row| row.progress_value.max(0));

    let rule = ParsedRule::from_json(&def.rule_json);
    let tiers = tiers_from_record(def);

    let (candidate_tier, candidate_progress) = if let Some(hook) = hooks.get(&def.id) {
        let outcome = hook.evaluate(def, ctx, existing)?;
        (
            outcome.tier_unlocked.max(previous_tier),
            outcome.progress_value.max(0),
        )
    } else {
        let parsed_rule = rule.as_ref()?;
        evaluate_declarative_rule(
            def,
            parsed_rule,
            &tiers,
            ctx,
            previous_tier,
            previous_progress,
        )?
    };

    let new_tier = candidate_tier.max(previous_tier);
    let newly_unlocked = new_tier > previous_tier;

    if !newly_unlocked && candidate_progress == previous_progress {
        return None;
    }

    let (xp_reward, unlocks) = if newly_unlocked {
        compute_reward_delta(def, &tiers, rule.as_ref(), previous_tier, new_tier)
    } else {
        (0, Vec::new())
    };

    Some(EvaluatedAchievementDelta {
        achievement_id: def.id.clone(),
        new_tier,
        previous_tier,
        new_progress: candidate_progress.max(0),
        newly_unlocked,
        xp_reward,
        unlocks,
    })
}

fn evaluate_declarative_rule(
    def: &AchievementRecord,
    rule: &ParsedRule,
    tiers: &[AchievementTier],
    ctx: &AchievementEvalContext,
    previous_tier: i16,
    previous_progress: i64,
) -> Option<(i16, i64)> {
    if let Some(ref required_mode) = rule.mode_id
        && required_mode != &ctx.mode_id
    {
        return None;
    }

    let observed = extract_metric(&rule.metric, ctx)?;
    let observed_non_negative = observed.max(0);
    let new_progress = merge_progress(previous_progress, observed_non_negative, rule.op);

    let matched_tier = match def.kind {
        AchievementKind::OneShot | AchievementKind::Secret => {
            let target = rule.target?;
            i16::from(rule.op.matches(observed, target))
        }
        AchievementKind::Tiered => tiers
            .iter()
            .filter(|t| rule.op.matches(observed, t.target))
            .map(|t| t.tier)
            .max()
            .unwrap_or(0),
    };

    Some((matched_tier.max(previous_tier), new_progress))
}

fn merge_progress(previous_progress: i64, observed: i64, op: RuleOperator) -> i64 {
    if op.is_lower_better() {
        if observed <= 0 {
            previous_progress
        } else if previous_progress == 0 {
            observed
        } else {
            previous_progress.min(observed)
        }
    } else {
        previous_progress.max(observed)
    }
}

fn compute_reward_delta(
    def: &AchievementRecord,
    tiers: &[AchievementTier],
    rule: Option<&ParsedRule>,
    previous_tier: i16,
    new_tier: i16,
) -> (i32, Vec<AchievementCosmeticUnlock>) {
    let mut xp_total: i32 = 0;
    let mut unlocks: Vec<AchievementCosmeticUnlock> = Vec::new();

    match def.kind {
        AchievementKind::OneShot | AchievementKind::Secret => {
            if previous_tier == 0 && new_tier > 0 {
                xp_total = def.xp_reward.max(0);
                if let Some(unlock) = rule.and_then(|r| r.unlock.clone()) {
                    unlocks.push(unlock);
                }
            }
        }
        AchievementKind::Tiered => {
            if previous_tier == 0
                && let Some(unlock) = rule.and_then(|r| r.unlock.clone())
            {
                unlocks.push(unlock);
            }
            for tier in tiers {
                if tier.tier > previous_tier && tier.tier <= new_tier {
                    xp_total = xp_total.saturating_add(tier.xp_reward.max(0));
                    if let Some(unlock) = &tier.unlock {
                        unlocks.push(unlock.clone());
                    }
                }
            }
        }
    }

    (xp_total, unlocks)
}
