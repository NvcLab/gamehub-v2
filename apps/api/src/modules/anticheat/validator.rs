use std::collections::HashMap;
use std::sync::Arc;

use game_core::ReplayLog;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::core::models_runs::{AnticheatStatus, DeviceType};

/// Default upper bound on plausible points-per-second when no game-specific validator is installed.
const DEFAULT_MAX_SCORE_PER_SECOND: i64 = 100_000;

/// Anti-cheat strategy declared in `games/<slug>/game.json` (`anticheat.strategy`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnticheatStrategy {
    DeterministicReplay,
    #[default]
    Invariants,
    ServerAuthoritative,
}

impl AnticheatStrategy {
    /// Extracts the declared [`AnticheatStrategy`] from a game's `config_json`.
    pub fn from_game_config(config_json: &Value) -> Self {
        match config_json
            .get("anticheat")
            .and_then(Value::as_object)
            .and_then(|obj| obj.get("strategy"))
            .and_then(Value::as_str)
        {
            Some("deterministic_replay") => Self::DeterministicReplay,
            Some("server_authoritative") => Self::ServerAuthoritative,
            _ => Self::Invariants,
        }
    }
}

/// Complete context passed to a [`GameValidator`] during server-side run verification.
#[derive(Debug, Clone)]
pub struct ValidationInput {
    pub game_slug: String,
    pub mode_id: String,
    pub engine_version: i16,
    pub seed: String,
    pub claimed_score: i64,
    pub duration_ms: i32,
    pub is_daily: bool,
    pub device_type: DeviceType,
    pub strategy: AnticheatStrategy,
    pub metadata: Value,
    pub decoded_replay: Option<Vec<u8>>,
    pub replay_log: Option<ReplayLog>,
    pub game_config: Value,
}

/// Structured outcome produced by [`GameValidator::validate`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidationVerdict {
    pub status: AnticheatStatus,
    pub reason: Option<String>,
    pub computed_score: Option<i64>,
}

impl ValidationVerdict {
    /// Creates a `verified` verdict with an optional authoritative computed score.
    pub const fn verified(computed_score: Option<i64>) -> Self {
        Self {
            status: AnticheatStatus::Verified,
            reason: None,
            computed_score,
        }
    }

    /// Creates a `flagged` verdict sent to the moderation review queue.
    pub fn flagged(reason: impl Into<String>, computed_score: Option<i64>) -> Self {
        Self {
            status: AnticheatStatus::Flagged,
            reason: Some(reason.into()),
            computed_score,
        }
    }

    /// Creates a `rejected` verdict that is excluded from leaderboards.
    pub fn rejected(reason: impl Into<String>) -> Self {
        Self {
            status: AnticheatStatus::Rejected,
            reason: Some(reason.into()),
            computed_score: None,
        }
    }
}

/// Modular per-game server-side anti-cheat validator.
///
/// Phase 4 game engine crates implement this trait and register themselves via
/// `inventory::submit!(ValidatorRegistration { slug, factory })` with zero core changes.
pub trait GameValidator: Send + Sync {
    /// Canonical game slug handled by this validator (e.g. `"snake"`, `"tetris"`).
    fn slug(&self) -> &'static str;

    /// Synchronously validates a submitted run inside a dedicated blocking worker thread.
    fn validate(&self, input: &ValidationInput) -> ValidationVerdict;
}

/// Static registration entry collected automatically via [`inventory`].
pub struct ValidatorRegistration {
    pub slug: &'static str,
    pub factory: fn() -> Arc<dyn GameValidator>,
}

inventory::collect!(ValidatorRegistration);

/// Fallback heuristic validator used for games without a dedicated native engine validator yet.
#[derive(Debug, Default, Clone, Copy)]
pub struct DefaultHeuristicValidator;

impl GameValidator for DefaultHeuristicValidator {
    fn slug(&self) -> &'static str {
        "*"
    }

    fn validate(&self, input: &ValidationInput) -> ValidationVerdict {
        if input.duration_ms < 0 {
            return ValidationVerdict::rejected("negative_duration");
        }
        if input.claimed_score < 0 {
            return ValidationVerdict::rejected("negative_score");
        }
        if input.strategy == AnticheatStrategy::ServerAuthoritative {
            return ValidationVerdict::rejected("server_authoritative_only");
        }

        if input.strategy == AnticheatStrategy::DeterministicReplay {
            match (&input.decoded_replay, &input.replay_log) {
                (Some(_), None) => {
                    return ValidationVerdict::rejected("invalid_replay_encoding");
                }
                (Some(_), Some(log)) => {
                    if let Some(verdict) = validate_replay_structure(input, log) {
                        return verdict;
                    }
                }
                (None, _) if input.claimed_score > 0 => {
                    return ValidationVerdict::flagged("missing_replay_blob", None);
                }
                (None, _) => {}
            }
        }

        if let Some(verdict) = validate_score_heuristics(input) {
            return verdict;
        }

        ValidationVerdict::verified(Some(input.claimed_score))
    }
}

