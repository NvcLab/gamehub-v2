use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use utoipa::ToSchema;

use crate::core::config::AppConfig;
use crate::core::models::{GameRecord, platform_setting_keys};
use crate::modules::catalog::manifest::ModeSortOrder;

/// Current multiplexed WebSocket envelope protocol version (`v: 1`).
pub const WS_PROTOCOL_VERSION: u16 = 1;

const PLATFORM_SETTING_BANNER_KEY: &str = "banner";

/// Public maintenance mode status returned by `GET /api/v1/bootstrap`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, ToSchema)]
pub struct MaintenanceModeStatus {
    pub enabled: bool,
    pub message_en: String,
    pub message_ru: String,
}

impl MaintenanceModeStatus {
    fn from_setting(value: Option<&Value>) -> Self {
        let Some(obj) = value.and_then(Value::as_object) else {
            return Self::default();
        };
        Self {
            enabled: obj.get("enabled").and_then(Value::as_bool).unwrap_or(false),
            message_en: obj
                .get("message_en")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            message_ru: obj
                .get("message_ru")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
        }
    }
}

/// Public platform feature flags returned by `GET /api/v1/bootstrap`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[allow(clippy::struct_excessive_bools)]
pub struct FeatureFlags {
    pub daily_enabled: bool,
    pub pvp_enabled: bool,
    pub guest_play_enabled: bool,
    pub social_enabled: bool,
}

impl Default for FeatureFlags {
    fn default() -> Self {
        Self {
            daily_enabled: true,
            pvp_enabled: true,
            guest_play_enabled: true,
            social_enabled: true,
        }
    }
}

impl FeatureFlags {
    fn from_setting(value: Option<&Value>) -> Self {
        let defaults = Self::default();
        let Some(obj) = value.and_then(Value::as_object) else {
            return defaults;
        };
        Self {
            daily_enabled: obj
                .get("daily_enabled")
                .and_then(Value::as_bool)
                .unwrap_or(defaults.daily_enabled),
            pvp_enabled: obj
                .get("pvp_enabled")
                .and_then(Value::as_bool)
                .unwrap_or(defaults.pvp_enabled),
            guest_play_enabled: obj
                .get("guest_play_enabled")
                .and_then(Value::as_bool)
                .unwrap_or(defaults.guest_play_enabled),
            social_enabled: obj
                .get("social_enabled")
                .and_then(Value::as_bool)
                .unwrap_or(defaults.social_enabled),
        }
    }
}

/// Strictly allowlisted public ad configuration returned by `GET /api/v1/bootstrap`.
///
/// Any server-only keys (API secrets, webhook tokens, signing keys) present in
/// `platform_settings.ads_config` are deliberately omitted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct PublicAdsConfig {
    pub provider: String,
    pub rewarded_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placement_ids: Option<BTreeMap<String, String>>,
}

impl Default for PublicAdsConfig {
    fn default() -> Self {
        Self {
            provider: "disabled".to_owned(),
            rewarded_enabled: false,
            client_id: None,
            placement_ids: None,
        }
    }
}

impl PublicAdsConfig {
    fn from_setting(value: Option<&Value>) -> Self {
        let Some(obj) = value.and_then(Value::as_object) else {
            return Self::default();
        };
        let provider = obj
            .get("provider")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("disabled")
            .to_owned();
        let rewarded_enabled = obj
            .get("rewarded_enabled")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let client_id = obj
            .get("client_id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let placement_ids = obj
            .get("placement_ids")
            .and_then(Value::as_object)
            .map(|map| {
                map.iter()
                    .filter_map(|(k, v)| {
                        v.as_str()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(|s| (k.clone(), s.to_owned()))
                    })
                    .collect::<BTreeMap<String, String>>()
            })
            .filter(|map| !map.is_empty());

        Self {
            provider,
            rewarded_enabled,
            client_id,
            placement_ids,
        }
    }
}

/// Public OIDC metadata returned by `GET /api/v1/bootstrap` so immutable frontend bundles
/// can discover the active `idwick` issuer and public `client_id` at runtime.
///
/// Only non-secret public metadata is included; server-only secrets (`idwick_internal_api_key`,
/// `seat_token_secret`) are never exposed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct PublicOidcConfig {
    pub issuer: String,
    pub client_id: String,
}

impl PublicOidcConfig {
    /// Extracts public OIDC metadata from runtime [`AppConfig`], falling back to
    /// `idwick_audience` when `IDWICK_CLIENT_ID` is not explicitly configured.
    pub fn from_config(config: &AppConfig) -> Self {
        let client_id = config
            .idwick_client_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(config.idwick_audience.as_str())
            .to_owned();
        Self {
            issuer: config.idwick_issuer.clone(),
            client_id,
        }
    }
}

/// Public platform bootstrap response returned by `GET /api/v1/bootstrap`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct BootstrapResponse {
    pub maintenance_mode: MaintenanceModeStatus,
    pub feature_flags: FeatureFlags,
    pub banner: Option<Value>,
    pub ads_config: PublicAdsConfig,
    pub oidc: PublicOidcConfig,
    pub current_season_id: i32,
    pub ws_protocol_version: u16,
}

