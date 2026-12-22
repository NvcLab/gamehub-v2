use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use thiserror::Error;
use utoipa::ToSchema;

const VALID_CATEGORIES: [&str; 10] = [
    "arcade",
    "puzzle",
    "board",
    "card",
    "strategy",
    "simulator",
    "party",
    "trivia",
    "word",
    "action",
];

const VALID_ACCENTS: [&str; 8] = [
    "emerald", "amber", "violet", "indigo", "rose", "cyan", "orange", "sky",
];

const VALID_DISPLAY_MODES: [&str; 2] = ["standard", "immersive"];
const VALID_SUPPORTED_DEVICES: [&str; 2] = ["desktop", "mobile"];
const VALID_ANTICHEAT_STRATEGIES: [&str; 3] =
    ["deterministic_replay", "invariants", "server_authoritative"];
const VALID_SCORE_UNITS: [&str; 5] = ["points", "time_ms", "coins", "elements", "rating"];
const VALID_RATING_STRATEGIES: [&str; 5] = [
    "none",
    "glicko2_1v1",
    "glicko2_ffa",
    "openskill_team",
    "seasonal_points",
];

/// Leaderboard score ordering direction declared by a game mode in `game.json`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum ModeSortOrder {
    Asc,
    Desc,
}

/// Optional rating configuration block inside a mode declaration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameModeRating {
    pub strategy: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// Mode entry declared in `games/<slug>/game.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameModeManifest {
    pub id: String,
    pub sort_order: ModeSortOrder,
    #[serde(default)]
    pub score_unit: Option<String>,
    #[serde(default)]
    pub daily_eligible: bool,
    #[serde(default)]
    pub split_device_leaderboard: bool,
    #[serde(default)]
    pub rating: Option<GameModeRating>,
    #[serde(default)]
    pub locales: Option<Value>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// Structured manifest parsed from `games/<slug>/game.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameManifest {
    pub slug: String,
    pub version: String,
    pub engine_version: i16,
    pub category: String,
    #[serde(default = "default_game_icon")]
    pub icon: String,
    pub accent: String,
    #[serde(default = "default_display_mode")]
    pub display_mode: String,
    #[serde(default = "default_true")]
    pub default_enabled: bool,
    #[serde(default = "default_sort_order")]
    pub sort_order: i32,
    #[serde(default = "default_supported_devices")]
    pub supported_devices: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub anticheat: Option<Value>,
    #[serde(default)]
    pub saves: Option<Value>,
    #[serde(default)]
    pub multiplayer: Option<Value>,
    pub modes: Vec<GameModeManifest>,
    #[serde(default)]
    pub default_settings: Option<Value>,
    #[serde(default)]
    pub achievements: Vec<Value>,
}

/// Validated game manifest paired with its raw JSON payload for `games.config_json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedGameManifest {
    pub slug: String,
    pub version: String,
    pub engine_version: i16,
    pub category: String,
    pub accent: String,
    pub default_enabled: bool,
    pub sort_order: i32,
    pub manifest: GameManifest,
    pub raw_json: Value,
}

/// Errors produced when discovering, reading, or validating `games/*/game.json` manifests.
#[derive(Debug, Error)]
pub enum ManifestError {
    #[error("games path `{0}` exists but is not a directory")]
    NotADirectory(PathBuf),

    #[error("failed to read directory `{path}`: {source}")]
    ReadDir {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },

    #[error("missing required manifest file `{0}`")]
    MissingManifest(PathBuf),

    #[error("failed to read manifest `{path}`: {source}")]
    ReadFile {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },

    #[error("failed to parse JSON manifest `{path}`: {source}")]
    ParseJson {
        path: PathBuf,
        #[source]
        source: serde_json::Error,
    },

    #[error("invalid manifest `{path}`: {reason}")]
    Validation { path: PathBuf, reason: String },
}

fn default_game_icon() -> String {
    "Gamepad2".to_owned()
}

fn default_display_mode() -> String {
    "standard".to_owned()
}

const fn default_true() -> bool {
    true
}

const fn default_sort_order() -> i32 {
    100
}

fn default_supported_devices() -> Vec<String> {
    vec!["desktop".to_owned(), "mobile".to_owned()]
}

