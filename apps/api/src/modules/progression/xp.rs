use chrono::{DateTime, Utc};
use serde_json::Value;

/// Minimum verified run duration (ms) required to earn any XP (anti-farm threshold).
pub const MIN_XP_DURATION_MS: i32 = 15_000;

/// Minimum base XP awarded for a qualifying verified solo run.
pub const BASE_SOLO_MIN_XP: i64 = 15;

/// Maximum base XP awarded for a qualifying verified solo run before bonuses/multipliers.
pub const BASE_SOLO_MAX_XP: i64 = 50;

/// Flat XP bonus awarded on the user's first Daily Challenge completion of the UTC day.
pub const DAILY_CHALLENGE_BONUS_XP: i64 = 50;

/// Maximum streak days counted toward the streak bonus (`+10%` per day, up to `+50%` max).
pub const MAX_STREAK_BONUS_DAYS: i32 = 5;

/// Daily XP threshold up to which 100% of earned XP is credited.
pub const DAILY_XP_FULL_CAP: i64 = 2_000;

/// Daily XP hard ceiling above which 0% XP is credited (25% rate applies between 2,000 and 5,000).
pub const DAILY_XP_HARD_CAP: i64 = 5_000;

/// Retention TTL (seconds) for per-user daily XP cap keys in Valkey (48 hours).
pub const DAILY_XP_CAP_TTL_SECS: i64 = 48 * 3_600;

/// Cosmetic milestone unlock granted every 5 eternal levels.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LevelMilestoneUnlock {
    pub level: i32,
    pub kind: &'static str,
    pub item_id: String,
}

/// Parsed `platform_settings.xp_event_config` multiplier settings.
#[derive(Debug, Clone, PartialEq)]
pub struct XpEventConfig {
    pub active: bool,
    pub multiplier: f64,
    pub ends_at: Option<DateTime<Utc>>,
}

impl Default for XpEventConfig {
    fn default() -> Self {
        Self {
            active: false,
            multiplier: 1.0,
            ends_at: None,
        }
    }
}

impl XpEventConfig {
    /// Parses `platform_settings.xp_event_config` JSON safely with fallback to `1.0x`.
    pub fn from_setting(value: Option<&Value>) -> Self {
        let Some(obj) = value.and_then(Value::as_object) else {
            return Self::default();
        };
        let active = obj.get("active").and_then(Value::as_bool).unwrap_or(false);
        let multiplier = obj
            .get("multiplier")
            .and_then(Value::as_f64)
            .filter(|m| m.is_finite() && *m >= 1.0)
            .unwrap_or(1.0)
            .clamp(1.0, 10.0);
        let ends_at = obj
            .get("ends_at")
            .and_then(Value::as_str)
            .and_then(|raw| DateTime::parse_from_rfc3339(raw).ok())
            .map(|dt| dt.with_timezone(&Utc));

        Self {
            active,
            multiplier,
            ends_at,
        }
    }

    /// Returns the active XP event multiplier at `now` (`1.0` when inactive or expired).
    pub fn effective_multiplier(&self, now: DateTime<Utc>) -> f64 {
        if !self.active {
            return 1.0;
        }
        if let Some(ends_at) = self.ends_at
            && now >= ends_at
        {
            return 1.0;
        }
        if self.multiplier.is_finite() && self.multiplier > 1.0 {
            self.multiplier.clamp(1.0, 10.0)
        } else {
            1.0
        }
    }
}

/// Parsed `platform_settings.current_global_season` metadata.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GlobalSeasonConfig {
    pub id: i32,
    pub name: String,
}

impl Default for GlobalSeasonConfig {
    fn default() -> Self {
        Self {
            id: 1,
            name: "Season 1".to_owned(),
        }
    }
}