impl BootstrapResponse {
    /// Builds a sanitized [`BootstrapResponse`] from `platform_settings` rows and public OIDC
    /// runtime metadata.
    pub fn from_platform_settings(
        settings: &HashMap<String, Value>,
        oidc: PublicOidcConfig,
    ) -> Self {
        let maintenance_mode = MaintenanceModeStatus::from_setting(
            settings.get(platform_setting_keys::MAINTENANCE_MODE),
        );
        let feature_flags =
            FeatureFlags::from_setting(settings.get(platform_setting_keys::FEATURE_FLAGS));
        let ads_config =
            PublicAdsConfig::from_setting(settings.get(platform_setting_keys::ADS_CONFIG));
        let current_season_id = settings
            .get(platform_setting_keys::CURRENT_GLOBAL_SEASON)
            .and_then(Value::as_object)
            .and_then(|obj| obj.get("id"))
            .and_then(Value::as_i64)
            .and_then(|id| i32::try_from(id).ok())
            .filter(|&id| id >= 1)
            .unwrap_or(1);

        let banner = settings
            .get(PLATFORM_SETTING_BANNER_KEY)
            .filter(|val| !val.is_null())
            .filter(|val| {
                val.as_object()
                    .and_then(|obj| obj.get("enabled"))
                    .and_then(Value::as_bool)
                    .unwrap_or(true)
            })
            .cloned();

        Self {
            maintenance_mode,
            feature_flags,
            banner,
            ads_config,
            oidc,
            current_season_id,
            ws_protocol_version: WS_PROTOCOL_VERSION,
        }
    }
}

/// Public mode descriptor exposed on catalog responses after applying admin overrides.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct GameModeDto {
    pub id: String,
    pub sort_order: ModeSortOrder,
    pub score_unit: String,
    pub daily_eligible: bool,
    pub split_device_leaderboard: bool,
    pub rating_strategy: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locales: Option<Value>,
}

/// Summary catalog item returned in `GET /api/v1/games`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct GameCatalogItem {
    pub slug: String,
    pub version: String,
    pub engine_version: i16,
    pub current_season_id: i32,
    pub category: String,
    pub icon: String,
    pub accent: String,
    pub display_mode: String,
    pub is_featured: bool,
    pub sort_order: i32,
    pub supported_devices: Vec<String>,
    pub tags: Vec<String>,
    pub multiplayer_enabled: bool,
    pub saves_enabled: bool,
    pub modes: Vec<GameModeDto>,
    pub achievements: Vec<Value>,
    pub updated_at: DateTime<Utc>,
}

/// Response wrapper returned by `GET /api/v1/games`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct GamesListResponse {
    pub games: Vec<GameCatalogItem>,
}

/// Detailed catalog response returned by `GET /api/v1/games/{slug}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct GameCatalogDetail {
    pub slug: String,
    pub version: String,
    pub engine_version: i16,
    pub current_season_id: i32,
    pub category: String,
    pub icon: String,
    pub accent: String,
    pub display_mode: String,
    pub is_featured: bool,
    pub sort_order: i32,
    pub supported_devices: Vec<String>,
    pub tags: Vec<String>,
    pub anticheat: Option<Value>,
    pub saves: Option<Value>,
    pub multiplayer: Option<Value>,
    pub default_settings: Value,
    pub modes: Vec<GameModeDto>,
    pub achievements: Vec<Value>,
    pub config_json: Value,
    pub updated_at: DateTime<Utc>,
}