/// Scans `games_dir` for `<slug>/game.json` files and returns deterministically sorted validated manifests.
///
/// If `games_dir` does not exist or contains no game subdirectories, returns an empty `Vec`.
pub fn load_manifests_from_dir(games_dir: &Path) -> Result<Vec<ParsedGameManifest>, ManifestError> {
    if !games_dir.exists() {
        tracing::info!(
            games_dir = %games_dir.display(),
            "games directory does not exist; skipping manifest discovery"
        );
        return Ok(Vec::new());
    }

    if !games_dir.is_dir() {
        return Err(ManifestError::NotADirectory(games_dir.to_path_buf()));
    }

    let entries = fs::read_dir(games_dir).map_err(|source| ManifestError::ReadDir {
        path: games_dir.to_path_buf(),
        source,
    })?;

    let mut game_dirs: Vec<(String, PathBuf)> = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|source| ManifestError::ReadDir {
            path: games_dir.to_path_buf(),
            source,
        })?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().into_owned();
        if dir_name.starts_with('.') {
            continue;
        }
        game_dirs.push((dir_name, path));
    }

    game_dirs.sort_by(|a, b| a.0.cmp(&b.0));

    let mut manifests = Vec::with_capacity(game_dirs.len());
    for (dir_name, dir_path) in game_dirs {
        let manifest_path = dir_path.join("game.json");
        if !manifest_path.is_file() {
            return Err(ManifestError::MissingManifest(manifest_path));
        }
        let raw = fs::read_to_string(&manifest_path).map_err(|source| ManifestError::ReadFile {
            path: manifest_path.clone(),
            source,
        })?;
        let parsed = parse_manifest_str(&dir_name, &raw, &manifest_path)?;
        manifests.push(parsed);
    }

    Ok(manifests)
}

/// Parses and validates a single `game.json` manifest string against its expected directory slug.
pub fn parse_manifest_str(
    expected_slug: &str,
    raw: &str,
    source_path: &Path,
) -> Result<ParsedGameManifest, ManifestError> {
    let raw_json: Value = serde_json::from_str(raw).map_err(|source| ManifestError::ParseJson {
        path: source_path.to_path_buf(),
        source,
    })?;

    if !raw_json.is_object() {
        return Err(ManifestError::Validation {
            path: source_path.to_path_buf(),
            reason: "root must be a JSON object".to_owned(),
        });
    }

    let manifest: GameManifest =
        serde_json::from_value(raw_json.clone()).map_err(|source| ManifestError::ParseJson {
            path: source_path.to_path_buf(),
            source,
        })?;

    validate_manifest(expected_slug, &manifest, source_path)?;

    Ok(ParsedGameManifest {
        slug: manifest.slug.clone(),
        version: manifest.version.clone(),
        engine_version: manifest.engine_version,
        category: manifest.category.clone(),
        accent: manifest.accent.clone(),
        default_enabled: manifest.default_enabled,
        sort_order: manifest.sort_order,
        manifest,
        raw_json,
    })
}

fn validate_manifest(
    expected_slug: &str,
    manifest: &GameManifest,
    source_path: &Path,
) -> Result<(), ManifestError> {
    let err = |reason: String| ManifestError::Validation {
        path: source_path.to_path_buf(),
        reason,
    };

    if !is_valid_kebab_slug(&manifest.slug) {
        return Err(err(format!(
            "`slug` (`{}`) must be lowercase kebab-case",
            manifest.slug
        )));
    }
    if manifest.slug != expected_slug {
        return Err(err(format!(
            "`slug` (`{}`) must match directory name (`{expected_slug}`)",
            manifest.slug
        )));
    }
    if !is_valid_semver(&manifest.version) {
        return Err(err(format!(
            "`version` (`{}`) must follow semver (e.g. `1.0.0`)",
            manifest.version
        )));
    }
    if manifest.engine_version < 1 {
        return Err(err(format!(
            "`engineVersion` ({}) must be >= 1",
            manifest.engine_version
        )));
    }
    if !VALID_CATEGORIES.contains(&manifest.category.as_str()) {
        return Err(err(format!(
            "`category` (`{}`) is not a supported category",
            manifest.category
        )));
    }
    if !VALID_ACCENTS.contains(&manifest.accent.as_str()) {
        return Err(err(format!(
            "`accent` (`{}`) is not a supported accent",
            manifest.accent
        )));
    }
    if manifest.icon.trim().is_empty() {
        return Err(err("`icon` must be a non-empty icon name".to_owned()));
    }
    if !VALID_DISPLAY_MODES.contains(&manifest.display_mode.as_str()) {
        return Err(err(format!(
            "`displayMode` (`{}`) must be `standard` or `immersive`",
            manifest.display_mode
        )));
    }
    if manifest.supported_devices.is_empty()
        || manifest
            .supported_devices
            .iter()
            .any(|dev| !VALID_SUPPORTED_DEVICES.contains(&dev.as_str()))
    {
        return Err(err(
            "`supportedDevices` must be a non-empty subset of `desktop`, `mobile`".to_owned(),
        ));
    }

    if let Some(anticheat) = &manifest.anticheat {
        let strategy = anticheat
            .as_object()
            .and_then(|obj| obj.get("strategy"))
            .and_then(Value::as_str);
        if strategy.is_none_or(|s| !VALID_ANTICHEAT_STRATEGIES.contains(&s)) {
            return Err(err(
                "`anticheat.strategy` must be one of `deterministic_replay`, `invariants`, `server_authoritative`"
                    .to_owned(),
            ));
        }
    }

    validate_modes(&manifest.modes, source_path)
}

