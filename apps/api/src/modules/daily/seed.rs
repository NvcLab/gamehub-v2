use std::collections::HashSet;
use std::fmt::Write as _;

use chrono::{DateTime, Duration, NaiveDate, NaiveTime, Utc};
use hmac::{Hmac, KeyInit, Mac};
use idwick_sdk::SecretString;
use secrecy::ExposeSecret;
use sha2::{Digest, Sha256};

use crate::core::error::AppError;
use crate::core::models::GameRecord;
use crate::modules::catalog::GameCatalogDetail;

type HmacSha256 = Hmac<Sha256>;

/// Maximum number of Daily Challenges featured on a single UTC calendar day.
pub const MAX_DAILY_CHALLENGES_PER_DAY: usize = 3;

/// Candidate `(game_slug, mode_id)` eligible for Daily Challenge rotation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DailyCandidate {
    pub game_slug: String,
    pub mode_id: String,
    pub season_id: i32,
}

/// Derives the canonical deterministic Daily Challenge seed:
/// `HMAC-SHA256(DAILY_SECRET, "{YYYY-MM-DD}:{slug}:{mode}")` formatted as 64 lowercase hex chars.
///
/// Matches `docs/DESIGN.md` §8.3.
pub fn derive_daily_seed(
    secret: &SecretString,
    daily_date: NaiveDate,
    game_slug: &str,
    mode_id: &str,
) -> Result<String, AppError> {
    let mut mac = HmacSha256::new_from_slice(secret.expose_secret().as_bytes()).map_err(|err| {
        tracing::error!(error = %err, "failed to initialize HMAC-SHA256 for daily seed");
        AppError::internal("Failed to derive daily seed")
    })?;
    let payload = format!("{}:{game_slug}:{mode_id}", daily_date.format("%Y-%m-%d"));
    mac.update(payload.as_bytes());
    let digest = mac.finalize().into_bytes();
    encode_hex(&digest)
}

/// Computes the current UTC date, next `00:00:00 UTC` reset timestamp, and remaining seconds.
pub fn daily_reset_window(now: DateTime<Utc>) -> (NaiveDate, DateTime<Utc>, u64) {
    let today = now.date_naive();
    let tomorrow = today.succ_opt().unwrap_or(today);
    let next_midnight = if tomorrow > today {
        DateTime::<Utc>::from_naive_utc_and_offset(tomorrow.and_time(NaiveTime::MIN), Utc)
    } else {
        now + Duration::days(1)
    };
    let remaining_secs = next_midnight
        .signed_duration_since(now)
        .num_seconds()
        .max(0);
    let seconds_until_reset = u64::try_from(remaining_secs).unwrap_or(0);
    (today, next_midnight, seconds_until_reset)
}