impl GlobalSeasonConfig {
    /// Parses `platform_settings.current_global_season` JSON safely with fallback to Season 1.
    pub fn from_setting(value: Option<&Value>) -> Self {
        let Some(obj) = value.and_then(Value::as_object) else {
            return Self::default();
        };
        let id = obj
            .get("id")
            .and_then(Value::as_i64)
            .and_then(|raw| i32::try_from(raw).ok())
            .filter(|&v| v >= 1)
            .unwrap_or(1);
        let name = obj
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map_or_else(|| format!("Season {id}"), str::to_owned);
        Self { id, name }
    }
}

/// Inputs for computing pre-cap XP earned from a verified solo or Daily run.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RunXpInput {
    pub duration_ms: i32,
    pub score: i64,
    pub min_score_for_xp: Option<i64>,
    pub is_new_best: bool,
    pub is_daily_completion: bool,
    pub streak_days: i32,
    pub event_multiplier: f64,
}

/// Scale constant `C` for the logarithmic level progression curve:
/// `level(xp) = 1 + floor(log_b(1 + xp / C))` and `xp(level) = round(C * (b^(level - 1) - 1))`.
pub const LEVEL_XP_SCALE: f64 = 250.0;

/// Base `b` of the logarithmic level progression curve (each next level requires `1.4x` more XP).
pub const LEVEL_XP_GROWTH: f64 = 1.4;

/// Cumulative XP threshold required to reach `level` (`level >= 1`).
///
/// Inverse of the logarithmic level curve `level(xp) = 1 + floor(log_b(1 + xp / C))`:
/// - Level 1 starts at `0 XP`.
/// - Reaching level `L >= 2` requires `round(250 * (1.4^(L - 1) - 1))` cumulative XP:
///   L2 = 100, L3 = 240, L4 = 436, L5 = 710, L10 = 4 915, L15 = 27 530, L20 = 149 157.
pub fn xp_for_level(level: i32) -> i64 {
    if level <= 1 {
        return 0;
    }
    let exp = level.saturating_sub(1);
    let raw = LEVEL_XP_SCALE * (LEVEL_XP_GROWTH.powi(exp) - 1.0);
    #[allow(clippy::cast_precision_loss)]
    if !raw.is_finite() || raw >= (i64::MAX as f64) {
        return i64::MAX;
    }
    #[allow(clippy::cast_possible_truncation)]
    let threshold = raw.round() as i64;
    threshold.max(0)
}

/// Exact inverse of [`xp_for_level`]: returns the highest level `L >= 1` such that
/// `xp_for_level(L) <= xp`, growing logarithmically with `xp`.
pub fn level_for_xp(xp: i64) -> i32 {
    if xp <= 0 {
        return 1;
    }

    #[allow(clippy::cast_precision_loss)]
    let est = 1.0 + (1.0 + (xp as f64) / LEVEL_XP_SCALE).ln() / LEVEL_XP_GROWTH.ln();
    #[allow(clippy::cast_possible_truncation)]
    let mut level = if est.is_finite() {
        (est.floor() as i32).max(1)
    } else {
        1
    };

    while level > 1 && xp_for_level(level) > xp {
        level -= 1;
    }
    while level < i32::MAX {
        let next = xp_for_level(level + 1);
        if next <= xp && next < i64::MAX {
            level += 1;
        } else {
            break;
        }
    }

    level
}

/// Returns cosmetic milestone unlocks earned when advancing from `old_level` to `new_level`
/// (every 5 levels: `level_5_frame`, `level_10_title`, `level_15_accent`, etc.).
pub fn cosmetic_milestones_between(old_level: i32, new_level: i32) -> Vec<LevelMilestoneUnlock> {
    if new_level <= old_level {
        return Vec::new();
    }

    let start = old_level.max(1).saturating_add(1);
    let mut unlocks = Vec::new();
    for lvl in start..=new_level {
        if lvl % 5 != 0 {
            continue;
        }
        let (kind, suffix) = match lvl % 15 {
            5 => ("avatar_frame", "frame"),
            10 => ("title", "title"),
            _ => ("card_accent", "accent"),
        };
        unlocks.push(LevelMilestoneUnlock {
            level: lvl,
            kind,
            item_id: format!("level_{lvl}_{suffix}"),
        });
    }
    unlocks
}

