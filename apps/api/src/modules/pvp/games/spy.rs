//! Authoritative server-side room handler for **Spy / Spyfall+ (`spy`)** (3–12 players).
//!
//! Features 5 bilingual categories (125 curated entries total) plus a `"mixed"` mode,
//! strict Fog-of-War projection so spies and spectators never see the secret before
//! the round finishes, in-round spy final-guess bluffing, and multi-player voting.

use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::modules::pvp::engine::RoomHandler;

const MIN_PLAYERS: usize = 3;
const MAX_PLAYERS: usize = 12;
const DEFAULT_SPY_COUNT: usize = 1;
const MAX_SPY_COUNT: usize = 3;
const DEFAULT_ROUND_MINUTES: u8 = 6;
const MIN_ROUND_MINUTES: u8 = 3;
const MAX_ROUND_MINUTES: u8 = 10;

/// Concrete secret category for a round.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpyCategory {
    Locations,
    Items,
    Characters,
    Professions,
    Worlds,
}

impl SpyCategory {
    const ALL: [Self; 5] = [
        Self::Locations,
        Self::Items,
        Self::Characters,
        Self::Professions,
        Self::Worlds,
    ];

    const fn as_id(self) -> &'static str {
        match self {
            Self::Locations => "locations",
            Self::Items => "items",
            Self::Characters => "characters",
            Self::Professions => "professions",
            Self::Worlds => "worlds",
        }
    }

    const fn title_en(self) -> &'static str {
        match self {
            Self::Locations => "Locations",
            Self::Items => "Objects & Artifacts",
            Self::Characters => "Characters & Heroes",
            Self::Professions => "Professions",
            Self::Worlds => "Movies & Worlds",
        }
    }

    const fn title_ru(self) -> &'static str {
        match self {
            Self::Locations => "Локации",
            Self::Items => "Предметы",
            Self::Characters => "Персонажи и герои",
            Self::Professions => "Профессии",
            Self::Worlds => "Фильмы и миры",
        }
    }
}

/// Host-selected category filter (`All` picks randomly across all 5 categories each round).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CategoryFilter {
    All,
    Only(SpyCategory),
}

impl CategoryFilter {
    fn from_str_lossy(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "all" | "mixed" => Some(Self::All),
            "locations" => Some(Self::Only(SpyCategory::Locations)),
            "items" => Some(Self::Only(SpyCategory::Items)),
            "characters" => Some(Self::Only(SpyCategory::Characters)),
            "professions" => Some(Self::Only(SpyCategory::Professions)),
            "worlds" => Some(Self::Only(SpyCategory::Worlds)),
            _ => None,
        }
    }

    const fn as_mode_id(self) -> &'static str {
        match self {
            Self::All => "mixed",
            Self::Only(cat) => cat.as_id(),
        }
    }

    const fn as_config_id(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Only(cat) => cat.as_id(),
        }
    }
}

/// A single bilingual secret entry in the Spy catalog.
#[derive(Debug, Clone, Copy)]
struct SpyEntry {
    id: &'static str,
    category: SpyCategory,
    title_en: &'static str,
    title_ru: &'static str,
    hint_en: &'static str,
    hint_ru: &'static str,
}

/// Internal phase of a Spy round.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum SpyPhase {
    Waiting,
    Discussion,
    Voting,
    Finished,
}

/// Winning faction at the end of a round.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum WinnerSide {
    Civilians,
    Spies,
}

/// Recorded spy final-guess attempt.
#[derive(Debug, Clone)]
struct SpyGuessRecord {
    spy_seat: u8,
    guessed_id: &'static str,
    guessed_en: &'static str,
    guessed_ru: &'static str,
    correct: bool,
}

/// Authoritative server-side room handler for `spy`.
pub struct SpyRoomHandler {
    category_filter: CategoryFilter,
    configured_spy_count: usize,
    round_minutes: u8,
    phase: SpyPhase,
    round_number: u32,
    player_count: usize,
    player_names: Vec<String>,
    active_category: SpyCategory,
    secret: Option<&'static SpyEntry>,
    spies: Vec<u8>,
    starter_seat: Option<u8>,
    round_started_at: Option<DateTime<Utc>>,
    vote_caller: Option<u8>,
    votes: BTreeMap<u8, u8>,
    accused_seat: Option<u8>,
    spy_guess: Option<SpyGuessRecord>,
    winner_side: Option<WinnerSide>,
    end_reason: Option<&'static str>,
    rng_counter: u64,
}

impl SpyRoomHandler {
    pub fn new(mode_id: &str) -> Self {
        let category_filter =
            CategoryFilter::from_str_lossy(mode_id).unwrap_or(CategoryFilter::All);
        let active_category = match category_filter {
            CategoryFilter::All => SpyCategory::Locations,
            CategoryFilter::Only(cat) => cat,
        };
        Self {
            category_filter,
            configured_spy_count: DEFAULT_SPY_COUNT,
            round_minutes: DEFAULT_ROUND_MINUTES,
            phase: SpyPhase::Waiting,
            round_number: 0,
            player_count: 0,
            player_names: Vec::new(),
            active_category,
            secret: None,
            spies: Vec::new(),
            starter_seat: None,
            round_started_at: None,
            vote_caller: None,
            votes: BTreeMap::new(),
            accused_seat: None,
            spy_guess: None,
            winner_side: None,
            end_reason: None,
            rng_counter: 0,
        }
    }

    fn next_random_usize(&mut self, upper_exclusive: usize) -> usize {
        if upper_exclusive <= 1 {
            return 0;
        }
        self.rng_counter = self.rng_counter.wrapping_add(1);
        let mut bytes = [0_u8; 8];
        let val = if getrandom::fill(&mut bytes).is_ok() {
            u64::from_le_bytes(bytes)
        } else {
            // Deterministic fallback if OS CSPRNG is unavailable.
            let seed = self
                .rng_counter
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            seed ^ (seed >> 33)
        };
        let bound = u64::try_from(upper_exclusive).unwrap_or(1);
        usize::try_from(val % bound).unwrap_or(0)
    }

    fn start_new_round(&mut self) {
        let count = self.player_count.clamp(MIN_PLAYERS, MAX_PLAYERS);
        self.player_count = count;
        self.round_number = self.round_number.saturating_add(1);

        let category = match self.category_filter {
            CategoryFilter::Only(cat) => cat,
            CategoryFilter::All => {
                let idx = self.next_random_usize(SpyCategory::ALL.len());
                SpyCategory::ALL
                    .get(idx)
                    .copied()
                    .unwrap_or(SpyCategory::Locations)
            }
        };
        self.active_category = category;

        let pool = entries_for_category(category);
        let secret_idx = self.next_random_usize(pool.len());
        self.secret = pool.get(secret_idx).copied();

        let max_allowed_spies = (count / 3).max(1).min(count.saturating_sub(1).max(1));
        let spy_count = self.configured_spy_count.clamp(1, max_allowed_spies);

        let mut seats: Vec<u8> = (0..count)
            .filter_map(|idx| u8::try_from(idx).ok())
            .collect();
        for i in (1..seats.len()).rev() {
            let j = self.next_random_usize(i + 1);
            seats.swap(i, j);
        }
        seats.truncate(spy_count);
        seats.sort_unstable();
        self.spies = seats;

        let starter_idx = self.next_random_usize(count);
        self.starter_seat = u8::try_from(starter_idx).ok();
        self.round_started_at = Some(Utc::now());
        self.vote_caller = None;
        self.votes.clear();
        self.accused_seat = None;
        self.spy_guess = None;
        self.winner_side = None;
        self.end_reason = None;
        self.phase = SpyPhase::Discussion;
    }

    fn handle_configure(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != SpyPhase::Waiting {
            return Err("Settings can only be changed before the round starts".to_owned());
        }
        if seat != 0 {
            return Err("Only the host can configure the match".to_owned());
        }
        if let Some(cat_raw) = action.get("category").and_then(Value::as_str) {
            let parsed = CategoryFilter::from_str_lossy(cat_raw)
                .ok_or_else(|| format!("Unknown category `{cat_raw}`"))?;
            self.category_filter = parsed;
            if let CategoryFilter::Only(cat) = parsed {
                self.active_category = cat;
            }
        }
        if let Some(spy_raw) = action.get("spy_count").and_then(Value::as_u64) {
            let clamped = usize::try_from(spy_raw)
                .unwrap_or(MAX_SPY_COUNT)
                .clamp(1, MAX_SPY_COUNT);
            self.configured_spy_count = clamped;
        }
        if let Some(mins_raw) = action.get("round_minutes").and_then(Value::as_u64) {
            let clamped = u8::try_from(mins_raw)
                .unwrap_or(MAX_ROUND_MINUTES)
                .clamp(MIN_ROUND_MINUTES, MAX_ROUND_MINUTES);
            self.round_minutes = clamped;
        }
        Ok(())
    }

