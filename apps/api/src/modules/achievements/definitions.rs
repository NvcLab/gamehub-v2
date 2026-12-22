use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use thiserror::Error;

use crate::core::error::AppError;
use crate::core::models::GameRecord;
use crate::core::models_progression::{AchievementKind, AchievementRecord};
use crate::modules::achievements::repo::AchievementsRepository;
use crate::modules::catalog::manifest::{
    ManifestError, ParsedGameManifest, load_manifests_from_dir,
};

/// Optional cosmetic unlock granted alongside an achievement or tier.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AchievementCosmeticUnlock {
    pub kind: String,
    #[serde(alias = "itemId")]
    pub item_id: String,
}

/// One ascending tier of a [`AchievementKind::Tiered`] achievement.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AchievementTier {
    pub tier: i16,
    pub target: i64,
    #[serde(alias = "xpReward", default)]
    pub xp_reward: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unlock: Option<AchievementCosmeticUnlock>,
}

/// Normalized achievement definition ready to be upserted into `achievements`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AchievementDefinition {
    pub id: String,
    pub game_slug: Option<String>,
    pub kind: AchievementKind,
    pub tiers: Vec<AchievementTier>,
    pub xp_reward: i32,
    pub icon: String,
    pub rule_json: Value,
    pub locales_json: Value,
}

impl AchievementDefinition {
    /// Serializes [`Self::tiers`] to JSON for storage in `achievements.tiers_json`.
    pub fn tiers_json(&self) -> Value {
        serde_json::to_value(&self.tiers).unwrap_or_else(|_| Value::Array(Vec::new()))
    }
}

/// Summary produced after synchronizing platform and game achievement definitions.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct AchievementSyncSummary {
    pub total: usize,
    pub platform_count: usize,
    pub game_count: usize,
}