/// Deterministically selects up to [`MAX_DAILY_CHALLENGES_PER_DAY`] `daily_eligible` `(slug, mode)`
/// entries from enabled catalog games for `daily_date`.
///
/// Falls back cleanly to an empty list when zero games or zero daily-eligible modes exist.
pub fn select_daily_candidates(games: &[GameRecord], daily_date: NaiveDate) -> Vec<DailyCandidate> {
    let mut eligible = Vec::new();
    for game in games {
        if !game.is_enabled {
            continue;
        }
        let detail = GameCatalogDetail::from_record(game);
        for mode in detail.modes {
            if mode.daily_eligible {
                eligible.push(DailyCandidate {
                    game_slug: game.slug.clone(),
                    mode_id: mode.id,
                    season_id: game.current_season_id,
                });
            }
        }
    }

    if eligible.is_empty() {
        return eligible;
    }

    eligible.sort_by(|a, b| {
        a.game_slug
            .cmp(&b.game_slug)
            .then_with(|| a.mode_id.cmp(&b.mode_id))
    });

    if eligible.len() <= MAX_DAILY_CHALLENGES_PER_DAY {
        return eligible;
    }

    let date_str = daily_date.format("%Y-%m-%d").to_string();
    let mut scored: Vec<([u8; 32], DailyCandidate)> = eligible
        .into_iter()
        .map(|candidate| {
            let mut hasher = Sha256::new();
            hasher.update(date_str.as_bytes());
            hasher.update(b":");
            hasher.update(candidate.game_slug.as_bytes());
            hasher.update(b":");
            hasher.update(candidate.mode_id.as_bytes());
            let hash: [u8; 32] = hasher.finalize().into();
            (hash, candidate)
        })
        .collect();

    scored.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.game_slug.cmp(&b.1.game_slug))
            .then_with(|| a.1.mode_id.cmp(&b.1.mode_id))
    });

    // Prefer distinct games first so each enabled daily-eligible game (e.g. Snake, 2048, Tetris)
    // appears in the daily rotation before a second mode from the same game is chosen.
    let mut selected = Vec::with_capacity(MAX_DAILY_CHALLENGES_PER_DAY);
    let mut seen_games = HashSet::with_capacity(MAX_DAILY_CHALLENGES_PER_DAY);
    let mut overflow = Vec::new();

    for (_, candidate) in scored {
        if selected.len() < MAX_DAILY_CHALLENGES_PER_DAY
            && seen_games.insert(candidate.game_slug.clone())
        {
            selected.push(candidate);
        } else {
            overflow.push(candidate);
        }
    }

    if selected.len() < MAX_DAILY_CHALLENGES_PER_DAY {
        let remaining = MAX_DAILY_CHALLENGES_PER_DAY - selected.len();
        selected.extend(overflow.into_iter().take(remaining));
    }

    selected.sort_by(|a, b| {
        a.game_slug
            .cmp(&b.game_slug)
            .then_with(|| a.mode_id.cmp(&b.mode_id))
    });
    selected
}

fn encode_hex(bytes: &[u8]) -> Result<String, AppError> {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(&mut out, "{byte:02x}").map_err(|_| AppError::internal("Hex encoding failed"))?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derive_daily_seed_is_deterministic_and_matches_hmac_sha256_format()
    -> Result<(), Box<dyn std::error::Error>> {
        let secret = SecretString::from("test-daily-hmac-secret-at-least-32-bytes".to_owned());
        let date = NaiveDate::from_ymd_opt(2026, 12, 22).ok_or("invalid date")?;
        let seed_a = derive_daily_seed(&secret, date, "snake", "classic")?;
        let seed_b = derive_daily_seed(&secret, date, "snake", "classic")?;
        assert_eq!(seed_a, seed_b);
        assert_eq!(seed_a.len(), 64);
        assert!(
            seed_a
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        );

        let different_date = NaiveDate::from_ymd_opt(2026, 12, 23).ok_or("invalid date")?;
        let seed_other_day = derive_daily_seed(&secret, different_date, "snake", "classic")?;
        assert_ne!(seed_a, seed_other_day);

        let seed_other_mode = derive_daily_seed(&secret, date, "snake", "sprint")?;
        assert_ne!(seed_a, seed_other_mode);

        let other_secret =
            SecretString::from("different-daily-hmac-secret-at-least-32-bytes".to_owned());
        let seed_other_secret = derive_daily_seed(&other_secret, date, "snake", "classic")?;
        assert_ne!(seed_a, seed_other_secret);
        Ok(())
    }

    #[test]
    fn daily_reset_window_computes_next_utc_midnight() -> Result<(), Box<dyn std::error::Error>> {
        let date = NaiveDate::from_ymd_opt(2026, 12, 22).ok_or("invalid date")?;
        let ts = date.and_hms_opt(23, 59, 0).ok_or("invalid time")?;
        let now = DateTime::<Utc>::from_naive_utc_and_offset(ts, Utc);
        let (today, resets_at, seconds) = daily_reset_window(now);
        assert_eq!(today, date);
        assert_eq!(resets_at.to_rfc3339(), "2026-12-23T00:00:00+00:00");
        assert_eq!(seconds, 60);
        Ok(())
    }
}