    fn handle_start_vote(&mut self, seat: u8) -> Result<(), String> {
        if self.phase != SpyPhase::Discussion {
            return Err("Voting can only be called during discussion".to_owned());
        }
        if usize::from(seat) >= self.player_count {
            return Err("Invalid player seat".to_owned());
        }
        self.phase = SpyPhase::Voting;
        self.vote_caller = Some(seat);
        self.votes.clear();
        Ok(())
    }

    fn handle_vote(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != SpyPhase::Voting {
            return Err("Voting is not currently active".to_owned());
        }
        if usize::from(seat) >= self.player_count {
            return Err("Invalid voter seat".to_owned());
        }
        let target_raw = action
            .get("target_seat")
            .and_then(Value::as_u64)
            .ok_or_else(|| "Vote action requires numeric `target_seat`".to_owned())?;
        let target_seat =
            u8::try_from(target_raw).map_err(|_| "Invalid `target_seat`".to_owned())?;
        if usize::from(target_seat) >= self.player_count {
            return Err("Target seat is out of range".to_owned());
        }
        if target_seat == seat {
            return Err("You cannot vote for yourself".to_owned());
        }

        self.votes.insert(seat, target_seat);

        if self.votes.len() >= self.player_count {
            self.resolve_votes();
        }
        Ok(())
    }

    fn resolve_votes(&mut self) {
        let mut tally: BTreeMap<u8, usize> = BTreeMap::new();
        for &target in self.votes.values() {
            *tally.entry(target).or_insert(0) += 1;
        }

        let max_votes = tally.values().copied().max().unwrap_or(0);
        let top_seats: Vec<u8> = tally
            .iter()
            .filter_map(|(&seat, &count)| (count == max_votes).then_some(seat))
            .collect();

        if top_seats.len() == 1
            && let Some(&accused) = top_seats.first()
        {
            self.accused_seat = Some(accused);
            if self.spies.contains(&accused) {
                self.winner_side = Some(WinnerSide::Civilians);
                self.end_reason = Some("spy_caught");
            } else {
                self.winner_side = Some(WinnerSide::Spies);
                self.end_reason = Some("civilian_voted_out");
            }
        } else {
            self.accused_seat = None;
            self.winner_side = Some(WinnerSide::Spies);
            self.end_reason = Some("vote_tied");
        }
        self.phase = SpyPhase::Finished;
    }

    fn handle_spy_guess(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != SpyPhase::Discussion && self.phase != SpyPhase::Voting {
            return Err("Spy guess is only allowed while the round is active".to_owned());
        }
        if !self.spies.contains(&seat) {
            return Err("Only a spy can submit a secret guess".to_owned());
        }
        let secret_id = action
            .get("secret_id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Spy guess requires non-empty `secret_id`".to_owned())?;

        let pool = entries_for_category(self.active_category);
        let guessed_entry = pool
            .into_iter()
            .find(|entry| entry.id == secret_id)
            .ok_or_else(|| "Guessed secret is not in the active category".to_owned())?;

        let is_correct = self
            .secret
            .is_some_and(|actual| actual.id == guessed_entry.id);
        self.spy_guess = Some(SpyGuessRecord {
            spy_seat: seat,
            guessed_id: guessed_entry.id,
            guessed_en: guessed_entry.title_en,
            guessed_ru: guessed_entry.title_ru,
            correct: is_correct,
        });
        if is_correct {
            self.winner_side = Some(WinnerSide::Spies);
            self.end_reason = Some("spy_guessed_secret");
        } else {
            self.winner_side = Some(WinnerSide::Civilians);
            self.end_reason = Some("spy_wrong_guess");
        }
        self.phase = SpyPhase::Finished;
        Ok(())
    }

    fn build_vote_tally(&self) -> Vec<Value> {
        let mut tally: BTreeMap<u8, usize> = BTreeMap::new();
        for &target in self.votes.values() {
            *tally.entry(target).or_insert(0) += 1;
        }
        let mut pairs: Vec<(u8, usize)> = tally.into_iter().collect();
        pairs.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        pairs
            .into_iter()
            .map(|(seat, votes)| json!({ "seat": seat, "votes": votes }))
            .collect()
    }
}

impl RoomHandler for SpyRoomHandler {
    fn game_slug(&self) -> &'static str {
        "spy"
    }

    fn mode_id(&self) -> String {
        self.category_filter.as_mode_id().to_owned()
    }

    fn min_players(&self) -> usize {
        MIN_PLAYERS
    }

    fn max_players(&self) -> usize {
        MAX_PLAYERS
    }

    fn auto_start_when_full(&self) -> bool {
        false
    }

    fn allow_waiting_actions(&self) -> bool {
        true
    }

    fn on_match_start(&mut self, player_count: usize, player_names: &[String]) {
        self.player_count = player_count;
        self.player_names = player_names.to_vec();
        self.start_new_round();
    }

    fn apply_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        let kind = action
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| "Action must include string `type`".to_owned())?;

        match kind {
            "configure" => self.handle_configure(seat, action),
            "start_vote" => self.handle_start_vote(seat),
            "vote" => self.handle_vote(seat, action),
            "spy_guess" => self.handle_spy_guess(seat, action),
            other => Err(format!("Unsupported spy action `{other}`")),
        }
    }

    fn project_state(&self, viewer_seat: Option<u8>) -> Value {
        let config = json!({
            "category": self.category_filter.as_config_id(),
            "spy_count": self.configured_spy_count,
            "round_minutes": self.round_minutes,
        });

        if self.phase == SpyPhase::Waiting {
            return json!({
                "phase": self.phase,
                "round_number": self.round_number,
                "config": config,
                "player_count": self.player_count,
                "your_seat": viewer_seat,
                "role": Value::Null,
                "is_spy": false,
                "secret": Value::Null,
            });
        }

        let viewer_is_spy = viewer_seat.is_some_and(|s| self.spies.contains(&s));
        let viewer_is_seated = viewer_seat.is_some_and(|s| usize::from(s) < self.player_count);
        let role = if viewer_is_spy {
            "spy"
        } else if viewer_is_seated {
            "civilian"
        } else {
            "spectator"
        };

        let candidates: Vec<Value> = entries_for_category(self.active_category)
            .into_iter()
            .map(|entry| {
                json!({
                    "id": entry.id,
                    "title_en": entry.title_en,
                    "title_ru": entry.title_ru,
                })
            })
            .collect();

        // STRICT Fog of War: secret is visible ONLY to civilians during active play,
        // or to everyone once the round is finished. Spies & spectators NEVER receive it early.
        let show_secret = self.phase == SpyPhase::Finished || (viewer_is_seated && !viewer_is_spy);
        let secret_json = if show_secret {
            self.secret.map_or(Value::Null, |entry| {
                json!({
                    "id": entry.id,
                    "title_en": entry.title_en,
                    "title_ru": entry.title_ru,
                    "hint_en": entry.hint_en,
                    "hint_ru": entry.hint_ru,
                })
            })
        } else {
            Value::Null
        };

        let fellow_spies: Vec<u8> = if viewer_is_spy {
            self.spies
                .iter()
                .copied()
                .filter(|&s| Some(s) != viewer_seat)
                .collect()
        } else {
            Vec::new()
        };

        let voted_seats: Vec<u8> = self.votes.keys().copied().collect();
        let your_vote = viewer_seat.and_then(|s| self.votes.get(&s).copied());

        let mut payload = json!({
            "phase": self.phase,
            "round_number": self.round_number,
            "config": config,
            "player_count": self.player_count,
            "your_seat": viewer_seat,
            "role": role,
            "is_spy": viewer_is_spy,
            "fellow_spies": fellow_spies,
            "spy_count": self.spies.len(),
            "active_category": {
                "id": self.active_category.as_id(),
                "title_en": self.active_category.title_en(),
                "title_ru": self.active_category.title_ru(),
            },
            "secret": secret_json,
            "candidates": candidates,
            "starter_seat": self.starter_seat,
            "round_started_at": self.round_started_at,
            "round_minutes": self.round_minutes,
            "vote_caller": self.vote_caller,
            "voted_seats": voted_seats,
            "your_vote": your_vote,
        });

        if self.phase == SpyPhase::Finished
            && let Some(obj) = payload.as_object_mut()
        {
            let votes_map: serde_json::Map<String, Value> = self
                .votes
                .iter()
                .map(|(voter, target)| (voter.to_string(), json!(target)))
                .collect();
            let spy_guess_json = self.spy_guess.as_ref().map_or(Value::Null, |g| {
                json!({
                    "spy_seat": g.spy_seat,
                    "guessed_id": g.guessed_id,
                    "guessed_en": g.guessed_en,
                    "guessed_ru": g.guessed_ru,
                    "correct": g.correct,
                })
            });
            obj.insert("spies".to_owned(), json!(self.spies));
            obj.insert("winner_side".to_owned(), json!(self.winner_side));
            obj.insert("end_reason".to_owned(), json!(self.end_reason));
            obj.insert("accused_seat".to_owned(), json!(self.accused_seat));
            obj.insert("votes".to_owned(), Value::Object(votes_map));
            obj.insert(
                "vote_tally".to_owned(),
                Value::Array(self.build_vote_tally()),
            );
            obj.insert("spy_guess".to_owned(), spy_guess_json);
        }

        payload
    }

    fn is_finished(&self) -> bool {
        self.phase == SpyPhase::Finished
    }

    fn winner_seat(&self) -> Option<u8> {
        match self.winner_side {
            Some(WinnerSide::Spies) => self.spies.first().copied(),
            Some(WinnerSide::Civilians) => (0..self.player_count)
                .filter_map(|idx| u8::try_from(idx).ok())
                .find(|seat| !self.spies.contains(seat)),
            None => None,
        }
    }

    fn reset_for_rematch(&mut self) {
        self.start_new_round();
    }
}