/// Errors returned when loading game manifests and synchronizing achievement definitions.
#[derive(Debug, Error)]
pub enum AchievementSyncError {
    #[error(transparent)]
    Manifest(#[from] ManifestError),

    #[error(transparent)]
    Repository(#[from] AppError),
}

/// Returns built-in platform-level achievements (`game_slug = NULL`) covering all three
/// progression kinds (`one_shot`, `tiered`, `secret`) and cosmetic `user_unlocks` rewards.
pub fn platform_builtin_achievements() -> Vec<AchievementDefinition> {
    vec![
        platform_first_run_achievement(),
        platform_run_veteran_achievement(),
        platform_xp_collector_achievement(),
        platform_daily_devotee_achievement(),
        platform_midnight_runner_achievement(),
    ]
}

fn platform_first_run_achievement() -> AchievementDefinition {
    AchievementDefinition {
        id: "platform_first_verified_run".to_owned(),
        game_slug: None,
        kind: AchievementKind::OneShot,
        tiers: Vec::new(),
        xp_reward: 50,
        icon: "Rocket".to_owned(),
        rule_json: json!({
            "metric": "total_runs",
            "op": "gte",
            "target": 1,
            "unlock": {
                "kind": "title",
                "item_id": "ach_arcade_rookie"
            }
        }),
        locales_json: json!({
            "en": {
                "title": "First Steps",
                "description": "Complete your first verified game run."
            },
            "ru": {
                "title": "Первые шаги",
                "description": "Завершите свой первый верифицированный забег."
            }
        }),
    }
}

fn platform_run_veteran_achievement() -> AchievementDefinition {
    AchievementDefinition {
        id: "platform_run_veteran".to_owned(),
        game_slug: None,
        kind: AchievementKind::Tiered,
        tiers: vec![
            AchievementTier {
                tier: 1,
                target: 5,
                xp_reward: 75,
                unlock: None,
            },
            AchievementTier {
                tier: 2,
                target: 25,
                xp_reward: 150,
                unlock: None,
            },
            AchievementTier {
                tier: 3,
                target: 100,
                xp_reward: 350,
                unlock: Some(AchievementCosmeticUnlock {
                    kind: "avatar_frame".to_owned(),
                    item_id: "ach_veteran_frame".to_owned(),
                }),
            },
        ],
        xp_reward: 75,
        icon: "Flame".to_owned(),
        rule_json: json!({
            "metric": "total_runs",
            "op": "gte"
        }),
        locales_json: json!({
            "en": {
                "title": "Arcade Veteran",
                "description": "Complete 5, 25, or 100 verified runs across any games."
            },
            "ru": {
                "title": "Ветеран аркады",
                "description": "Завершите 5, 25 или 100 верифицированных забегов в любых играх."
            }
        }),
    }
}

fn platform_xp_collector_achievement() -> AchievementDefinition {
    AchievementDefinition {
        id: "platform_xp_collector".to_owned(),
        game_slug: None,
        kind: AchievementKind::Tiered,
        tiers: vec![
            AchievementTier {
                tier: 1,
                target: 500,
                xp_reward: 50,
                unlock: None,
            },
            AchievementTier {
                tier: 2,
                target: 2_500,
                xp_reward: 150,
                unlock: None,
            },
            AchievementTier {
                tier: 3,
                target: 10_000,
                xp_reward: 300,
                unlock: Some(AchievementCosmeticUnlock {
                    kind: "card_accent".to_owned(),
                    item_id: "ach_xp_gold".to_owned(),
                }),
            },
        ],
        xp_reward: 50,
        icon: "Sparkles".to_owned(),
        rule_json: json!({
            "metric": "total_xp",
            "op": "gte"
        }),
        locales_json: json!({
            "en": {
                "title": "XP Collector",
                "description": "Accumulate 500, 2,500, or 10,000 eternal XP."
            },
            "ru": {
                "title": "Коллекционер опыта",
                "description": "Накопите 500, 2 500 или 10 000 вечного XP."
            }
        }),
    }
}

fn platform_daily_devotee_achievement() -> AchievementDefinition {
    AchievementDefinition {
        id: "platform_daily_devotee".to_owned(),
        game_slug: None,
        kind: AchievementKind::Secret,
        tiers: Vec::new(),
        xp_reward: 250,
        icon: "CalendarCheck".to_owned(),
        rule_json: json!({
            "metric": "daily_streak",
            "op": "gte",
            "target": 7,
            "unlock": {
                "kind": "title",
                "item_id": "ach_streak_master"
            }
        }),
        locales_json: json!({
            "en": {
                "title": "Seven-Day Spark",
                "description": "Maintain a 7-day Daily Challenge streak."
            },
            "ru": {
                "title": "Недельный ритм",
                "description": "Удерживайте серию Daily Challenge 7 дней подряд."
            }
        }),
    }
}

fn platform_midnight_runner_achievement() -> AchievementDefinition {
    AchievementDefinition {
        id: "platform_midnight_runner".to_owned(),
        game_slug: None,
        kind: AchievementKind::Secret,
        tiers: Vec::new(),
        xp_reward: 150,
        icon: "Moon".to_owned(),
        rule_json: json!({
            "metric": "utc_hour",
            "op": "eq",
            "target": 0,
            "unlock": {
                "kind": "title",
                "item_id": "ach_night_owl"
            }
        }),
        locales_json: json!({
            "en": {
                "title": "Midnight Runner",
                "description": "Complete a verified run during the midnight UTC hour."
            },
            "ru": {
                "title": "Полуночный бегун",
                "description": "Завершите верифицированный забег в полночь по UTC."
            }
        }),
    }
}

/// Parses declarative `achievements[]` entries from a game's `config_json` (`game.json`).
pub fn parse_game_achievements(game_slug: &str, config_json: &Value) -> Vec<AchievementDefinition> {
    let Some(items) = config_json.get("achievements").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut defs = Vec::with_capacity(items.len());
    for raw in items {
        if let Some(def) = parse_single_game_achievement(game_slug, raw) {
            defs.push(def);
        }
    }
    defs
}

fn parse_single_game_achievement(game_slug: &str, raw: &Value) -> Option<AchievementDefinition> {
    let obj = raw.as_object()?;
    let id = obj
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_owned();

    let is_secret_flag = obj.get("secret").and_then(Value::as_bool).unwrap_or(false);
    let kind = match obj.get("kind").and_then(Value::as_str) {
        Some("tiered") => AchievementKind::Tiered,
        Some("secret") => AchievementKind::Secret,
        Some("one_shot") if is_secret_flag => AchievementKind::Secret,
        Some("one_shot") | None => {
            if is_secret_flag {
                AchievementKind::Secret
            } else {
                AchievementKind::OneShot
            }
        }
        Some(other) => {
            tracing::warn!(
                achievement_id = %id,
                game_slug,
                kind = other,
                "skipping achievement with unsupported kind"
            );
            return None;
        }
    };

    let tiers = parse_tiers(obj.get("tiers").or_else(|| obj.get("tiers_json")));
    let explicit_xp = obj
        .get("xpReward")
        .or_else(|| obj.get("xp_reward"))
        .and_then(Value::as_i64)
        .and_then(|v| i32::try_from(v).ok())
        .filter(|&v| v >= 0);

    let xp_reward = match kind {
        AchievementKind::Tiered => explicit_xp
            .or_else(|| tiers.first().map(|t| t.xp_reward.max(0)))
            .unwrap_or(0),
        AchievementKind::OneShot | AchievementKind::Secret => explicit_xp.unwrap_or(50),
    };

    let icon = obj
        .get("icon")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Trophy")
        .to_owned();

    let mut rule_json = obj
        .get("rule")
        .or_else(|| obj.get("rule_json"))
        .cloned()
        .filter(Value::is_object)?;

    if let Some(unlock) = obj.get("unlock")
        && let Some(rule_map) = rule_json.as_object_mut()
        && !rule_map.contains_key("unlock")
    {
        rule_map.insert("unlock".to_owned(), unlock.clone());
    }

    let locales_json = obj
        .get("locales")
        .or_else(|| obj.get("locales_json"))
        .cloned()
        .filter(Value::is_object)
        .unwrap_or_else(|| {
            json!({
                "en": { "title": id, "description": "" },
                "ru": { "title": id, "description": "" }
            })
        });

    Some(AchievementDefinition {
        id,
        game_slug: Some(game_slug.to_owned()),
        kind,
        tiers,
        xp_reward,
        icon,
        rule_json,
        locales_json,
    })
}

/// Parses and sorts tier definitions from a `tiers_json` array.
pub fn parse_tiers(value: Option<&Value>) -> Vec<AchievementTier> {
    let Some(arr) = value.and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut tiers = Vec::with_capacity(arr.len());
    for (idx, item) in arr.iter().enumerate() {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let fallback_tier = i16::try_from(idx + 1).unwrap_or(i16::MAX);
        let tier = obj
            .get("tier")
            .and_then(Value::as_i64)
            .and_then(|v| i16::try_from(v).ok())
            .filter(|&t| t >= 1)
            .unwrap_or(fallback_tier);
        let Some(target) = obj.get("target").and_then(Value::as_i64) else {
            continue;
        };
        let xp_reward = obj
            .get("xpReward")
            .or_else(|| obj.get("xp_reward"))
            .and_then(Value::as_i64)
            .and_then(|v| i32::try_from(v).ok())
            .filter(|&v| v >= 0)
            .unwrap_or(0);
        let unlock = parse_cosmetic_unlock(obj.get("unlock"));
        tiers.push(AchievementTier {
            tier,
            target,
            xp_reward,
            unlock,
        });
    }
    tiers.sort_by_key(|t| t.tier);
    tiers
}

/// Parses an optional cosmetic unlock `{ kind, item_id | itemId }` object.
pub fn parse_cosmetic_unlock(value: Option<&Value>) -> Option<AchievementCosmeticUnlock> {
    let obj = value.and_then(Value::as_object)?;
    let kind = obj
        .get("kind")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_owned();
    let item_id = obj
        .get("item_id")
        .or_else(|| obj.get("itemId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_owned();
    Some(AchievementCosmeticUnlock { kind, item_id })
}

/// Parses the tiers array attached to a persisted [`AchievementRecord`].
pub fn tiers_from_record(record: &AchievementRecord) -> Vec<AchievementTier> {
    parse_tiers(Some(&record.tiers_json))
}

/// Synchronizes built-in platform achievements plus all declarative achievements from parsed
/// `games/*/game.json` manifests into `achievements`.
pub async fn sync_achievements_from_manifests(
    manifests: &[ParsedGameManifest],
    repo: &dyn AchievementsRepository,
) -> Result<AchievementSyncSummary, AppError> {
    let mut defs = platform_builtin_achievements();
    let platform_count = defs.len();
    let mut game_count = 0;

    for manifest in manifests {
        let parsed = parse_game_achievements(&manifest.slug, &manifest.raw_json);
        game_count += parsed.len();
        defs.extend(parsed);
    }

    let total = repo.upsert_definitions(&defs).await?;
    Ok(AchievementSyncSummary {
        total,
        platform_count,
        game_count,
    })
}

/// Synchronizes built-in platform achievements plus declarative achievements extracted from
/// synced [`GameRecord`] rows.
pub async fn sync_achievements_from_games(
    games: &[GameRecord],
    repo: &dyn AchievementsRepository,
) -> Result<AchievementSyncSummary, AppError> {
    let mut defs = platform_builtin_achievements();
    let platform_count = defs.len();
    let mut game_count = 0;

    for game in games {
        let parsed = parse_game_achievements(&game.slug, &game.config_json);
        game_count += parsed.len();
        defs.extend(parsed);
    }

    let total = repo.upsert_definitions(&defs).await?;
    Ok(AchievementSyncSummary {
        total,
        platform_count,
        game_count,
    })
}

/// Scans `games_dir` for `<slug>/game.json` manifests and upserts both platform and per-game
/// achievements into `achievements` (intended for startup sync after catalog sync).
pub async fn sync_achievements_from_dir(
    games_dir: &Path,
    repo: &dyn AchievementsRepository,
) -> Result<AchievementSyncSummary, AchievementSyncError> {
    let manifests = load_manifests_from_dir(games_dir)?;
    let summary = sync_achievements_from_manifests(&manifests, repo).await?;
    Ok(summary)
}