fn validate_replay_structure(
    input: &ValidationInput,
    log: &ReplayLog,
) -> Option<ValidationVerdict> {
    let expected_engine = u32::try_from(input.engine_version).ok()?;
    if log.engine_version != expected_engine {
        return Some(ValidationVerdict::rejected("engine_version_mismatch"));
    }

    let mut prev_tick = 0_u32;
    for (idx, event) in log.events.iter().enumerate() {
        if idx > 0 && event.tick < prev_tick {
            return Some(ValidationVerdict::flagged(
                "non_monotonic_replay_ticks",
                None,
            ));
        }
        prev_tick = event.tick;
    }

    None
}

fn validate_score_heuristics(input: &ValidationInput) -> Option<ValidationVerdict> {
    if input.claimed_score > 0 && input.duration_ms == 0 {
        return Some(ValidationVerdict::flagged(
            "zero_duration_positive_score",
            None,
        ));
    }

    let anticheat_cfg = input
        .game_config
        .get("anticheat")
        .and_then(Value::as_object);

    if let Some(max_score) = anticheat_cfg
        .and_then(|cfg| cfg.get("maxScore"))
        .and_then(Value::as_i64)
        && input.claimed_score > max_score
    {
        return Some(ValidationVerdict::flagged(
            "score_exceeds_configured_max",
            None,
        ));
    }

    let max_rate = anticheat_cfg
        .and_then(|cfg| cfg.get("maxScorePerSecond"))
        .and_then(Value::as_i64)
        .filter(|rate| *rate > 0)
        .unwrap_or(DEFAULT_MAX_SCORE_PER_SECOND);

    if input.duration_ms > 0 {
        let seconds_ceil = (i64::from(input.duration_ms) + 999) / 1000;
        let max_plausible = max_rate.saturating_mul(seconds_ceil.max(1));
        if input.claimed_score > max_plausible {
            return Some(ValidationVerdict::flagged("implausible_score_rate", None));
        }
    }

    None
}

/// Registry mapping game slugs to [`GameValidator`] implementations with inventory auto-discovery
/// and programmatic overrides for tests and plugins.
#[derive(Clone)]
pub struct ValidatorRegistry {
    validators: HashMap<String, Arc<dyn GameValidator>>,
    default_validator: Arc<dyn GameValidator>,
}

impl ValidatorRegistry {
    /// Builds a [`ValidatorRegistry`] from all compile-time `inventory::submit!` registrations.
    pub fn from_inventory() -> Self {
        let mut validators = HashMap::new();
        for registration in inventory::iter::<ValidatorRegistration> {
            let validator = (registration.factory)();
            validators.insert(registration.slug.to_owned(), validator);
        }
        Self {
            validators,
            default_validator: Arc::new(DefaultHeuristicValidator),
        }
    }

    /// Registers or overrides a [`GameValidator`] for its declared [`GameValidator::slug`].
    pub fn register(&mut self, validator: Arc<dyn GameValidator>) {
        self.validators
            .insert(validator.slug().to_owned(), validator);
    }

    /// Builder-style helper to register or override a [`GameValidator`].
    #[must_use]
    pub fn with_override(mut self, validator: Arc<dyn GameValidator>) -> Self {
        self.register(validator);
        self
    }

    /// Resolves the validator for `slug`, falling back to [`DefaultHeuristicValidator`].
    pub fn resolve(&self, slug: &str) -> Arc<dyn GameValidator> {
        self.validators
            .get(slug)
            .cloned()
            .unwrap_or_else(|| Arc::clone(&self.default_validator))
    }

    /// Returns true if an explicit validator is registered for `slug`.
    pub fn has_custom_validator(&self, slug: &str) -> bool {
        self.validators.contains_key(slug)
    }
}

impl Default for ValidatorRegistry {
    fn default() -> Self {
        Self::from_inventory()
    }
}
