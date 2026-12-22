use std::collections::HashMap;

use chrono::{DateTime, NaiveDate, Utc};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_runs::DeviceType;
use crate::modules::catalog::{CatalogRepository, GameCatalogDetail, ModeSortOrder};
use crate::modules::leaderboards::dto::{LeaderboardDeviceFilter, LeaderboardPeriod};
use crate::modules::leaderboards::keys::{
    daily_utc_bounds, iso_week_utc_bounds, leaderboard_key, period_ttl_secs,
};
use crate::modules::leaderboards::repo::{LeaderboardRepository, WarmupPeriodRow};
use crate::modules::leaderboards::store::LeaderboardStore;

/// Summary produced after warming Valkey 9 leaderboard ZSETs from `PostgreSQL` 18.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct WarmupSummary {
    pub keys_warmed: usize,
    pub all_time_entries: usize,
    pub weekly_entries: usize,
    pub daily_entries: usize,
}

type KeyBucketMap = HashMap<(String, ModeSortOrder, Option<i64>), Vec<(Uuid, i64)>>;

/// Idempotently populates Valkey 9 leaderboard ZSETs (`all_time` from `best_scores`, current
/// `weekly` and `daily` buckets from `verified` `game_runs`) while skipping `leaderboard_banned`
/// users and preserving `GT`/`LT` score monotonicity.
pub async fn warmup_leaderboards(
    repo: &dyn LeaderboardRepository,
    store: &dyn LeaderboardStore,
    catalog_repo: &dyn CatalogRepository,
) -> Result<WarmupSummary, AppError> {
    warmup_leaderboards_at(repo, store, catalog_repo, Utc::now()).await
}

/// Deterministic clock-injected variant of [`warmup_leaderboards`] for reproducible tests.
pub async fn warmup_leaderboards_at(
    repo: &dyn LeaderboardRepository,
    store: &dyn LeaderboardStore,
    catalog_repo: &dyn CatalogRepository,
    now: DateTime<Utc>,
) -> Result<WarmupSummary, AppError> {
    let games = catalog_repo.list_enabled_games().await?;
    let mut sort_orders: HashMap<(String, String), ModeSortOrder> = HashMap::new();
    for record in &games {
        let detail = GameCatalogDetail::from_record(record);
        for mode in detail.modes {
            sort_orders.insert((detail.slug.clone(), mode.id), mode.sort_order);
        }
    }

    let today = now.date_naive();
    let (week_start, week_end) = iso_week_utc_bounds(today);
    let (day_start, day_end) = daily_utc_bounds(today);

    let mut buckets: KeyBucketMap = HashMap::new();
    let mut summary = WarmupSummary::default();

    // 1. All-time buckets from `best_scores`.
    let all_time_rows = repo.fetch_all_time_warmup_scores().await?;
    for row in all_time_rows {
        let Some(&sort_order) = sort_orders.get(&(row.game_slug.clone(), row.mode_id.clone()))
        else {
            continue;
        };
        push_device_and_all(
            &mut buckets,
            &row.game_slug,
            &row.mode_id,
            row.season_id,
            row.device_type,
            LeaderboardPeriod::AllTime,
            today,
            sort_order,
            row.user_id,
            row.best_score,
        );
        summary.all_time_entries += 1;
    }

    // 2. Current ISO week buckets from `game_runs WHERE anticheat_status = 'verified'`.
    let weekly_rows = repo
        .fetch_period_warmup_scores(week_start, week_end)
        .await?;
    summary.weekly_entries = collect_period_rows(
        &mut buckets,
        &sort_orders,
        weekly_rows,
        LeaderboardPeriod::Weekly,
        today,
    );

    // 3. Current UTC day buckets from `game_runs WHERE anticheat_status = 'verified'`.
    let daily_rows = repo.fetch_period_warmup_scores(day_start, day_end).await?;
    summary.daily_entries = collect_period_rows(
        &mut buckets,
        &sort_orders,
        daily_rows,
        LeaderboardPeriod::Daily,
        today,
    );

    for ((key, sort_order, ttl), entries) in buckets {
        if entries.is_empty() {
            continue;
        }
        store
            .upsert_key_scores(key, entries, sort_order, ttl)
            .await?;
        summary.keys_warmed += 1;
    }

    Ok(summary)
}

fn collect_period_rows(
    buckets: &mut KeyBucketMap,
    sort_orders: &HashMap<(String, String), ModeSortOrder>,
    rows: Vec<WarmupPeriodRow>,
    period: LeaderboardPeriod,
    reference_date: NaiveDate,
) -> usize {
    let mut count = 0_usize;
    for row in rows {
        let Some(&sort_order) = sort_orders.get(&(row.game_slug.clone(), row.mode_id.clone()))
        else {
            continue;
        };
        let best_score = match sort_order {
            ModeSortOrder::Desc => row.max_score,
            ModeSortOrder::Asc => row.min_score,
        };
        push_device_and_all(
            buckets,
            &row.game_slug,
            &row.mode_id,
            row.season_id,
            row.device_type,
            period,
            reference_date,
            sort_order,
            row.user_id,
            best_score,
        );
        count += 1;
    }
    count
}

#[allow(clippy::too_many_arguments)]
fn push_device_and_all(
    buckets: &mut KeyBucketMap,
    slug: &str,
    mode_id: &str,
    season_id: i32,
    device_type: DeviceType,
    period: LeaderboardPeriod,
    reference_date: NaiveDate,
    sort_order: ModeSortOrder,
    user_id: Uuid,
    score: i64,
) {
    let ttl = period_ttl_secs(period);
    for device in [
        LeaderboardDeviceFilter::from(device_type),
        LeaderboardDeviceFilter::All,
    ] {
        let key = leaderboard_key(slug, mode_id, season_id, device, period, reference_date);
        buckets
            .entry((key, sort_order, ttl))
            .or_default()
            .push((user_id, score));
    }
}