impl GameCatalogItem {
    /// Projects a [`GameRecord`] into a public [`GameCatalogItem`], stripping disabled modes.
    pub fn from_record(record: &GameRecord) -> Self {
        let disabled_modes = extract_disabled_modes(&record.admin_overrides_json);
        let modes = extract_active_modes(&record.config_json, &disabled_modes);
        let obj = record.config_json.as_object();

        let multiplayer_enabled = obj
            .and_then(|m| m.get("multiplayer"))
            .and_then(Value::as_object)
            .and_then(|mp| mp.get("enabled"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let saves_enabled = obj
            .and_then(|m| m.get("saves"))
            .and_then(Value::as_object)
            .and_then(|sv| sv.get("enabled"))
            .and_then(Value::as_bool)
            .unwrap_or(false);

        Self {
            slug: record.slug.clone(),
            version: record.version.clone(),
            engine_version: record.engine_version,
            current_season_id: record.current_season_id,
            category: record.category.clone(),
            icon: extract_string_field(obj, "icon", "Gamepad2"),
            accent: record.accent.clone(),
            display_mode: extract_string_field(obj, "displayMode", "standard"),
            is_featured: record.is_featured,
            sort_order: record.sort_order,
            supported_devices: extract_string_array(
                obj,
                "supportedDevices",
                &["desktop", "mobile"],
            ),
            tags: extract_string_array(obj, "tags", &[]),
            multiplayer_enabled,
            saves_enabled,
            modes,
            achievements: extract_value_array(obj, "achievements"),
            updated_at: record.updated_at,
        }
    }
}

impl GameCatalogDetail {
    /// Projects a [`GameRecord`] into a public [`GameCatalogDetail`], stripping disabled modes
    /// from both `modes` and `config_json.modes`.
    pub fn from_record(record: &GameRecord) -> Self {
        let disabled_modes = extract_disabled_modes(&record.admin_overrides_json);
        let modes = extract_active_modes(&record.config_json, &disabled_modes);
        let mut sanitized_config = record.config_json.clone();
        if let Some(config_modes) = sanitized_config
            .as_object_mut()
            .and_then(|obj| obj.get_mut("modes"))
            .and_then(Value::as_array_mut)
        {
            config_modes.retain(|entry| {
                entry
                    .as_object()
                    .and_then(|m| m.get("id"))
                    .and_then(Value::as_str)
                    .is_some_and(|id| !disabled_modes.contains(id))
            });
        }

        let obj = record.config_json.as_object();

        Self {
            slug: record.slug.clone(),
            version: record.version.clone(),
            engine_version: record.engine_version,
            current_season_id: record.current_season_id,
            category: record.category.clone(),
            icon: extract_string_field(obj, "icon", "Gamepad2"),
            accent: record.accent.clone(),
            display_mode: extract_string_field(obj, "displayMode", "standard"),
            is_featured: record.is_featured,
            sort_order: record.sort_order,
            supported_devices: extract_string_array(
                obj,
                "supportedDevices",
                &["desktop", "mobile"],
            ),
            tags: extract_string_array(obj, "tags", &[]),
            anticheat: obj.and_then(|m| m.get("anticheat")).cloned(),
            saves: obj.and_then(|m| m.get("saves")).cloned(),
            multiplayer: obj.and_then(|m| m.get("multiplayer")).cloned(),
            default_settings: obj
                .and_then(|m| m.get("defaultSettings"))
                .cloned()
                .unwrap_or_else(|| json!({})),
            modes,
            achievements: extract_value_array(obj, "achievements"),
            config_json: sanitized_config,
            updated_at: record.updated_at,
        }
    }
}

fn extract_disabled_modes(admin_overrides: &Value) -> HashSet<String> {
    let mut disabled = HashSet::new();
    let Some(obj) = admin_overrides.as_object() else {
        return disabled;
    };
    for key in ["disabledModes", "disabled_modes"] {
        if let Some(items) = obj.get(key).and_then(Value::as_array) {
            for item in items.iter().filter_map(Value::as_str) {
                let trimmed = item.trim();
                if !trimmed.is_empty() {
                    disabled.insert(trimmed.to_owned());
                }
            }
        }
    }
    disabled
}

fn extract_active_modes(config_json: &Value, disabled_modes: &HashSet<String>) -> Vec<GameModeDto> {
    let Some(modes) = config_json
        .as_object()
        .and_then(|obj| obj.get("modes"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };

    let mut result = Vec::with_capacity(modes.len());
    for entry in modes {
        let Some(obj) = entry.as_object() else {
            continue;
        };
        let Some(id) = obj.get("id").and_then(Value::as_str) else {
            continue;
        };
        if disabled_modes.contains(id) {
            continue;
        }
        let sort_order = match obj.get("sortOrder").and_then(Value::as_str) {
            Some("asc") => ModeSortOrder::Asc,
            _ => ModeSortOrder::Desc,
        };
        let score_unit = obj
            .get("scoreUnit")
            .and_then(Value::as_str)
            .unwrap_or("points")
            .to_owned();
        let daily_eligible = obj
            .get("dailyEligible")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let split_device_leaderboard = obj
            .get("splitDeviceLeaderboard")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let rating_strategy = obj
            .get("rating")
            .and_then(Value::as_object)
            .and_then(|r| r.get("strategy"))
            .and_then(Value::as_str)
            .unwrap_or("none")
            .to_owned();
        let locales = obj.get("locales").cloned();

        result.push(GameModeDto {
            id: id.to_owned(),
            sort_order,
            score_unit,
            daily_eligible,
            split_device_leaderboard,
            rating_strategy,
            locales,
        });
    }
    result
}

fn extract_string_field(
    obj: Option<&serde_json::Map<String, Value>>,
    key: &str,
    default: &str,
) -> String {
    obj.and_then(|m| m.get(key))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default)
        .to_owned()
}

fn extract_string_array(
    obj: Option<&serde_json::Map<String, Value>>,
    key: &str,
    default: &[&str],
) -> Vec<String> {
    let parsed: Vec<String> = obj
        .and_then(|m| m.get(key))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();

    if parsed.is_empty() {
        default.iter().map(|s| (*s).to_owned()).collect()
    } else {
        parsed
    }
}

fn extract_value_array(obj: Option<&serde_json::Map<String, Value>>, key: &str) -> Vec<Value> {
    obj.and_then(|m| m.get(key))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}