/// Computes raw (pre-soft-cap) XP for a verified solo or Daily run.
///
/// Enforces:
/// - `duration_ms >= 15_000` (runs under 15s earn `0 XP`)
/// - Optional `minScoreForXp` threshold from game manifest
/// - Base solo XP (`15..=50`), `+50 XP` Daily Challenge completion bonus
/// - Streak multiplier (`+10%` per streak day up to `+50%` max)
/// - Active `xp_event_config` multiplier (`1.0x..=10.0x`)
#[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
pub fn calculate_raw_run_xp(input: &RunXpInput) -> i64 {
    if input.duration_ms < MIN_XP_DURATION_MS {
        return 0;
    }
    if let Some(min_score) = input.min_score_for_xp
        && input.score < min_score
    {
        return 0;
    }

    let extra_ms = i64::from(input.duration_ms - MIN_XP_DURATION_MS);
    let duration_bonus = ((extra_ms / 10_000) * 5).clamp(0, 25);
    let new_best_bonus = if input.is_new_best { 10 } else { 0 };
    let base_xp = (BASE_SOLO_MIN_XP + duration_bonus + new_best_bonus)
        .clamp(BASE_SOLO_MIN_XP, BASE_SOLO_MAX_XP);

    let daily_bonus = if input.is_daily_completion {
        DAILY_CHALLENGE_BONUS_XP
    } else {
        0
    };

    let subtotal = base_xp.saturating_add(daily_bonus);
    let streak_days = i64::from(input.streak_days.clamp(0, MAX_STREAK_BONUS_DAYS));
    let streak_pct = 100 + streak_days * 10;
    let after_streak = (subtotal.saturating_mul(streak_pct).saturating_add(50)) / 100;

    let event_mult = if input.event_multiplier.is_finite() && input.event_multiplier > 1.0 {
        input.event_multiplier.clamp(1.0, 10.0)
    } else {
        1.0
    };

    if (event_mult - 1.0).abs() < f64::EPSILON {
        after_streak
    } else {
        ((after_streak as f64) * event_mult).round().max(0.0) as i64
    }
}

/// Applies the per-user daily XP soft-cap:
/// - Full 100% XP while daily total is `< 2,000`
/// - 25% reduced XP while daily total is in `2,000..5,000`
/// - `0 XP` once daily total reaches `5,000`
pub fn apply_daily_soft_cap(already_earned_today: i64, raw_xp: i64) -> i64 {
    if raw_xp <= 0 {
        return 0;
    }
    let earned = already_earned_today.max(0);
    if earned >= DAILY_XP_HARD_CAP {
        return 0;
    }

    let full_room = (DAILY_XP_FULL_CAP - earned).max(0);
    let full_part = raw_xp.min(full_room);
    let remaining_raw = raw_xp - full_part;

    let after_full = earned + full_part;
    let reduced_room = (DAILY_XP_HARD_CAP - after_full).max(0);
    let reduced_part = if remaining_raw > 0 && reduced_room > 0 {
        (remaining_raw / 4).min(reduced_room)
    } else {
        0
    };

    full_part.saturating_add(reduced_part)
}

