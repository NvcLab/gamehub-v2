use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveTime, Utc, Weekday};

use crate::modules::leaderboards::dto::{LeaderboardDeviceFilter, LeaderboardPeriod};

/// Retention TTL for weekly leaderboard ZSET keys in Valkey 9 (14 days).
pub const WEEKLY_LEADERBOARD_TTL_SECS: i64 = 14 * 86_400;

/// Retention TTL for daily leaderboard ZSET keys in Valkey 9 (7 days).
pub const DAILY_LEADERBOARD_TTL_SECS: i64 = 7 * 86_400;

/// Formats an ISO-8601 week bucket (`YYYY-Www`) from a UTC date.
pub fn format_iso_week(date: NaiveDate) -> String {
    let iso = date.iso_week();
    format!("{:04}-W{:02}", iso.year(), iso.week())
}

/// Formats a UTC calendar date bucket (`YYYY-MM-DD`).
pub fn format_daily_date(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

/// Formats the period suffix segment used in Valkey keys and API responses.
pub fn format_period_key(period: LeaderboardPeriod, reference_date: NaiveDate) -> String {
    match period {
        LeaderboardPeriod::AllTime => "all_time".to_owned(),
        LeaderboardPeriod::Weekly => format!("weekly:{}", format_iso_week(reference_date)),
        LeaderboardPeriod::Daily => format!("daily:{}", format_daily_date(reference_date)),
    }
}

/// Returns the TTL in seconds for a leaderboard period (`None` for `all_time`).
pub const fn period_ttl_secs(period: LeaderboardPeriod) -> Option<i64> {
    match period {
        LeaderboardPeriod::AllTime => None,
        LeaderboardPeriod::Weekly => Some(WEEKLY_LEADERBOARD_TTL_SECS),
        LeaderboardPeriod::Daily => Some(DAILY_LEADERBOARD_TTL_SECS),
    }
}

/// Builds the canonical Valkey 9 Sorted Set key for a leaderboard bucket:
/// - `lb:{slug}:{mode}:s{season}:{device}:all_time`
/// - `lb:{slug}:{mode}:s{season}:{device}:weekly:{YYYY-Www}`
/// - `lb:{slug}:{mode}:s{season}:{device}:daily:{YYYY-MM-DD}`
pub fn leaderboard_key(
    slug: &str,
    mode: &str,
    season_id: i32,
    device: LeaderboardDeviceFilter,
    period: LeaderboardPeriod,
    reference_date: NaiveDate,
) -> String {
    let period_segment = format_period_key(period, reference_date);
    format!(
        "lb:{slug}:{mode}:s{season_id}:{}:{period_segment}",
        device.as_str()
    )
}

/// Builds the canonical Valkey 9 Sorted Set key for the global seasonal XP leaderboard:
/// `lb:platform:season:{season_id}:xp`
pub fn platform_season_xp_key(season_id: i32) -> String {
    format!("lb:platform:season:{season_id}:xp")
}

/// Returns the half-open UTC `[start, end)` time range covering the ISO week containing `date`.
pub fn iso_week_utc_bounds(date: NaiveDate) -> (DateTime<Utc>, DateTime<Utc>) {
    let iso = date.iso_week();
    let monday = NaiveDate::from_isoywd_opt(iso.year(), iso.week(), Weekday::Mon).unwrap_or(date);
    let start = DateTime::<Utc>::from_naive_utc_and_offset(monday.and_time(NaiveTime::MIN), Utc);
    let end = start + Duration::days(7);
    (start, end)
}

/// Returns the half-open UTC `[start, end)` time range covering the UTC day `date`.
pub fn daily_utc_bounds(date: NaiveDate) -> (DateTime<Utc>, DateTime<Utc>) {
    let start = DateTime::<Utc>::from_naive_utc_and_offset(date.and_time(NaiveTime::MIN), Utc);
    let end = start + Duration::days(1);
    (start, end)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_formats_match_database_spec() -> Result<(), Box<dyn std::error::Error>> {
        let date = NaiveDate::from_ymd_opt(2026, 12, 22).ok_or("invalid test date")?;
        assert_eq!(
            leaderboard_key(
                "tetris",
                "sprint",
                3,
                LeaderboardDeviceFilter::Desktop,
                LeaderboardPeriod::AllTime,
                date
            ),
            "lb:tetris:sprint:s3:desktop:all_time"
        );
        assert_eq!(
            leaderboard_key(
                "tetris",
                "sprint",
                3,
                LeaderboardDeviceFilter::All,
                LeaderboardPeriod::Weekly,
                date
            ),
            "lb:tetris:sprint:s3:all:weekly:2026-W52"
        );
        assert_eq!(
            leaderboard_key(
                "snake",
                "classic",
                1,
                LeaderboardDeviceFilter::Mobile,
                LeaderboardPeriod::Daily,
                date
            ),
            "lb:snake:classic:s1:mobile:daily:2026-12-22"
        );
        assert_eq!(period_ttl_secs(LeaderboardPeriod::AllTime), None);
        assert_eq!(
            period_ttl_secs(LeaderboardPeriod::Weekly),
            Some(WEEKLY_LEADERBOARD_TTL_SECS)
        );
        assert_eq!(
            period_ttl_secs(LeaderboardPeriod::Daily),
            Some(DAILY_LEADERBOARD_TTL_SECS)
        );
        Ok(())
    }

    #[test]
    fn utc_bounds_cover_full_iso_week_and_day() -> Result<(), Box<dyn std::error::Error>> {
        let tuesday = NaiveDate::from_ymd_opt(2026, 12, 22).ok_or("invalid date")?;
        let (w_start, w_end) = iso_week_utc_bounds(tuesday);
        assert_eq!(w_start.format("%Y-%m-%d").to_string(), "2026-12-21");
        assert_eq!(w_end.format("%Y-%m-%d").to_string(), "2026-12-28");

        let (d_start, d_end) = daily_utc_bounds(tuesday);
        assert_eq!(d_start.format("%Y-%m-%d").to_string(), "2026-12-22");
        assert_eq!(d_end.format("%Y-%m-%d").to_string(), "2026-12-23");
        Ok(())
    }
}
