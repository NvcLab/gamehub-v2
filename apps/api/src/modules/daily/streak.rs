use chrono::{Datelike, NaiveDate};

use crate::modules::daily::dto::DailyStreakSummaryDto;

/// Number of free monthly streak freezes granted on the 1st of every UTC month.
pub const MONTHLY_FREEZE_ALLOWANCE: i16 = 2;

/// Persistent streak & freeze columns stored on `users`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UserStreakState {
    pub daily_streak: i32,
    pub daily_last_completed: Option<NaiveDate>,
    pub streak_freezes_left: i16,
    pub streak_freeze_reset_at: NaiveDate,
}

/// Result of evaluating a Daily Challenge completion on `today_utc`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StreakUpdateOutcome {
    pub state: UserStreakState,
    /// `true` when this run is the user's first Daily completion on `today_utc`.
    pub completed_first_today: bool,
    /// `true` when a 1-day gap was automatically bridged by consuming a monthly freeze.
    pub freeze_consumed: bool,
    /// `true` when monthly freezes were replenished to [`MONTHLY_FREEZE_ALLOWANCE`] on a new UTC month.
    pub freezes_reset: bool,
}

/// Returns the 1st day of `date`'s UTC calendar month (`YYYY-MM-01`).
pub fn first_of_utc_month(date: NaiveDate) -> NaiveDate {
    NaiveDate::from_ymd_opt(date.year(), date.month(), 1).unwrap_or(date)
}

/// Resets `streak_freezes_left = 2` and `streak_freeze_reset_at = first_of_month` whenever
/// `today_utc` is in a different UTC year/month than `state.streak_freeze_reset_at`.
pub fn normalize_monthly_freezes(
    state: UserStreakState,
    today_utc: NaiveDate,
) -> (UserStreakState, bool) {
    if today_utc.year() != state.streak_freeze_reset_at.year()
        || today_utc.month() != state.streak_freeze_reset_at.month()
    {
        (
            UserStreakState {
                streak_freezes_left: MONTHLY_FREEZE_ALLOWANCE,
                streak_freeze_reset_at: first_of_utc_month(today_utc),
                ..state
            },
            true,
        )
    } else {
        (state, false)
    }
}

/// Pure, deterministic Daily Challenge streak and monthly freeze state transition.
///
/// Rules:
/// - On a new UTC month (`today.year() != reset_at.year() || today.month() != reset_at.month()`),
///   reset `streak_freezes_left = 2` and `streak_freeze_reset_at = first_of_month`.
/// - If `daily_last_completed == Some(today)` (or later): idempotent no-op.
/// - If `daily_last_completed == Some(today - 1 day)`: `daily_streak += 1`.
/// - If `daily_last_completed == Some(today - 2 days)` (missed 1 day) AND `streak_freezes_left > 0`:
///   consume 1 freeze (`streak_freezes_left -= 1`), `daily_streak += 1`, `freeze_consumed = true`.
/// - Otherwise: reset `daily_streak = 1`.
pub fn apply_daily_completion(
    current: UserStreakState,
    today_utc: NaiveDate,
) -> StreakUpdateOutcome {
    let (normalized, freezes_reset) = normalize_monthly_freezes(current, today_utc);

    if let Some(last) = normalized.daily_last_completed {
        if last >= today_utc {
            return StreakUpdateOutcome {
                state: normalized,
                completed_first_today: false,
                freeze_consumed: false,
                freezes_reset,
            };
        }

        let day_gap = today_utc.signed_duration_since(last).num_days();
        if day_gap == 1 {
            return StreakUpdateOutcome {
                state: UserStreakState {
                    daily_streak: normalized.daily_streak.max(0).saturating_add(1),
                    daily_last_completed: Some(today_utc),
                    ..normalized
                },
                completed_first_today: true,
                freeze_consumed: false,
                freezes_reset,
            };
        }

        if day_gap == 2 && normalized.streak_freezes_left > 0 {
            return StreakUpdateOutcome {
                state: UserStreakState {
                    daily_streak: normalized.daily_streak.max(0).saturating_add(1),
                    daily_last_completed: Some(today_utc),
                    streak_freezes_left: normalized.streak_freezes_left - 1,
                    ..normalized
                },
                completed_first_today: true,
                freeze_consumed: true,
                freezes_reset,
            };
        }
    }

    StreakUpdateOutcome {
        state: UserStreakState {
            daily_streak: 1,
            daily_last_completed: Some(today_utc),
            ..normalized
        },
        completed_first_today: true,
        freeze_consumed: false,
        freezes_reset,
    }
}