fn validate_modes(modes: &[GameModeManifest], source_path: &Path) -> Result<(), ManifestError> {
    let err = |reason: String| ManifestError::Validation {
        path: source_path.to_path_buf(),
        reason,
    };

    if modes.is_empty() {
        return Err(err("`modes` must contain at least one mode".to_owned()));
    }

    let mut seen_ids = HashSet::with_capacity(modes.len());
    for (idx, mode) in modes.iter().enumerate() {
        if !is_valid_mode_id(&mode.id) {
            return Err(err(format!(
                "`modes[{idx}].id` (`{}`) must be lowercase alphanumeric with `-` or `_`",
                mode.id
            )));
        }
        if !seen_ids.insert(mode.id.as_str()) {
            return Err(err(format!(
                "`modes[{idx}].id` (`{}`) is duplicated",
                mode.id
            )));
        }
        if let Some(unit) = &mode.score_unit
            && !VALID_SCORE_UNITS.contains(&unit.as_str())
        {
            return Err(err(format!(
                "`modes[{idx}].scoreUnit` (`{unit}`) is not a supported score unit"
            )));
        }
        if let Some(rating) = &mode.rating
            && !VALID_RATING_STRATEGIES.contains(&rating.strategy.as_str())
        {
            return Err(err(format!(
                "`modes[{idx}].rating.strategy` (`{}`) is not a supported rating strategy",
                rating.strategy
            )));
        }
    }

    Ok(())
}

/// Validates a lowercase kebab-case slug (`^[a-z0-9]+(?:-[a-z0-9]+)*$`).
pub fn is_valid_kebab_slug(value: &str) -> bool {
    if value.is_empty() {
        return false;
    }
    value.split('-').all(|part| {
        !part.is_empty()
            && part
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    })
}

fn is_valid_mode_id(value: &str) -> bool {
    if value.is_empty() {
        return false;
    }
    value.split(['-', '_']).all(|part| {
        !part.is_empty()
            && part
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    })
}

fn is_valid_semver(value: &str) -> bool {
    let (core, pre) = match value.split_once('-') {
        Some((core, pre)) => (core, Some(pre)),
        None => (value, None),
    };

    let mut parts = core.split('.');
    let Some(major) = parts.next() else {
        return false;
    };
    let Some(minor) = parts.next() else {
        return false;
    };
    let Some(patch) = parts.next() else {
        return false;
    };
    if parts.next().is_some() {
        return false;
    }

    let numeric_ok = [major, minor, patch]
        .iter()
        .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()));
    if !numeric_ok {
        return false;
    }

    pre.is_none_or(|suffix| {
        !suffix.is_empty()
            && suffix
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
    })
}

#[cfg(test)]
mod tests {
    use std::error::Error;

    use tempfile::TempDir;

    use super::*;