/// Extracts optional `minScoreForXp` (or `min_score_for_xp`) from a game manifest `config_json`
/// for the specified `mode_id`, falling back to top-level game manifest config.
pub fn extract_min_score_for_xp(game_config_json: &Value, mode_id: &str) -> Option<i64> {
    let mode_min = game_config_json
        .get("modes")
        .and_then(Value::as_array)
        .and_then(|modes| {
            modes.iter().find(|mode| {
                mode.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| id == mode_id)
            })
        })
        .and_then(|mode| {
            mode.get("minScoreForXp")
                .or_else(|| mode.get("min_score_for_xp"))
                .and_then(Value::as_i64)
        });

    mode_min.or_else(|| {
        game_config_json
            .get("minScoreForXp")
            .or_else(|| game_config_json.get("min_score_for_xp"))
            .and_then(Value::as_i64)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn level_curve_is_exact_and_strictly_monotonic() {
        assert_eq!(xp_for_level(0), 0);
        assert_eq!(xp_for_level(1), 0);
        assert_eq!(xp_for_level(2), 100);
        assert_eq!(xp_for_level(3), 240);
        assert_eq!(xp_for_level(5), 710);
        assert_eq!(xp_for_level(10), 4_915);
        assert_eq!(xp_for_level(15), 27_530);
        assert_eq!(xp_for_level(20), 149_158);
        assert_eq!(xp_for_level(200), i64::MAX);

        assert_eq!(level_for_xp(-50), 1);
        assert_eq!(level_for_xp(0), 1);
        assert_eq!(level_for_xp(99), 1);
        assert_eq!(level_for_xp(100), 2);
        assert_eq!(level_for_xp(239), 2);
        assert_eq!(level_for_xp(240), 3);

        for level in 2..=85 {
            let threshold = xp_for_level(level);
            assert!(threshold > xp_for_level(level - 1));
            assert_eq!(level_for_xp(threshold - 1), level - 1);
            assert_eq!(level_for_xp(threshold), level);
        }
    }

    #[test]
    fn anti_farm_duration_and_min_score_return_zero_xp() {
        let too_short = RunXpInput {
            duration_ms: 14_999,
            score: 5_000,
            min_score_for_xp: None,
            is_new_best: true,
            is_daily_completion: true,
            streak_days: 5,
            event_multiplier: 2.0,
        };
        assert_eq!(calculate_raw_run_xp(&too_short), 0);

        let below_min_score = RunXpInput {
            duration_ms: 30_000,
            score: 49,
            min_score_for_xp: Some(50),
            is_new_best: false,
            is_daily_completion: false,
            streak_days: 2,
            event_multiplier: 1.0,
        };
        assert_eq!(calculate_raw_run_xp(&below_min_score), 0);
    }

    #[test]
    fn streak_daily_bonus_and_event_multiplier_scale_cleanly() {
        let base_only = RunXpInput {
            duration_ms: 15_000,
            score: 100,
            min_score_for_xp: None,
            is_new_best: false,
            is_daily_completion: false,
            streak_days: 0,
            event_multiplier: 1.0,
        };
        assert_eq!(calculate_raw_run_xp(&base_only), 15);

        let with_streak_cap = RunXpInput {
            duration_ms: 15_000,
            score: 100,
            min_score_for_xp: None,
            is_new_best: false,
            is_daily_completion: true,
            streak_days: 12, // capped at 5 days (+50%)
            event_multiplier: 2.0,
        };
        // (15 + 50) * 1.5 = 97.5 -> 98; * 2.0 = 196
        assert_eq!(calculate_raw_run_xp(&with_streak_cap), 196);
    }

    #[test]
    fn daily_soft_cap_applies_full_reduced_and_hard_cap_tiers() {
        assert_eq!(apply_daily_soft_cap(0, 100), 100);
        assert_eq!(apply_daily_soft_cap(1_950, 100), 50 + 12);
        assert_eq!(apply_daily_soft_cap(2_000, 100), 25);
        assert_eq!(apply_daily_soft_cap(4_990, 100), 10);
        assert_eq!(apply_daily_soft_cap(5_000, 100), 0);
        assert_eq!(apply_daily_soft_cap(6_000, 100), 0);
    }

    #[test]
    fn cosmetic_milestones_award_every_five_levels() {
        let unlocks = cosmetic_milestones_between(1, 16);
        let ids: Vec<&str> = unlocks.iter().map(|u| u.item_id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["level_5_frame", "level_10_title", "level_15_accent"]
        );
        assert_eq!(unlocks[0].kind, "avatar_frame");
        assert_eq!(unlocks[1].kind, "title");
        assert_eq!(unlocks[2].kind, "card_accent");
    }
}