fn entries_for_category(category: SpyCategory) -> Vec<&'static SpyEntry> {
    SPY_ENTRIES
        .iter()
        .filter(|entry| entry.category == category)
        .collect()
}

/// 125 curated bilingual entries across 5 rich categories (25 per category).
const SPY_ENTRIES: &[SpyEntry] = &[
    // ==================== 1. LOCATIONS (25) ====================
    SpyEntry {
        id: "loc_submarine",
        category: SpyCategory::Locations,
        title_en: "Submarine",
        title_ru: "Подводная лодка",
        hint_en: "Role idea: Sonar operator, captain, or cook in tight steel corridors.",
        hint_ru: "Идея роли: акустик, капитан или кок в тесных стальных отсеках.",
    },
    SpyEntry {
        id: "loc_space_station",
        category: SpyCategory::Locations,
        title_en: "Space Station",
        title_ru: "Космическая станция",
        hint_en: "Role idea: Flight engineer or botanist floating in zero gravity.",
        hint_ru: "Идея роли: бортинженер или биолог в невесомости на орбите.",
    },
    SpyEntry {
        id: "loc_pirate_ship",
        category: SpyCategory::Locations,
        title_en: "Pirate Ship",
        title_ru: "Пиратский корабль",
        hint_en: "Role idea: Quartermaster, lookout in the crow's nest, or prisoner.",
        hint_ru: "Идея роли: боцман, вперёдсмотрящий на мачте или пленник.",
    },
    SpyEntry {
        id: "loc_circus_backstage",
        category: SpyCategory::Locations,
        title_en: "Circus Backstage",
        title_ru: "Закулисье цирка",
        hint_en: "Role idea: Acrobat, lion tamer, or makeup artist before the curtain rises.",
        hint_ru: "Идея роли: акробат, дрессировщик или гримёр перед выходом на арену.",
    },
    SpyEntry {
        id: "loc_billionaire_bunker",
        category: SpyCategory::Locations,
        title_en: "Billionaire's Bunker",
        title_ru: "Бункер миллиардера",
        hint_en: "Role idea: Security chief, private chef, or paranoid tech mogul.",
        hint_ru: "Идея роли: начальник охраны, личный повар или параноидальный магнат.",
    },
    SpyEntry {
        id: "loc_night_train",
        category: SpyCategory::Locations,
        title_en: "Night Express Train",
        title_ru: "Ночной экспресс",
        hint_en: "Role idea: Conductor, dining car waiter, or sleepless passenger.",
        hint_ru: "Идея роли: проводник, официант вагона-ресторана или бессонный пассажир.",
    },
    SpyEntry {
        id: "loc_film_studio",
        category: SpyCategory::Locations,
        title_en: "Film Studio",
        title_ru: "Киностудия",
        hint_en: "Role idea: Stunt coordinator, boom mic operator, or nervous lead actor.",
        hint_ru: "Идея роли: постановщик трюков, звукооператор или нервный актёр.",
    },
    SpyEntry {
        id: "loc_antarctic_base",
        category: SpyCategory::Locations,
        title_en: "Antarctic Research Base",
        title_ru: "Антарктическая база",
        hint_en: "Role idea: Glaciologist, radio operator, or medic waiting out a blizzard.",
        hint_ru: "Идея роли: гляциолог, радист или врач во время полярной бури.",
    },
    SpyEntry {
        id: "loc_medieval_castle",
        category: SpyCategory::Locations,
        title_en: "Medieval Castle",
        title_ru: "Средневековый замок",
        hint_en: "Role idea: Court jester, blacksmith, or royal guard on the battlements.",
        hint_ru: "Идея роли: придворный шут, кузнец или стражник на крепостной стене.",
    },
    SpyEntry {
        id: "loc_underwater_hotel",
        category: SpyCategory::Locations,
        title_en: "Underwater Hotel",
        title_ru: "Подводный отель",
        hint_en: "Role idea: Concierge, scuba guide, or guest watching sharks outside.",
        hint_ru: "Идея роли: консьерж, инструктор по дайвингу или гость у стеклянной стены.",
    },
    SpyEntry {
        id: "loc_cruise_liner",
        category: SpyCategory::Locations,
        title_en: "Cruise Liner",
        title_ru: "Круизный лайнер",
        hint_en: "Role idea: Deck entertainer, bartender, or seasick VIP tourist.",
        hint_ru: "Идея роли: аниматор на палубе, бармен или укачавшийся турист.",
    },
    SpyEntry {
        id: "loc_museum_at_night",
        category: SpyCategory::Locations,
        title_en: "Museum at Night",
        title_ru: "Музей ночью",
        hint_en: "Role idea: Night watchman, art curator, or overly curious restorer.",
        hint_ru: "Идея роли: ночной охранник, куратор выставки или реставратор.",
    },
    SpyEntry {
        id: "loc_ski_resort",
        category: SpyCategory::Locations,
        title_en: "Alpine Ski Resort",
        title_ru: "Горнолыжный курорт",
        hint_en: "Role idea: Ski instructor, rescue patroller, or chalet barista.",
        hint_ru: "Идея роли: инструктор по лыжам, спасатель или бариста в шале.",
    },
    SpyEntry {
        id: "loc_secret_lab",
        category: SpyCategory::Locations,
        title_en: "Secret Laboratory",
        title_ru: "Секретная лаборатория",
        hint_en: "Role idea: Bio-engineer, hazmat cleaner, or whistleblower intern.",
        hint_ru: "Идея роли: биоинженер, специалист по химзащите или стажёр.",
    },
    SpyEntry {
        id: "loc_haunted_mansion",
        category: SpyCategory::Locations,
        title_en: "Haunted Mansion",
        title_ru: "Особняк с привидениями",
        hint_en: "Role idea: Ghost hunter, estate realtor, or skeptic journalist.",
        hint_ru: "Идея роли: охотник за привидениями, риелтор или журналист-скептик.",
    },
    SpyEntry {
        id: "loc_casino_royale",
        category: SpyCategory::Locations,
        title_en: "Grand Casino",
        title_ru: "Роскошное казино",
        hint_en: "Role idea: Croupier, high roller, or pit boss watching the cameras.",
        hint_ru: "Идея роли: крупье, азартный игрок или начальник зала у камер.",
    },
    SpyEntry {
        id: "loc_desert_oasis",
        category: SpyCategory::Locations,
        title_en: "Desert Oasis",
        title_ru: "Оазис в пустыне",
        hint_en: "Role idea: Caravan guide, botanist, or treasure seeker resting by water.",
        hint_ru: "Идея роли: проводник каравана, ботаник или искатель сокровищ.",
    },
    SpyEntry {
        id: "loc_jazz_club",
        category: SpyCategory::Locations,
        title_en: "Underground Jazz Club",
        title_ru: "Подпольный джаз-клуб",
        hint_en: "Role idea: Saxophonist, sound tech, or regular in the corner booth.",
        hint_ru: "Идея роли: саксофонист, звукорежиссёр или завсегдатай за угловым столиком.",
    },
    SpyEntry {
        id: "loc_zoo",
        category: SpyCategory::Locations,
        title_en: "City Zoo",
        title_ru: "Городской зоопарк",
        hint_en: "Role idea: Veterinarian, feeder, or school trip chaperone.",
        hint_ru: "Идея роли: ветеринар, смотритель вольеров или экскурсовод.",
    },
    SpyEntry {
        id: "loc_botanical_garden",
        category: SpyCategory::Locations,
        title_en: "Botanical Conservatory",
        title_ru: "Ботанический сад",
        hint_en: "Role idea: Orchid specialist, wedding photographer, or gardener.",
        hint_ru: "Идея роли: специалист по орхидеям, фотограф или садовник.",
    },
    SpyEntry {
        id: "loc_airport_terminal",
        category: SpyCategory::Locations,
        title_en: "Airport Terminal",
        title_ru: "Терминал аэропорта",
        hint_en: "Role idea: Customs officer, duty-free clerk, or stranded traveler.",
        hint_ru: "Идея роли: таможенник, продавец Duty Free или пассажир с пересадкой.",
    },
    SpyEntry {
        id: "loc_tv_news_studio",
        category: SpyCategory::Locations,
        title_en: "Live TV News Studio",
        title_ru: "Студия новостей",
        hint_en: "Role idea: News anchor, teleprompter operator, or live guest.",
        hint_ru: "Идея роли: телеведущий, оператор суфлёра или гость прямого эфира.",
    },
    SpyEntry {
        id: "loc_viking_village",
        category: SpyCategory::Locations,
        title_en: "Viking Village",
        title_ru: "Деревня викингов",
        hint_en: "Role idea: Shipbuilder, skald storyteller, or shieldmaiden.",
        hint_ru: "Идея роли: корабел, скальд-рассказчик или воительница.",
    },
    SpyEntry {
        id: "loc_chocolate_factory",
        category: SpyCategory::Locations,
        title_en: "Chocolate Factory",
        title_ru: "Шоколадная фабрика",
        hint_en: "Role idea: Master chocolatier, taste tester, or safety inspector.",
        hint_ru: "Идея роли: главный шоколатье, дегустатор или инспектор качества.",
    },
    SpyEntry {
        id: "loc_volcano_observatory",
        category: SpyCategory::Locations,
        title_en: "Volcano Observatory",
        title_ru: "Обсерватория на вулкане",
        hint_en: "Role idea: Seismologist, drone pilot, or thermal suit technician.",
        hint_ru: "Идея роли: сейсмолог, пилот дрона или техник термозащиты.",
    },
    // ==================== 2. ITEMS (25) ====================
    SpyEntry {
        id: "item_time_machine",
        category: SpyCategory::Items,
        title_en: "Time Machine",
        title_ru: "Машина времени",
        hint_en: "Think about dials, paradoxes, fuel, and where you would go first.",
        hint_ru: "Подумайте о циферблатах, парадоксах и о том, в какую эпоху отправиться.",
    },
    SpyEntry {
        id: "item_smartphone",
        category: SpyCategory::Items,
        title_en: "Smartphone",
        title_ru: "Смартфон",
        hint_en: "Fits in a pocket, glows in the dark, and dies right when you need it.",
        hint_ru: "Помещается в карман, светится в темноте и разряжается в важный момент.",
    },
    SpyEntry {
        id: "item_compass",
        category: SpyCategory::Items,
        title_en: "Magnetic Compass",
        title_ru: "Компас",
        hint_en: "Works without batteries, hates magnets, and guides lost travelers.",
        hint_ru: "Работает без батареек, боится магнитов и выручает в пути.",
    },
    SpyEntry {
        id: "item_antique_mirror",
        category: SpyCategory::Items,
        title_en: "Antique Mirror",
        title_ru: "Старинное зеркало",
        hint_en: "Fragile, heavy, hangs on a wall, and shows everything backwards.",
        hint_ru: "Хрупкое, тяжёлое, висит на стене и показывает всё наоборот.",
    },
    SpyEntry {
        id: "item_secret_briefcase",
        category: SpyCategory::Items,
        title_en: "Locked Briefcase",
        title_ru: "Чемодан с секретом",
        hint_en: "Combination locks, mysterious weight, and hand-delivered in movies.",
        hint_ru: "Кодовый замок, загадочный вес и передача из рук в руки.",
    },
    SpyEntry {
        id: "item_flashlight",
        category: SpyCategory::Items,
        title_en: "Flashlight",
        title_ru: "Фонарик",
        hint_en: "Essential during power outages, camping trips, and spooky basements.",
        hint_ru: "Незаменим при отключении света, в походе и в тёмном подвале.",
    },
    SpyEntry {
        id: "item_violin",
        category: SpyCategory::Items,
        title_en: "Violin",
        title_ru: "Скрипка",
        hint_en: "Wood, strings, rosin, and years of practice to avoid squeaking.",
        hint_ru: "Дерево, струны, канифоль и годы тренировок, чтобы не скрипела.",
    },
    SpyEntry {
        id: "item_gas_mask",
        category: SpyCategory::Items,
        title_en: "Gas Mask",
        title_ru: "Противогаз",
        hint_en: "Rubber straps, filter canister, fogged lenses, and muffled voice.",
        hint_ru: "Резина, фильтр, запотевшие стёкла и приглушённый голос.",
    },
    SpyEntry {
        id: "item_golden_ring",
        category: SpyCategory::Items,
        title_en: "Golden Ring",
        title_ru: "Золотое кольцо",
        hint_en: "Small, precious, easy to lose in grass, and full of symbolism.",
        hint_ru: "Маленькое, ценное, легко потерять и полно символизма.",
    },
    SpyEntry {
        id: "item_telescope",
        category: SpyCategory::Items,
        title_en: "Telescope",
        title_ru: "Телескоп",
        hint_en: "Tripod, lenses, clear night skies, and distant craters.",
        hint_ru: "Штатив, линзы, ясное ночное небо и далёкие кратеры.",
    },
    SpyEntry {
        id: "item_mechanical_watch",
        category: SpyCategory::Items,
        title_en: "Mechanical Watch",
        title_ru: "Механические часы",
        hint_en: "Tiny gears, quiet ticking, worn on the wrist, needs winding.",
        hint_ru: "Крошечные шестерёнки, тихое тиканье на запястье и ручной завод.",
    },
    SpyEntry {
        id: "item_magic_lamp",
        category: SpyCategory::Items,
        title_en: "Magic Lamp",
        title_ru: "Волшебная лампа",
        hint_en: "Dusty brass, three big decisions, and careful wording required.",
        hint_ru: "Пыльная латунь, три важных желания и точные формулировки.",
    },
    SpyEntry {
        id: "item_vinyl_record",
        category: SpyCategory::Items,
        title_en: "Vinyl Record",
        title_ru: "Виниловая пластинка",
        hint_en: "Spinning grooves, warm crackle, cardboard sleeve, and needle.",
        hint_ru: "Вращающиеся дорожки, тёплый треск, картонный конверт и игла.",
    },
    SpyEntry {
        id: "item_umbrella",
        category: SpyCategory::Items,
        title_en: "Umbrella",
        title_ru: "Зонт",
        hint_en: "Forgotten on buses, flips inside out in strong wind.",
        hint_ru: "Часто забывают в транспорте, выворачивается на сильном ветру.",
    },
    SpyEntry {
        id: "item_locked_diary",
        category: SpyCategory::Items,
        title_en: "Diary with a Lock",
        title_ru: "Дневник с замком",
        hint_en: "Handwritten secrets, tiny key, hidden under a mattress.",
        hint_ru: "Рукописные тайны, крошечный ключик, спрятан под подушкой.",
    },
    SpyEntry {
        id: "item_hot_air_balloon",
        category: SpyCategory::Items,
        title_en: "Hot Air Balloon",
        title_ru: "Воздушный шар",
        hint_en: "Wicker basket, roaring burner, and drifting wherever the wind blows.",
        hint_ru: "Плетёная корзина, шумная горелка и полёт по воле ветра.",
    },
    SpyEntry {
        id: "item_walkie_talkie",
        category: SpyCategory::Items,
        title_en: "Walkie-Talkie",
        title_ru: "Рация",
        hint_en: "Push to talk, static crackle, shared channel, say 'over'.",
        hint_ru: "Нажал — говоришь, помехи в эфире, общий канал и слово «приём».",
    },
    SpyEntry {
        id: "item_chessboard",
        category: SpyCategory::Items,
        title_en: "Chessboard",
        title_ru: "Шахматная доска",
        hint_en: "64 squares, wooden pieces, silent tension, and clever traps.",
        hint_ru: "64 клетки, деревянные фигуры, тихое напряжение и хитрые ловушки.",
    },
    SpyEntry {
        id: "item_polaroid_camera",
        category: SpyCategory::Items,
        title_en: "Instant Camera",
        title_ru: "Фотоаппарат Polaroid",
        hint_en: "Bright flash, whirring sound, and a white-bordered memory developing.",
        hint_ru: "Яркая вспышка, жужжание и снимок в белой рамке, проявляющийся в руках.",
    },
    SpyEntry {
        id: "item_treasure_map",
        category: SpyCategory::Items,
        title_en: "Treasure Map",
        title_ru: "Карта сокровищ",
        hint_en: "Torn edges, dotted path, cryptic landmarks, and a big X.",
        hint_ru: "Оборванные края, пунктирный маршрут, ориентиры и крестик.",
    },
    SpyEntry {
        id: "item_crystal_ball",
        category: SpyCategory::Items,
        title_en: "Crystal Ball",
        title_ru: "Хрустальный шар",
        hint_en: "Heavy glass sphere, dim candlelight, and vague predictions.",
        hint_ru: "Тяжёлый стеклянный шар, полумрак и туманные предсказания.",
    },
    SpyEntry {
        id: "item_typewriter",
        category: SpyCategory::Items,
        title_en: "Typewriter",
        title_ru: "Печатная машинка",
        hint_en: "Loud clacking keys, ink ribbon, carriage return bell, no backspace.",
        hint_ru: "Громкий стук клавиш, чернильная лента, звонок каретки и нет отмены.",
    },
    SpyEntry {
        id: "item_parachute",
        category: SpyCategory::Items,
        title_en: "Parachute",
        title_ru: "Парашют",
        hint_en: "Folded silk backpack, ripcord pull, and a dramatic slow descent.",
        hint_ru: "Уложенный ранец, кольцо для раскрытия и плавный спуск с высоты.",
    },
    SpyEntry {
        id: "item_swiss_knife",
        category: SpyCategory::Items,
        title_en: "Swiss Army Knife",
        title_ru: "Швейцарский нож",
        hint_en: "Red handle, corkscrew, tiny scissors, and a tool for every crisis.",
        hint_ru: "Красная рукоять, штопор, маленькие ножницы и инструмент на все случаи.",
    },
    SpyEntry {
        id: "item_vinyl_cassette",
        category: SpyCategory::Items,
        title_en: "Audio Cassette",
        title_ru: "Аудиокассета",
        hint_en: "Magnetic tape, two spools, side A/B, and rewinding with a pencil.",
        hint_ru: "Магнитная лента, две катушки, стороны А/Б и перемотка карандашом.",
    },
    // ==================== 3. CHARACTERS (25) ====================
    SpyEntry {
        id: "char_sherlock",
        category: SpyCategory::Characters,
        title_en: "Sherlock Holmes",
        title_ru: "Шерлок Холмс",
        hint_en: "Sharp eye for tiny clues, London fog, violin, and loyal friend.",
        hint_ru: "Внимание к мельчайшим уликам, лондонский туман, скрипка и верный друг.",
    },
    SpyEntry {
        id: "char_darth_vader",
        category: SpyCategory::Characters,
        title_en: "Darth Vader",
        title_ru: "Дарт Вейдер",
        hint_en: "Heavy breathing, dark armor, glowing red blade, and dramatic family twist.",
        hint_ru: "Тяжёлое дыхание, чёрная броня, алый клинок и семейная тайна.",
    },
    SpyEntry {
        id: "char_harry_potter",
        category: SpyCategory::Characters,
        title_en: "Harry Potter",
        title_ru: "Гарри Поттер",
        hint_en: "Round glasses, boarding school, broomstick sports, and famous scar.",
        hint_ru: "Круглые очки, школа-интернат, полёты на метле и знаменитый шрам.",
    },
    SpyEntry {
        id: "char_robin_hood",
        category: SpyCategory::Characters,
        title_en: "Robin Hood",
        title_ru: "Робин Гуд",
        hint_en: "Forest hideout, archery skills, green hood, and redistributing gold.",
        hint_ru: "Лесной лагерь, меткий лук, зелёный капюшон и забота о бедных.",
    },
    SpyEntry {
        id: "char_cleopatra",
        category: SpyCategory::Characters,
        title_en: "Cleopatra",
        title_ru: "Клеопатра",
        hint_en: "Ancient Nile politics, gold jewelry, sharp diplomacy, and Rome.",
        hint_ru: "Древний Нил, золотые украшения, тонкая дипломатия и Рим.",
    },
    SpyEntry {
        id: "char_batman",
        category: SpyCategory::Characters,
        title_en: "Batman",
        title_ru: "Бэтмен",
        hint_en: "Billionaire by day, rooftop cape by night, gadgets, no superpowers.",
        hint_ru: "Миллиардер днём, плащ на крышах ночью, гаджеты и никаких суперсил.",
    },
    SpyEntry {
        id: "char_shrek",
        category: SpyCategory::Characters,
        title_en: "Shrek",
        title_ru: "Шрек",
        hint_en: "Loves quiet swamps, talkative sidekick, layers like an onion.",
        hint_ru: "Ценит тихое болото, болтливый спутник и многослойный характер.",
    },
    SpyEntry {
        id: "char_jack_sparrow",
        category: SpyCategory::Characters,
        title_en: "Captain Jack Sparrow",
        title_ru: "Капитан Джек Воробей",
        hint_en: "Swaying walk, broken compass, clever escapes, and love for his ship.",
        hint_ru: "Покачивающаяся походка, странный компас, хитрые побеги и свой корабль.",
    },
    SpyEntry {
        id: "char_iron_man",
        category: SpyCategory::Characters,
        title_en: "Iron Man",
        title_ru: "Железный человек",
        hint_en: "Witty inventor, flying metal suit, glowing chest reactor, AI assistant.",
        hint_ru: "Остроумный изобретатель, летающий костюм, реактор на груди и ИИ.",
    },
    SpyEntry {
        id: "char_gandalf",
        category: SpyCategory::Characters,
        title_en: "Gandalf",
        title_ru: "Гэндальф",
        hint_en: "Long beard, wooden staff, fireworks, and arriving precisely when he means to.",
        hint_ru: "Длинная борода, посох, фейерверки и появление точно в нужный миг.",
    },
    SpyEntry {
        id: "char_dracula",
        category: SpyCategory::Characters,
        title_en: "Count Dracula",
        title_ru: "Граф Дракула",
        hint_en: "Mountain castle, night owl, dislikes garlic and mirrors, aristocratic manners.",
        hint_ru: "Горный замок, ночной образ жизни, не любит чеснок и зеркала.",
    },
    SpyEntry {
        id: "char_cinderella",
        category: SpyCategory::Characters,
        title_en: "Cinderella",
        title_ru: "Золушка",
        hint_en: "Strict midnight curfew, royal ball, pumpkin transport, and lost shoe.",
        hint_ru: "Строгий срок до полуночи, королевский бал, тыква и потерянная туфелька.",
    },
    SpyEntry {
        id: "char_james_bond",
        category: SpyCategory::Characters,
        title_en: "James Bond",
        title_ru: "Джеймс Бонд",
        hint_en: "Tailored tuxedo, gadget cars, shaken drinks, and secret license.",
        hint_ru: "Безупречный смокинг, шпионские авто, коктейли и секретный номер.",
    },
    SpyEntry {
        id: "char_spiderman",
        category: SpyCategory::Characters,
        title_en: "Spider-Man",
        title_ru: "Человек-паук",
        hint_en: "Swinging between skyscrapers, witty quips, camera job, sixth sense.",
        hint_ru: "Полёты между небоскрёбами, шутки в бою, фотоаппарат и чутьё.",
    },
    SpyEntry {
        id: "char_alice",
        category: SpyCategory::Characters,
        title_en: "Alice in Wonderland",
        title_ru: "Алиса в Стране чудес",
        hint_en: "Curiosity, size-changing snacks, mad tea parties, and playing cards.",
        hint_ru: "Любопытство, смена роста, безумное чаепитие и живые карты.",
    },
    SpyEntry {
        id: "char_zeus",
        category: SpyCategory::Characters,
        title_en: "Zeus",
        title_ru: "Зевс",
        hint_en: "Mountaintop throne, storm clouds, lightning bolts, and Greek myths.",
        hint_ru: "Трон на вершине горы, грозовые тучи, молнии и греческие мифы.",
    },
    SpyEntry {
        id: "char_indiana_jones",
        category: SpyCategory::Characters,
        title_en: "Indiana Jones",
        title_ru: "Индиана Джонс",
        hint_en: "Fedora hat, whip, ancient traps, university lectures, hates snakes.",
        hint_ru: "Шляпа, кнут, древние ловушки, лекции в университете и страх змей.",
    },
    SpyEntry {
        id: "char_elsa",
        category: SpyCategory::Characters,
        title_en: "Elsa",
        title_ru: "Эльза",
        hint_en: "Ice palace, winter storms, royal gloves, and iconic power ballad.",
        hint_ru: "Ледяной дворец, снежная буря, перчатки и знаменитая песня.",
    },
    SpyEntry {
        id: "char_yoda",
        category: SpyCategory::Characters,
        title_en: "Master Yoda",
        title_ru: "Мастер Йода",
        hint_en: "Small stature, green ears, wise riddles, backwards sentence order.",
        hint_ru: "Невысокий рост, зелёные уши, мудрые загадки и особый порядок слов.",
    },
    SpyEntry {
        id: "char_lara_croft",
        category: SpyCategory::Characters,
        title_en: "Lara Croft",
        title_ru: "Лара Крофт",
        hint_en: "Acrobatic explorer, forgotten tombs, climbing gear, and ancient relics.",
        hint_ru: "Ловкая исследовательница, забытые гробницы и древние артефакты.",
    },
    SpyEntry {
        id: "char_pinocchio",
        category: SpyCategory::Characters,
        title_en: "Pinocchio",
        title_ru: "Пиноккио",
        hint_en: "Carved from wood, terrible at lying, dreams of being real.",
        hint_ru: "Вырезан из дерева, не умеет скрывать ложь и мечтает стать настоящим.",
    },
    SpyEntry {
        id: "char_don_quixote",
        category: SpyCategory::Characters,
        title_en: "Don Quixote",
        title_ru: "Дон Кихот",
        hint_en: "Rusty armor, noble ideals, loyal squire, and battling windmills.",
        hint_ru: "Ржавые доспехи, благородные идеалы, оруженосец и бой с мельницами.",
    },
    SpyEntry {
        id: "char_medusa",
        category: SpyCategory::Characters,
        title_en: "Medusa",
        title_ru: "Медуза Горгона",
        hint_en: "Avoid direct eye contact, hissing hair, and a garden of stone statues.",
        hint_ru: "Лучше не смотреть в глаза, шипящие волосы и сад каменных статуй.",
    },
    SpyEntry {
        id: "char_mario",
        category: SpyCategory::Characters,
        title_en: "Mario",
        title_ru: "Марио",
        hint_en: "Red cap, mustache, green pipes, jumping on bricks, and gold coins.",
        hint_ru: "Красная кепка, усы, зелёные трубы, прыжки по кирпичам и монетки.",
    },
    SpyEntry {
        id: "char_frankenstein",
        category: SpyCategory::Characters,
        title_en: "Frankenstein's Monster",
        title_ru: "Монстр Франкенштейна",
        hint_en: "Stormy lab creation, stitches, misunderstood giant, afraid of fire.",
        hint_ru: "Создан в грозовой лаборатории, швы, непонятый великан, боится огня.",
    },
    // ==================== 4. PROFESSIONS (25) ====================
    SpyEntry {
        id: "prof_stunt_double",
        category: SpyCategory::Professions,
        title_en: "Stunt Double",
        title_ru: "Каскадёр",
        hint_en: "Padding under costumes, high falls, car flips, and rarely gets credit.",
        hint_ru: "Защита под костюмом, прыжки с высоты, трюки на авто и работа в тени.",
    },
    SpyEntry {
        id: "prof_astronaut",
        category: SpyCategory::Professions,
        title_en: "Astronaut",
        title_ru: "Космонавт",
        hint_en: "Years of centrifuge training, bulky suit, freeze-dried meals.",
        hint_ru: "Годы тренировок на центрифуге, скафандр и еда в тюбиках.",
    },
    SpyEntry {
        id: "prof_sommelier",
        category: SpyCategory::Professions,
        title_en: "Sommelier",
        title_ru: "Сомелье",
        hint_en: "Cellar temperature, swirling glasses, aroma notes, and food pairings.",
        hint_ru: "Температура погреба, бокалы, нотки аромата и подбор к блюдам.",
    },
    SpyEntry {
        id: "prof_detective",
        category: SpyCategory::Professions,
        title_en: "Private Detective",
        title_ru: "Частный детектив",
        hint_en: "Long stakeouts, notebooks, cameras, and connecting scattered clues.",
        hint_ru: "Долгие наблюдения, блокнот, фотоаппарат и поиск скрытых связей.",
    },
    SpyEntry {
        id: "prof_surgeon",
        category: SpyCategory::Professions,
        title_en: "Surgeon",
        title_ru: "Хирург",
        hint_en: "Steady hands, sterile gloves, bright overhead lamps, high stakes.",
        hint_ru: "Твёрдые руки, стерильность, яркие лампы и огромная ответственность.",
    },
    SpyEntry {
        id: "prof_archaeologist",
        category: SpyCategory::Professions,
        title_en: "Archaeologist",
        title_ru: "Археолог",
        hint_en: "Tiny brushes, dusty trenches, pottery shards, and patience.",
        hint_ru: "Маленькие кисточки, пыльные раскопы, древние черепки и терпение.",
    },
    SpyEntry {
        id: "prof_illusionist",
        category: SpyCategory::Professions,
        title_en: "Illusionist",
        title_ru: "Иллюзионист",
        hint_en: "Misdirection, sleight of hand, hidden pockets, and never revealing secrets.",
        hint_ru: "Отвлечение внимания, ловкость рук, тайные карманы и секреты фокусов.",
    },
    SpyEntry {
        id: "prof_air_traffic",
        category: SpyCategory::Professions,
        title_en: "Air Traffic Controller",
        title_ru: "Диспетчер полётов",
        hint_en: "Glass tower, glowing radar screens, calm voice, and runway slots.",
        hint_ru: "Стеклянная вышка, экраны радаров, спокойный голос и расписание полос.",
    },
    SpyEntry {
        id: "prof_perfumer",
        category: SpyCategory::Professions,
        title_en: "Perfumer",
        title_ru: "Парфюмер",
        hint_en: "Hundreds of tiny bottles, paper strips, coffee beans, and sensitive nose.",
        hint_ru: "Сотни флаконов, бумажные полоски, кофейные зёрна и тонкое обоняние.",
    },
    SpyEntry {
        id: "prof_art_restorer",
        category: SpyCategory::Professions,
        title_en: "Art Restorer",
        title_ru: "Реставратор картин",
        hint_en: "Magnifying lamps, centuries-old varnish, steady brushstrokes.",
        hint_ru: "Увеличительные лампы, старинный лак и ювелирные мазки кистью.",
    },
    SpyEntry {
        id: "prof_firefighter",
        category: SpyCategory::Professions,
        title_en: "Firefighter",
        title_ru: "Пожарный",
        hint_en: "Heavy gear, sirens, ladders, rapid response, and teamwork.",
        hint_ru: "Тяжёлая экипировка, сирены, лестницы, быстрый выезд и слаженность.",
    },
    SpyEntry {
        id: "prof_chef",
        category: SpyCategory::Professions,
        title_en: "Executive Chef",
        title_ru: "Шеф-повар",
        hint_en: "Sharp knives, tasting spoons, dinner rush, and plating precision.",
        hint_ru: "Острые ножи, дегустация, вечерний аншлаг и идеальная подача.",
    },
    SpyEntry {
        id: "prof_race_driver",
        category: SpyCategory::Professions,
        title_en: "Race Car Driver",
        title_ru: "Автогонщик",
        hint_en: "Split-second reflexes, pit stops, helmet radio, and G-forces.",
        hint_ru: "Молниеносная реакция, пит-стопы, радио в шлеме и перегрузки.",
    },
    SpyEntry {
        id: "prof_paleontologist",
        category: SpyCategory::Professions,
        title_en: "Paleontologist",
        title_ru: "Палеонтолог",
        hint_en: "Fossilized bones, rock layers, museum skeletons, and prehistoric eras.",
        hint_ru: "Окаменелые кости, пласты породы, скелеты в музее и древние эпохи.",
    },
    SpyEntry {
        id: "prof_film_director",
        category: SpyCategory::Professions,
        title_en: "Film Director",
        title_ru: "Кинорежиссёр",
        hint_en: "Storyboards, 'Action!', extra takes, and coordinating a huge crew.",
        hint_ru: "Раскадровка, «Мотор!», десятки дублей и управление всей площадкой.",
    },
    SpyEntry {
        id: "prof_lighthouse_keeper",
        category: SpyCategory::Professions,
        title_en: "Lighthouse Keeper",
        title_ru: "Смотритель маяка",
        hint_en: "Spiral stairs, crashing waves, rotating beam, and solitary nights.",
        hint_ru: "Винтовая лестница, шум волн, вращающийся луч и тихие ночи.",
    },
    SpyEntry {
        id: "prof_watchmaker",
        category: SpyCategory::Professions,
        title_en: "Watchmaker",
        title_ru: "Часовщик",
        hint_en: "Eye loupe, tweezers, microscopic springs, and absolute stillness.",
        hint_ru: "Лупа на глазу, пинцет, крошечные пружинки и идеальная тишина.",
    },
    SpyEntry {
        id: "prof_forensic",
        category: SpyCategory::Professions,
        title_en: "Forensic Scientist",
        title_ru: "Криминалист",
        hint_en: "Fingerprints, microscopes, evidence bags, and lab reports.",
        hint_ru: "Отпечатки пальцев, микроскоп, пакеты для улик и экспертиза.",
    },
    SpyEntry {
        id: "prof_mountain_guide",
        category: SpyCategory::Professions,
        title_en: "Mountain Guide",
        title_ru: "Горный гид",
        hint_en: "Ropes, weather checks, thin air, and leading climbers safely back.",
        hint_ru: "Верёвки, прогноз погоды, разреженный воздух и безопасный маршрут.",
    },
    SpyEntry {
        id: "prof_opera_singer",
        category: SpyCategory::Professions,
        title_en: "Opera Singer",
        title_ru: "Оперный певец",
        hint_en: "Vocal warmups, grand acoustics, no microphone, dramatic costumes.",
        hint_ru: "Распевки, акустика зала без микрофона и пышные костюмы.",
    },
    SpyEntry {
        id: "prof_architect",
        category: SpyCategory::Professions,
        title_en: "Architect",
        title_ru: "Архитектор",
        hint_en: "Blueprints, scale models, load limits, and shaping city skylines.",
        hint_ru: "Чертежи, макеты, расчёты нагрузок и облик будущих зданий.",
    },
    SpyEntry {
        id: "prof_zookeeper",
        category: SpyCategory::Professions,
        title_en: "Zookeeper",
        title_ru: "Смотритель зоопарка",
        hint_en: "Early feeding rounds, enrichment toys, muddy boots, and wild habits.",
        hint_ru: "Раннее кормление, уход за вольерами и знание повадок зверей.",
    },
    SpyEntry {
        id: "prof_sub_captain",
        category: SpyCategory::Professions,
        title_en: "Ship Captain",
        title_ru: "Капитан корабля",
        hint_en: "Bridge commands, maritime charts, weather radar, and crew discipline.",
        hint_ru: "Команды на мостике, морские карты, радар и ответственность за экипаж.",
    },
    SpyEntry {
        id: "prof_volcanologist",
        category: SpyCategory::Professions,
        title_en: "Volcanologist",
        title_ru: "Вулканолог",
        hint_en: "Sulfur fumes, lava samples, seismic graphs, and heatproof gear.",
        hint_ru: "Запах серы, пробы лавы, графики толчков и термокостюм.",
    },
    SpyEntry {
        id: "prof_translator",
        category: SpyCategory::Professions,
        title_en: "Simultaneous Interpreter",
        title_ru: "Синхронный переводчик",
        hint_en: "Soundproof booth, headphones, fast thinking, and two languages at once.",
        hint_ru: "Звукоизолированная кабина, наушники и мгновенный перевод речи.",
    },
    // ==================== 5. WORLDS (25) ====================
    SpyEntry {
        id: "world_matrix",
        category: SpyCategory::Worlds,
        title_en: "The Matrix",
        title_ru: "Матрица",
        hint_en: "Falling green code, black trench coats, pills, and questioning reality.",
        hint_ru: "Зелёный код, чёрные плащи, выбор таблетки и сомнение в реальности.",
    },
    SpyEntry {
        id: "world_hogwarts",
        category: SpyCategory::Worlds,
        title_en: "Hogwarts",
        title_ru: "Хогвартс",
        hint_en: "Moving staircases, talking portraits, house points, and owls.",
        hint_ru: "Движущиеся лестницы, живые портреты, факультеты и почтовые совы.",
    },
    SpyEntry {
        id: "world_middle_earth",
        category: SpyCategory::Worlds,
        title_en: "Middle-earth",
        title_ru: "Средиземье",
        hint_en: "Second breakfast, ancient forests, mountain mines, and epic journeys.",
        hint_ru: "Второй завтрак, древние леса, подгорные залы и долгие походы.",
    },
    SpyEntry {
        id: "world_dune",
        category: SpyCategory::Worlds,
        title_en: "Dune (Arrakis)",
        title_ru: "Дюна (Арракис)",
        hint_en: "Endless sand, precious water suits, giant worms, and glowing blue eyes.",
        hint_ru: "Бескрайние пески, бережное отношение к воде, гигантские черви и специя.",
    },
    SpyEntry {
        id: "world_cyberpunk",
        category: SpyCategory::Worlds,
        title_en: "Cyberpunk Megacity",
        title_ru: "Киберпанк-мегаполис",
        hint_en: "Neon rain, cybernetic implants, megacorporations, and rooftop hackers.",
        hint_ru: "Неоновый дождь, киберимпланты, мегакорпорации и хакеры.",
    },
    SpyEntry {
        id: "world_atlantis",
        category: SpyCategory::Worlds,
        title_en: "Atlantis",
        title_ru: "Атлантида",
        hint_en: "Sunken marble columns, glowing crystals, and myths beneath the waves.",
        hint_ru: "Затонувшие мраморные колонны, кристаллы и легенды на дне океана.",
    },
    SpyEntry {
        id: "world_jurassic_park",
        category: SpyCategory::Worlds,
        title_en: "Jurassic Park",
        title_ru: "Парк Юрского периода",
        hint_en: "Tropical island, electric fences, amber DNA, and giant footprints.",
        hint_ru: "Тропический остров, электроизгороди, янтарь и гигантские следы.",
    },
    SpyEntry {
        id: "world_pandora",
        category: SpyCategory::Worlds,
        title_en: "Pandora",
        title_ru: "Пандора",
        hint_en: "Floating mountains, bioluminescent jungle, and soaring winged creatures.",
        hint_ru: "Парящие горы, светящиеся джунгли и полёты среди облаков.",
    },
    SpyEntry {
        id: "world_wakanda",
        category: SpyCategory::Worlds,
        title_en: "Wakanda",
        title_ru: "Ваканда",
        hint_en: "Hidden futuristic nation, rare metal, holographic shields, and traditions.",
        hint_ru: "Скрытая страна будущего, редкий металл, голограммы и традиции.",
    },
    SpyEntry {
        id: "world_gotham",
        category: SpyCategory::Worlds,
        title_en: "Gotham City",
        title_ru: "Готэм-Сити",
        hint_en: "Perpetual drizzle, gothic gargoyles, spotlight in the clouds, eccentric villains.",
        hint_ru: "Вечный дождь, готические горгульи, прожектор в небе и яркие злодеи.",
    },
    SpyEntry {
        id: "world_westeros",
        category: SpyCategory::Worlds,
        title_en: "Westeros",
        title_ru: "Вестерос",
        hint_en: "Noble houses, giant ice wall, long winters, and scheming for a throne.",
        hint_ru: "Великие дома, ледяная стена, долгие зимы и интриги вокруг трона.",
    },
    SpyEntry {
        id: "world_narnia",
        category: SpyCategory::Worlds,
        title_en: "Narnia",
        title_ru: "Нарния",
        hint_en: "Wardrobe entrance, snowy lamppost, talking animals, and royal lion.",
        hint_ru: "Вход через шкаф, фонарь в зимнем лесу, говорящие звери и лев.",
    },
    SpyEntry {
        id: "world_wonderland",
        category: SpyCategory::Worlds,
        title_en: "Wonderland",
        title_ru: "Страна чудес",
        hint_en: "Upside-down logic, grinning cats, croquet, and rushing rabbits.",
        hint_ru: "Перевёрнутая логика, улыбающиеся коты, крокет и спешащие кролики.",
    },
    SpyEntry {
        id: "world_star_wars",
        category: SpyCategory::Worlds,
        title_en: "Star Wars Galaxy",
        title_ru: "Галактика Звёздных войн",
        hint_en: "Hyperdrives, cantina music, droids, desert planets, and glowing blades.",
        hint_ru: "Гиперпрыжки, дроиды, кантины, пустынные планеты и световые мечи.",
    },
    SpyEntry {
        id: "world_asgard",
        category: SpyCategory::Worlds,
        title_en: "Asgard",
        title_ru: "Асгард",
        hint_en: "Rainbow bridge, golden halls, Norse legends, and cosmic thunder.",
        hint_ru: "Радужный мост, золотые чертоги, скандинавские мифы и гром.",
    },
    SpyEntry {
        id: "world_upside_down",
        category: SpyCategory::Worlds,
        title_en: "The Upside Down",
        title_ru: "Изнанка",
        hint_en: "Ash floating in the air, flickering lights, vines, and 1980s bikes.",
        hint_ru: "Пепел в воздухе, мигающие гирлянды, лианы и атмосфера 80-х.",
    },
    SpyEntry {
        id: "world_bikini_bottom",
        category: SpyCategory::Worlds,
        title_en: "Bikini Bottom",
        title_ru: "Бикини Боттом",
        hint_en: "Pineapple house, underwater burgers, jellyfish fields, and bubbly humor.",
        hint_ru: "Дом-ананас, подводные бургеры, поля медуз и весёлый абсурд.",
    },
    SpyEntry {
        id: "world_rapture",
        category: SpyCategory::Worlds,
        title_en: "Rapture",
        title_ru: "Восторг (подводный город)",
        hint_en: "Art Deco glass tunnels, leaking ocean pressure, retro 1950s posters.",
        hint_ru: "Стеклянные тоннели ар-деко под океаном и ретро-плакаты 50-х.",
    },
    SpyEntry {
        id: "world_oasis_vr",
        category: SpyCategory::Worlds,
        title_en: "The OASIS (VR World)",
        title_ru: "ОАЗИС (виртуальный мир)",
        hint_en: "Haptic suits, custom avatars, pop-culture easter eggs, and high-stakes quests.",
        hint_ru: "VR-шлемы, любые аватары, отсылки к играм и охота за пасхалками.",
    },
    SpyEntry {
        id: "world_mushroom_kingdom",
        category: SpyCategory::Worlds,
        title_en: "Mushroom Kingdom",
        title_ru: "Грибное королевство",
        hint_en: "Floating question blocks, colorful karts, castles, and power-up stars.",
        hint_ru: "Парящие блоки со знаком вопроса, гонки на картах и звёзды.",
    },
    SpyEntry {
        id: "world_olympus",
        category: SpyCategory::Worlds,
        title_en: "Mount Olympus",
        title_ru: "Гора Олимп",
        hint_en: "Marble temples above the clouds, nectar, winged sandals, and rivalries.",
        hint_ru: "Мраморные храмы над облаками, нектар, крылатые сандалии и мифы.",
    },
    SpyEntry {
        id: "world_neverland",
        category: SpyCategory::Worlds,
        title_en: "Neverland",
        title_ru: "Нетландия",
        hint_en: "Fairy dust, ticking crocodile, mermaid lagoon, and never growing up.",
        hint_ru: "Пыльца фей, тикающий крокодил, лагуна и вечное детство.",
    },
    SpyEntry {
        id: "world_eldorado",
        category: SpyCategory::Worlds,
        title_en: "El Dorado",
        title_ru: "Эльдорадо",
        hint_en: "Hidden jungle valley, gleaming golden temples, and legendary expeditions.",
        hint_ru: "Скрытая долина в джунглях, золотые храмы и легендарные поиски.",
    },
    SpyEntry {
        id: "world_springfield",
        category: SpyCategory::Worlds,
        title_en: "Springfield",
        title_ru: "Спрингфилд",
        hint_en: "Pink donuts, nuclear power plant, yellow residents, and couch gags.",
        hint_ru: "Розовые пончики, АЭС, жёлтые жители и шутки про диван.",
    },
    SpyEntry {
        id: "world_hyrule",
        category: SpyCategory::Worlds,
        title_en: "Hyrule",
        title_ru: "Хайрул",
        hint_en: "Green fields, ancient shrines, clay pots to smash, and golden triangle.",
        hint_ru: "Зелёные долины, древние святилища, глиняные горшки и реликвия.",
    },
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_has_five_categories_with_25_entries_each() {
        assert_eq!(SPY_ENTRIES.len(), 125);
        for cat in SpyCategory::ALL {
            let list = entries_for_category(cat);
            assert_eq!(list.len(), 25);
            for entry in list {
                assert!(!entry.id.is_empty());
                assert!(!entry.title_en.is_empty());
                assert!(!entry.title_ru.is_empty());
                assert!(!entry.hint_en.is_empty());
                assert!(!entry.hint_ru.is_empty());
            }
        }
    }

    #[test]
    fn host_can_configure_in_waiting_and_non_host_cannot() {
        let mut handler = SpyRoomHandler::new("mixed");
        assert!(handler.allow_waiting_actions());
        assert!(!handler.auto_start_when_full());
        assert_eq!(handler.min_players(), 3);
        assert_eq!(handler.max_players(), 12);

        let non_host = handler.apply_action(
            1,
            &json!({ "type": "configure", "category": "worlds", "spy_count": 2 }),
        );
        assert!(non_host.is_err());

        let host_ok = handler.apply_action(
            0,
            &json!({ "type": "configure", "category": "worlds", "spy_count": 2, "round_minutes": 8 }),
        );
        assert!(host_ok.is_ok());
        assert_eq!(handler.mode_id(), "worlds");
    }

    #[test]
    fn fog_of_war_never_leaks_secret_to_spies_or_spectators() {
        let mut handler = SpyRoomHandler::new("locations");
        let names = vec![
            "Alice".to_owned(),
            "Bob".to_owned(),
            "Cara".to_owned(),
            "Dan".to_owned(),
        ];
        handler.on_match_start(names.len(), &names);

        assert_eq!(handler.spies.len(), 1);
        let Some(&spy_seat) = handler.spies.first() else {
            return;
        };
        let civilian_seat = (0_u8..4).find(|s| *s != spy_seat).unwrap_or(0);

        let spy_view = handler.project_state(Some(spy_seat));
        assert_eq!(spy_view.get("is_spy").and_then(Value::as_bool), Some(true));
        assert_eq!(spy_view.get("secret"), Some(&Value::Null));
        assert!(
            spy_view
                .get("candidates")
                .and_then(Value::as_array)
                .is_some_and(|arr| arr.len() == 25)
        );

        let spectator_view = handler.project_state(None);
        assert_eq!(
            spectator_view.get("role").and_then(Value::as_str),
            Some("spectator")
        );
        assert_eq!(spectator_view.get("secret"), Some(&Value::Null));

        let civ_view = handler.project_state(Some(civilian_seat));
        assert_eq!(civ_view.get("is_spy").and_then(Value::as_bool), Some(false));
        assert!(civ_view.get("secret").is_some_and(Value::is_object));
    }

    #[test]
    fn voting_catches_spy_and_reveals_round() {
        let mut handler = SpyRoomHandler::new("items");
        let names = vec!["A".to_owned(), "B".to_owned(), "C".to_owned()];
        handler.on_match_start(names.len(), &names);

        let Some(&spy_seat) = handler.spies.first() else {
            return;
        };
        let others: Vec<u8> = (0_u8..3).filter(|s| *s != spy_seat).collect();
        let Some(&civ_a) = others.first() else {
            return;
        };
        let Some(&civ_b) = others.get(1) else {
            return;
        };

        assert!(
            handler
                .apply_action(civ_a, &json!({ "type": "start_vote" }))
                .is_ok()
        );
        // Self-vote is rejected.
        assert!(
            handler
                .apply_action(civ_a, &json!({ "type": "vote", "target_seat": civ_a }))
                .is_err()
        );
        assert!(
            handler
                .apply_action(civ_a, &json!({ "type": "vote", "target_seat": spy_seat }))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(civ_b, &json!({ "type": "vote", "target_seat": spy_seat }))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(spy_seat, &json!({ "type": "vote", "target_seat": civ_a }))
                .is_ok()
        );

        assert!(handler.is_finished());
        let finished_view = handler.project_state(Some(spy_seat));
        assert_eq!(
            finished_view.get("winner_side").and_then(Value::as_str),
            Some("civilians")
        );
        assert_eq!(
            finished_view.get("end_reason").and_then(Value::as_str),
            Some("spy_caught")
        );
        assert!(finished_view.get("secret").is_some_and(Value::is_object));
    }

    #[test]
    fn spy_can_win_by_guessing_secret_and_rematch_deals_fresh_round() {
        let mut handler = SpyRoomHandler::new("characters");
        let names = vec![
            "P1".to_owned(),
            "P2".to_owned(),
            "P3".to_owned(),
            "P4".to_owned(),
        ];
        handler.on_match_start(names.len(), &names);

        let Some(&spy_seat) = handler.spies.first() else {
            return;
        };
        let Some(secret_id) = handler.secret.map(|e| e.id) else {
            return;
        };
        let civ_seat = (0_u8..4).find(|s| *s != spy_seat).unwrap_or(0);

        // Civilian cannot submit spy_guess.
        assert!(
            handler
                .apply_action(
                    civ_seat,
                    &json!({ "type": "spy_guess", "secret_id": secret_id })
                )
                .is_err()
        );

        // Spy guesses correctly -> Spies win.
        assert!(
            handler
                .apply_action(
                    spy_seat,
                    &json!({ "type": "spy_guess", "secret_id": secret_id })
                )
                .is_ok()
        );
        assert!(handler.is_finished());
        assert_eq!(handler.winner_seat(), Some(spy_seat));

        // Rematch starts round 2 cleanly.
        handler.reset_for_rematch();
        assert!(!handler.is_finished());
        assert_eq!(handler.round_number, 2);
    }
}