    fn valid_tetris_manifest() -> &'static str {
        r#"{
            "slug": "tetris",
            "version": "1.0.0",
            "engineVersion": 1,
            "category": "puzzle",
            "icon": "Grid2x2",
            "accent": "violet",
            "displayMode": "standard",
            "defaultEnabled": true,
            "sortOrder": 20,
            "supportedDevices": ["desktop", "mobile"],
            "tags": ["puzzle", "arcade"],
            "anticheat": { "strategy": "deterministic_replay", "minDurationMs": 15000 },
            "saves": { "enabled": false, "schemaVersion": 1 },
            "multiplayer": { "enabled": false, "minPlayers": 2, "maxPlayers": 2 },
            "modes": [
                {
                    "id": "marathon",
                    "sortOrder": "desc",
                    "scoreUnit": "points",
                    "dailyEligible": true,
                    "splitDeviceLeaderboard": true,
                    "rating": { "strategy": "none" }
                },
                {
                    "id": "sprint",
                    "sortOrder": "asc",
                    "scoreUnit": "time_ms",
                    "dailyEligible": true,
                    "splitDeviceLeaderboard": true,
                    "rating": { "strategy": "none" }
                }
            ]
        }"#
    }

    #[test]
    fn loads_valid_manifests_in_sorted_order() -> Result<(), Box<dyn Error>> {
        let tmp = TempDir::new()?;
        let tetris_dir = tmp.path().join("tetris");
        let snake_dir = tmp.path().join("snake");
        fs::create_dir_all(&tetris_dir)?;
        fs::create_dir_all(&snake_dir)?;
        fs::write(tetris_dir.join("game.json"), valid_tetris_manifest())?;
        fs::write(
            snake_dir.join("game.json"),
            r#"{
                "slug": "snake",
                "version": "1.2.0-beta.1",
                "engineVersion": 2,
                "category": "arcade",
                "accent": "emerald",
                "modes": [{ "id": "classic", "sortOrder": "desc" }]
            }"#,
        )?;
        // Non-directory files and hidden folders are ignored.
        fs::write(tmp.path().join(".gitkeep"), "")?;
        fs::create_dir_all(tmp.path().join(".hidden"))?;

        let manifests = load_manifests_from_dir(tmp.path())?;
        assert_eq!(manifests.len(), 2);
        assert_eq!(manifests[0].slug, "snake");
        assert_eq!(manifests[0].engine_version, 2);
        assert_eq!(manifests[0].sort_order, 100);
        assert!(manifests[0].default_enabled);

        assert_eq!(manifests[1].slug, "tetris");
        assert_eq!(manifests[1].sort_order, 20);
        assert_eq!(manifests[1].manifest.modes.len(), 2);
        assert_eq!(
            manifests[1].manifest.modes[1].sort_order,
            ModeSortOrder::Asc
        );
        Ok(())
    }

    #[test]
    fn handles_missing_or_empty_games_directory_gracefully() -> Result<(), Box<dyn Error>> {
        let tmp = TempDir::new()?;
        let missing = tmp.path().join("does-not-exist");
        assert_eq!(load_manifests_from_dir(&missing)?.len(), 0);

        let empty = tmp.path().join("empty");
        fs::create_dir_all(&empty)?;
        assert_eq!(load_manifests_from_dir(&empty)?.len(), 0);
        Ok(())
    }

    #[test]
    fn rejects_slug_mismatch_and_invalid_fields() -> Result<(), Box<dyn Error>> {
        let tmp = TempDir::new()?;
        let wrong_dir = tmp.path().join("wrong-slug");
        fs::create_dir_all(&wrong_dir)?;
        fs::write(wrong_dir.join("game.json"), valid_tetris_manifest())?;

        let err = load_manifests_from_dir(tmp.path());
        assert!(matches!(err, Err(ManifestError::Validation { .. })));

        let bad_engine = parse_manifest_str(
            "snake",
            r#"{"slug":"snake","version":"1.0.0","engineVersion":0,"category":"arcade","accent":"emerald","modes":[{"id":"classic","sortOrder":"desc"}]}"#,
            Path::new("games/snake/game.json"),
        );
        assert!(matches!(bad_engine, Err(ManifestError::Validation { .. })));

        let empty_modes = parse_manifest_str(
            "snake",
            r#"{"slug":"snake","version":"1.0.0","engineVersion":1,"category":"arcade","accent":"emerald","modes":[]}"#,
            Path::new("games/snake/game.json"),
        );
        assert!(matches!(empty_modes, Err(ManifestError::Validation { .. })));

        let bad_sort = parse_manifest_str(
            "snake",
            r#"{"slug":"snake","version":"1.0.0","engineVersion":1,"category":"arcade","accent":"emerald","modes":[{"id":"classic","sortOrder":"sideways"}]}"#,
            Path::new("games/snake/game.json"),
        );
        assert!(matches!(bad_sort, Err(ManifestError::ParseJson { .. })));

        let dup_mode = parse_manifest_str(
            "snake",
            r#"{"slug":"snake","version":"1.0.0","engineVersion":1,"category":"arcade","accent":"emerald","modes":[{"id":"classic","sortOrder":"desc"},{"id":"classic","sortOrder":"asc"}]}"#,
            Path::new("games/snake/game.json"),
        );
        assert!(matches!(dup_mode, Err(ManifestError::Validation { .. })));
        Ok(())
    }
}