/// Projects stored [`UserStreakState`] into the public [`DailyStreakSummaryDto`] for `today_utc`,
/// reflecting any new-month freeze replenishment and whether the streak is still active.
pub fn effective_streak_summary(
    current: UserStreakState,
    today_utc: NaiveDate,
) -> DailyStreakSummaryDto {
    let (normalized, _) = normalize_monthly_freezes(current, today_utc);
    let completed_today = normalized.daily_last_completed == Some(today_utc);

    let active_streak = match normalized.daily_last_completed {
        Some(last) => {
            let gap = today_utc.signed_duration_since(last).num_days();
            if gap <= 1 || (gap == 2 && normalized.streak_freezes_left > 0) {
                normalized.daily_streak.max(0)
            } else {
                0
            }
        }
        None => 0,
    };

    DailyStreakSummaryDto {
        current_streak: active_streak,
        freezes_left: normalized.streak_freezes_left,
        completed_today,
        last_completed_date: normalized.daily_last_completed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(year: i32, month: u32, day: u32) -> Result<NaiveDate, &'static str> {
        NaiveDate::from_ymd_opt(year, month, day).ok_or("invalid date")
    }

    #[test]
    fn consecutive_days_increment_and_same_day_is_idempotent()
    -> Result<(), Box<dyn std::error::Error>> {
        let day1 = d(2026, 3, 10)?;
        let day2 = d(2026, 3, 11)?;
        let initial = UserStreakState {
            daily_streak: 0,
            daily_last_completed: None,
            streak_freezes_left: 2,
            streak_freeze_reset_at: d(2026, 3, 1)?,
        };

        let r1 = apply_daily_completion(initial, day1);
        assert_eq!(r1.state.daily_streak, 1);
        assert_eq!(r1.state.daily_last_completed, Some(day1));
        assert!(r1.completed_first_today);
        assert!(!r1.freeze_consumed);

        let r1_dup = apply_daily_completion(r1.state, day1);
        assert_eq!(r1_dup.state.daily_streak, 1);
        assert!(!r1_dup.completed_first_today);
        assert!(!r1_dup.freeze_consumed);

        let r2 = apply_daily_completion(r1.state, day2);
        assert_eq!(r2.state.daily_streak, 2);
        assert_eq!(r2.state.daily_last_completed, Some(day2));
        assert!(r2.completed_first_today);
        assert!(!r2.freeze_consumed);
        Ok(())
    }

    #[test]
    fn one_day_miss_consumes_freeze_and_preserves_streak() -> Result<(), Box<dyn std::error::Error>>
    {
        let state = UserStreakState {
            daily_streak: 5,
            daily_last_completed: Some(d(2026, 3, 10)?),
            streak_freezes_left: 2,
            streak_freeze_reset_at: d(2026, 3, 1)?,
        };

        let outcome = apply_daily_completion(state, d(2026, 3, 12)?);
        assert_eq!(outcome.state.daily_streak, 6);
        assert_eq!(outcome.state.streak_freezes_left, 1);
        assert!(outcome.freeze_consumed);
        assert!(outcome.completed_first_today);

        // Missing 1 day with 0 freezes left resets streak to 1.
        let exhausted = UserStreakState {
            daily_streak: 6,
            daily_last_completed: Some(d(2026, 3, 12)?),
            streak_freezes_left: 0,
            streak_freeze_reset_at: d(2026, 3, 1)?,
        };
        let reset = apply_daily_completion(exhausted, d(2026, 3, 14)?);
        assert_eq!(reset.state.daily_streak, 1);
        assert_eq!(reset.state.streak_freezes_left, 0);
        assert!(!reset.freeze_consumed);
        Ok(())
    }

    #[test]
    fn monthly_freeze_resets_to_two_on_first_of_new_utc_month()
    -> Result<(), Box<dyn std::error::Error>> {
        let state = UserStreakState {
            daily_streak: 9,
            daily_last_completed: Some(d(2026, 3, 30)?),
            streak_freezes_left: 0,
            streak_freeze_reset_at: d(2026, 3, 1)?,
        };

        // On April 1 (missed March 31): monthly freezes reset to 2 first, then 1 is consumed!
        let outcome = apply_daily_completion(state, d(2026, 4, 1)?);
        assert!(outcome.freezes_reset);
        assert!(outcome.freeze_consumed);
        assert_eq!(outcome.state.streak_freeze_reset_at, d(2026, 4, 1)?);
        assert_eq!(outcome.state.streak_freezes_left, 1);
        assert_eq!(outcome.state.daily_streak, 10);
        Ok(())
    }
}
