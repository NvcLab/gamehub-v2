//! Authoritative server-side room handler for **Crocodile / Draw & Guess (`crocodile`)**
//! — Party Drawing Game (2–12 players) with Fog of War, normalized `ё`/`е` chat guess
//! detection, and memory-capped compact vector strokes.

use std::collections::HashSet;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::modules::pvp::engine::RoomHandler;

/// Maximum number of vector strokes stored per turn.
pub const MAX_STROKES: usize = 250;
/// Maximum number of points stored in a single stroke.
pub const MAX_POINTS_PER_STROKE: usize = 300;
/// Maximum total points across all strokes in a single turn.
pub const MAX_TOTAL_POINTS: usize = 12_000;
/// Maximum coordinate value in normalized `[0, 1000]` canvas space.
pub const MAX_COORD: u16 = 1000;
/// Default drawing turn duration in seconds (advisory for client countdown).
pub const TURN_DURATION_SECS: u32 = 75;
/// Maximum number of recent non-secret guesses kept for UI feedback.
const MAX_RECENT_GUESSES: usize = 6;
/// Maximum guess text length in characters.
const MAX_GUESS_CHARS: usize = 80;

const EASY_WORDS_RU: &[&str] = &[
    "Кот",
    "Собака",
    "Солнце",
    "Дом",
    "Ракета",
    "Зонтик",
    "Пицца",
    "Дерево",
    "Яблоко",
    "Рыба",
    "Машина",
    "Бабочка",
    "Сердце",
    "Звезда",
    "Цветок",
    "Гриб",
    "Торт",
    "Мороженое",
    "Корабль",
    "Облако",
    "Луна",
    "Очки",
    "Корона",
    "Ключ",
    "Снеговик",
    "Воздушный шарик",
    "Кактус",
    "Черепаха",
    "Часы",
    "Книга",
    "Банан",
    "Радуга",
];

const MEDIUM_WORDS_RU: &[&str] = &[
    "Космонавт",
    "Велосипед",
    "Пират",
    "Динозавр",
    "Робот",
    "Вулкан",
    "Гитара",
    "Маяк",
    "Скейтборд",
    "Вертолёт",
    "Осьминог",
    "Замок",
    "Кенгуру",
    "Пингвин",
    "Компас",
    "Фотоаппарат",
    "Палатка",
    "Поезд",
    "Кофемашина",
    "Скрипка",
    "Русалка",
    "Дракон",
    "Парашют",
    "Телескоп",
    "Светофор",
    "Акваланг",
    "Ноутбук",
    "Мельница",
    "Сфинкс",
    "Подводная лодка",
    "Барабан",
    "Крокодил",
];

const HARD_WORDS_RU: &[&str] = &[
    "Лабиринт",
    "Машина времени",
    "Дирижабль",
    "Чёрная дыра",
    "Иллюзионист",
    "Северное сияние",
    "Голограмма",
    "Колесо обозрения",
    "Бермудский треугольник",
    "Спутник",
    "Американские горки",
    "Дежавю",
    "Мираж",
    "Шахматный конь",
    "Катапульта",
    "Гравитация",
    "Невидимка",
    "Телепортация",
    "Вечный двигатель",
    "Хамелеон",
    "Сюрприз",
    "Архитектор",
    "Эхо",
    "Бессонница",
    "Кораблекрушение",
    "Изобретатель",
    "Карта сокровищ",
    "Ностальгия",
    "Затмение",
    "Метеорит",
    "Симфония",
    "Тайфун",
];

const EASY_WORDS_EN: &[&str] = &[
    "Cat",
    "Dog",
    "Sun",
    "House",
    "Rocket",
    "Umbrella",
    "Pizza",
    "Tree",
    "Apple",
    "Fish",
    "Car",
    "Butterfly",
    "Heart",
    "Star",
    "Flower",
    "Mushroom",
    "Cake",
    "Ice Cream",
    "Ship",
    "Cloud",
    "Moon",
    "Glasses",
    "Crown",
    "Key",
    "Snowman",
    "Balloon",
    "Cactus",
    "Turtle",
    "Clock",
    "Book",
    "Banana",
    "Rainbow",
];

const MEDIUM_WORDS_EN: &[&str] = &[
    "Astronaut",
    "Bicycle",
    "Pirate",
    "Dinosaur",
    "Robot",
    "Volcano",
    "Guitar",
    "Lighthouse",
    "Skateboard",
    "Helicopter",
    "Octopus",
    "Castle",
    "Kangaroo",
    "Penguin",
    "Compass",
    "Camera",
    "Tent",
    "Train",
    "Coffee Machine",
    "Violin",
    "Mermaid",
    "Dragon",
    "Parachute",
    "Telescope",
    "Traffic Light",
    "Scuba Mask",
    "Laptop",
    "Windmill",
    "Sphinx",
    "Submarine",
    "Drum",
    "Crocodile",
];

const HARD_WORDS_EN: &[&str] = &[
    "Labyrinth",
    "Time Machine",
    "Airship",
    "Black Hole",
    "Magician",
    "Northern Lights",
    "Hologram",
    "Ferris Wheel",
    "Bermuda Triangle",
    "Satellite",
    "Roller Coaster",
    "Deja Vu",
    "Mirage",
    "Chess Knight",
    "Catapult",
    "Gravity",
    "Invisible Man",
    "Teleportation",
    "Perpetual Motion",
    "Chameleon",
    "Surprise",
    "Architect",
    "Echo",
    "Insomnia",
    "Shipwreck",
    "Inventor",
    "Treasure Map",
    "Nostalgia",
    "Eclipse",
    "Meteorite",
    "Symphony",
    "Typhoon",
];

/// Word difficulty bucket for Crocodile rooms.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CrocodileDifficulty {
    Mixed,
    Easy,
    Medium,
    Hard,
}

impl CrocodileDifficulty {
    pub fn from_mode_id(mode_id: &str) -> Self {
        match mode_id.trim().to_ascii_lowercase().as_str() {
            "easy" => Self::Easy,
            "medium" => Self::Medium,
            "hard" => Self::Hard,
            _ => Self::Mixed,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Mixed => "mixed",
            Self::Easy => "easy",
            Self::Medium => "medium",
            Self::Hard => "hard",
        }
    }
}

/// Word bank language for Crocodile rooms.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CrocodileLanguage {
    Ru,
    En,
}

impl CrocodileLanguage {
    pub fn from_str_opt(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "ru" => Some(Self::Ru),
            "en" => Some(Self::En),
            _ => None,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Ru => "ru",
            Self::En => "en",
        }
    }
}

/// Turn sub-phase within an active Crocodile match.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CrocodilePhase {
    Waiting,
    Choosing,
    Drawing,
    Finished,
}

/// Compact vector stroke in normalized `[0, 1000]` coordinates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DrawStroke {
    pub color: String,
    pub width: u8,
    pub points: Vec<[u16; 2]>,
}

/// Recent non-secret guess shown in the room activity strip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GuessFeedback {
    pub seat: u8,
    pub text: String,
}

/// Lightweight xorshift64* PRNG seeded from OS entropy (no `unsafe`, no `.unwrap()`).
#[derive(Debug, Clone)]
struct SimpleRng {
    state: u64,
}

impl SimpleRng {
    fn from_entropy() -> Self {
        let mut bytes = [0u8; 8];
        if getrandom::fill(&mut bytes).is_err() {
            let fallback = u64::try_from(Utc::now().timestamp_nanos_opt().unwrap_or(1))
                .unwrap_or(0x9E37_79B9_7F4A_7C15);
            bytes = fallback.to_le_bytes();
        }
        let seed = u64::from_le_bytes(bytes);
        Self {
            state: if seed == 0 {
                0x9E37_79B9_7F4A_7C15
            } else {
                seed
            },
        }
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.state = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn next_usize(&mut self, bound: usize) -> usize {
        if bound <= 1 {
            return 0;
        }
        let Ok(bound_u64) = u64::try_from(bound) else {
            return 0;
        };
        usize::try_from(self.next_u64() % bound_u64).unwrap_or(0)
    }
}

/// Normalizes a word or guess for case-insensitive, whitespace-collapsed, `ё`/`е` matching.
pub fn normalize_guess(input: &str) -> String {
    let mut normalized = String::with_capacity(input.len());
    let mut prev_space = true;
    for ch in input.trim().chars() {
        if ch.is_whitespace() || ch == '-' {
            if !prev_space {
                normalized.push(' ');
                prev_space = true;
            }
            continue;
        }
        if ch.is_alphanumeric() {
            for lower in ch.to_lowercase() {
                let mapped = if lower == 'ё' { 'е' } else { lower };
                normalized.push(mapped);
            }
            prev_space = false;
        }
    }
    if normalized.ends_with(' ') {
        normalized.pop();
    }
    normalized
}

/// Builds a masked hint (`_ _ _ _ _`) preserving word separators without leaking letters.
pub fn mask_secret_word(word: &str) -> String {
    let mut parts = Vec::new();
    for segment in word.split_whitespace() {
        let mut underscores = Vec::new();
        for ch in segment.chars() {
            if ch.is_alphanumeric() {
                underscores.push("_");
            }
        }
        if !underscores.is_empty() {
            parts.push(underscores.join(" "));
        }
    }
    parts.join("   ")
}

fn secret_letter_count(word: &str) -> usize {
    word.chars().filter(|c| c.is_alphanumeric()).count()
}

fn is_valid_hex_color(raw: &str) -> bool {
    let Some(hex) = raw.strip_prefix('#') else {
        return false;
    };
    matches!(hex.len(), 3 | 6) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

/// Authoritative server-side room handler for `crocodile` (Draw & Guess, 2–12 players).
pub struct CrocodileRoomHandler {
    difficulty: CrocodileDifficulty,
    language: CrocodileLanguage,
    total_rounds: u8,
    phase: CrocodilePhase,
    player_count: usize,
    current_round: u8,
    starting_drawer_seat: u8,
    drawer_seat: u8,
    turns_in_round: usize,
    turn_number: u32,
    scores: Vec<u32>,
    word_choices: Vec<String>,
    secret_word: Option<String>,
    last_turn_word: Option<String>,
    turn_started_at_ms: Option<i64>,
    strokes: Vec<DrawStroke>,
    total_points: usize,
    guessed_seats: Vec<u8>,
    recent_guesses: Vec<GuessFeedback>,
    used_words: HashSet<String>,
    rng: SimpleRng,
}

impl CrocodileRoomHandler {
    pub fn new(mode_id: &str) -> Self {
        Self {
            difficulty: CrocodileDifficulty::from_mode_id(mode_id),
            language: CrocodileLanguage::Ru,
            total_rounds: 3,
            phase: CrocodilePhase::Waiting,
            player_count: 2,
            current_round: 1,
            starting_drawer_seat: 0,
            drawer_seat: 0,
            turns_in_round: 0,
            turn_number: 0,
            scores: Vec::new(),
            word_choices: Vec::new(),
            secret_word: None,
            last_turn_word: None,
            turn_started_at_ms: None,
            strokes: Vec::new(),
            total_points: 0,
            guessed_seats: Vec::new(),
            recent_guesses: Vec::new(),
            used_words: HashSet::new(),
            rng: SimpleRng::from_entropy(),
        }
    }

    fn word_pool(&self) -> Vec<&'static str> {
        match (self.language, self.difficulty) {
            (CrocodileLanguage::Ru, CrocodileDifficulty::Easy) => EASY_WORDS_RU.to_vec(),
            (CrocodileLanguage::Ru, CrocodileDifficulty::Medium) => MEDIUM_WORDS_RU.to_vec(),
            (CrocodileLanguage::Ru, CrocodileDifficulty::Hard) => HARD_WORDS_RU.to_vec(),
            (CrocodileLanguage::Ru, CrocodileDifficulty::Mixed) => EASY_WORDS_RU
                .iter()
                .chain(MEDIUM_WORDS_RU.iter())
                .chain(HARD_WORDS_RU.iter())
                .copied()
                .collect(),
            (CrocodileLanguage::En, CrocodileDifficulty::Easy) => EASY_WORDS_EN.to_vec(),
            (CrocodileLanguage::En, CrocodileDifficulty::Medium) => MEDIUM_WORDS_EN.to_vec(),
            (CrocodileLanguage::En, CrocodileDifficulty::Hard) => HARD_WORDS_EN.to_vec(),
            (CrocodileLanguage::En, CrocodileDifficulty::Mixed) => EASY_WORDS_EN
                .iter()
                .chain(MEDIUM_WORDS_EN.iter())
                .chain(HARD_WORDS_EN.iter())
                .copied()
                .collect(),
        }
    }

    fn draw_word_choices(&mut self) -> Vec<String> {
        let pool = self.word_pool();
        let mut available: Vec<&'static str> = pool
            .iter()
            .copied()
            .filter(|w| !self.used_words.contains(*w))
            .collect();

        if available.len() < 3 {
            self.used_words.clear();
            available = pool;
        }

        let mut picks = Vec::with_capacity(3);
        for _ in 0..3 {
            if available.is_empty() {
                break;
            }
            let idx = self.rng.next_usize(available.len());
            let word = available.swap_remove(idx);
            self.used_words.insert(word.to_owned());
            picks.push(word.to_owned());
        }
        picks
    }

    fn start_fresh_match(&mut self, player_count: usize) {
        let clamped_players = player_count.clamp(2, 12);
        self.player_count = clamped_players;
        self.scores = vec![0; clamped_players];
        self.current_round = 1;
        let start_seat = usize::from(self.starting_drawer_seat) % clamped_players;
        self.drawer_seat = u8::try_from(start_seat).unwrap_or(0);
        self.turns_in_round = 1;
        self.turn_number = 1;
        self.last_turn_word = None;
        self.used_words.clear();
        self.begin_choosing_turn();
    }

    fn begin_choosing_turn(&mut self) {
        self.phase = CrocodilePhase::Choosing;
        self.secret_word = None;
        self.turn_started_at_ms = None;
        self.strokes.clear();
        self.total_points = 0;
        self.guessed_seats.clear();
        self.recent_guesses.clear();
        self.word_choices = self.draw_word_choices();
    }

    fn advance_turn(&mut self) {
        if let Some(word) = self.secret_word.take() {
            self.last_turn_word = Some(word);
        }
        self.strokes.clear();
        self.total_points = 0;
        self.guessed_seats.clear();
        self.recent_guesses.clear();
        self.turn_started_at_ms = None;

        if self.turns_in_round < self.player_count {
            let next_seat_usize = (usize::from(self.drawer_seat) + 1) % self.player_count;
            self.drawer_seat = u8::try_from(next_seat_usize).unwrap_or(0);
            self.turns_in_round = self.turns_in_round.saturating_add(1);
            self.turn_number = self.turn_number.saturating_add(1);
            self.begin_choosing_turn();
        } else if self.current_round < self.total_rounds {
            self.current_round = self.current_round.saturating_add(1);
            let start_seat = usize::from(self.starting_drawer_seat) % self.player_count;
            self.drawer_seat = u8::try_from(start_seat).unwrap_or(0);
            self.turns_in_round = 1;
            self.turn_number = self.turn_number.saturating_add(1);
            self.begin_choosing_turn();
        } else {
            self.phase = CrocodilePhase::Finished;
            self.word_choices.clear();
        }
    }

    fn handle_configure(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != CrocodilePhase::Waiting {
            return Err("Room settings can only be changed before the game starts".to_owned());
        }
        if seat != 0 {
            return Err("Only the host can configure the room".to_owned());
        }
        if let Some(diff) = action.get("difficulty").and_then(Value::as_str) {
            self.difficulty = match diff.trim().to_ascii_lowercase().as_str() {
                "mixed" => CrocodileDifficulty::Mixed,
                "easy" => CrocodileDifficulty::Easy,
                "medium" => CrocodileDifficulty::Medium,
                "hard" => CrocodileDifficulty::Hard,
                _ => return Err("Invalid difficulty".to_owned()),
            };
        }
        if let Some(rounds) = action.get("rounds").and_then(Value::as_u64) {
            if !(2..=5).contains(&rounds) {
                return Err("Rounds must be between 2 and 5".to_owned());
            }
            self.total_rounds = u8::try_from(rounds).unwrap_or(3);
        }
        if let Some(lang) = action.get("language").and_then(Value::as_str) {
            let Some(parsed) = CrocodileLanguage::from_str_opt(lang) else {
                return Err("Language must be `ru` or `en`".to_owned());
            };
            self.language = parsed;
        }
        Ok(())
    }

    fn handle_pick_word(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != CrocodilePhase::Choosing {
            return Err("Not currently choosing a word".to_owned());
        }
        if seat != self.drawer_seat {
            return Err("Only the current drawer can pick a word".to_owned());
        }
        let Some(index) = action
            .get("index")
            .and_then(Value::as_u64)
            .and_then(|v| usize::try_from(v).ok())
        else {
            return Err("`index` must be 0, 1, or 2".to_owned());
        };
        let Some(chosen) = self.word_choices.get(index).cloned() else {
            return Err("Word choice index out of range".to_owned());
        };

        self.secret_word = Some(chosen);
        self.word_choices.clear();
        self.strokes.clear();
        self.total_points = 0;
        self.guessed_seats.clear();
        self.recent_guesses.clear();
        self.turn_started_at_ms = Some(Utc::now().timestamp_millis());
        self.phase = CrocodilePhase::Drawing;
        Ok(())
    }

    fn handle_stroke(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != CrocodilePhase::Drawing {
            return Err("Canvas is not active".to_owned());
        }
        if seat != self.drawer_seat {
            return Err("Only the current drawer can draw".to_owned());
        }
        if self.strokes.len() >= MAX_STROKES {
            return Err("Maximum strokes reached for this turn".to_owned());
        }

        let Some(color_raw) = action.get("color").and_then(Value::as_str) else {
            return Err("Stroke must include hex `color`".to_owned());
        };
        let color = color_raw.trim();
        if !is_valid_hex_color(color) {
            return Err("Invalid stroke color".to_owned());
        }

        let Some(width_u64) = action.get("width").and_then(Value::as_u64) else {
            return Err("Stroke must include `width`".to_owned());
        };
        let width = u8::try_from(width_u64.clamp(2, 24)).unwrap_or(6);

        let Some(raw_points) = action.get("points").and_then(Value::as_array) else {
            return Err("Stroke must include `points` array".to_owned());
        };
        if raw_points.is_empty() {
            return Err("Stroke cannot be empty".to_owned());
        }

        let remaining_budget = MAX_TOTAL_POINTS.saturating_sub(self.total_points);
        if remaining_budget == 0 {
            return Err("Canvas point budget reached for this turn".to_owned());
        }
        let max_take = MAX_POINTS_PER_STROKE.min(remaining_budget);

        let mut points = Vec::with_capacity(raw_points.len().min(max_take));
        for pt in raw_points.iter().take(max_take) {
            let Some(pair) = pt.as_array() else {
                return Err("Each point must be a [x, y] pair".to_owned());
            };
            if pair.len() != 2 {
                return Err("Each point must have exactly 2 coordinates".to_owned());
            }
            let x_val = pair
                .first()
                .and_then(Value::as_f64)
                .ok_or_else(|| "Point x must be numeric".to_owned())?;
            let y_val = pair
                .get(1)
                .and_then(Value::as_f64)
                .ok_or_else(|| "Point y must be numeric".to_owned())?;
            if !x_val.is_finite() || !y_val.is_finite() {
                return Err("Point coordinates must be finite".to_owned());
            }
            let x = clamp_coord(x_val);
            let y = clamp_coord(y_val);
            points.push([x, y]);
        }

        self.total_points = self.total_points.saturating_add(points.len());
        self.strokes.push(DrawStroke {
            color: color.to_owned(),
            width,
            points,
        });
        Ok(())
    }

    fn handle_undo(&mut self, seat: u8) -> Result<(), String> {
        if self.phase != CrocodilePhase::Drawing {
            return Err("Canvas is not active".to_owned());
        }
        if seat != self.drawer_seat {
            return Err("Only the current drawer can undo".to_owned());
        }
        if let Some(removed) = self.strokes.pop() {
            self.total_points = self.total_points.saturating_sub(removed.points.len());
        }
        Ok(())
    }

    fn handle_clear(&mut self, seat: u8) -> Result<(), String> {
        if self.phase != CrocodilePhase::Drawing {
            return Err("Canvas is not active".to_owned());
        }
        if seat != self.drawer_seat {
            return Err("Only the current drawer can clear the canvas".to_owned());
        }
        self.strokes.clear();
        self.total_points = 0;
        Ok(())
    }

    fn handle_next_turn(&mut self, seat: u8) -> Result<(), String> {
        if self.phase != CrocodilePhase::Drawing && self.phase != CrocodilePhase::Choosing {
            return Err("No active turn to advance".to_owned());
        }
        if seat != self.drawer_seat && seat != 0 {
            return Err("Only the drawer or host can advance the turn".to_owned());
        }
        self.advance_turn();
        Ok(())
    }

    /// Evaluates a guess from `seat`. Returns `true` if the secret word was matched
    /// (or if the drawer accidentally typed the secret word in chat).
    fn try_match_guess(&mut self, seat: u8, text: &str) -> bool {
        if self.phase != CrocodilePhase::Drawing {
            return false;
        }
        let Some(secret) = self.secret_word.as_deref() else {
            return false;
        };
        let norm_guess = normalize_guess(text);
        if norm_guess.is_empty() {
            return false;
        }
        let norm_secret = normalize_guess(secret);
        if norm_guess != norm_secret {
            return false;
        }

        // Prevent drawer from leaking the secret word in chat, without awarding points.
        if seat == self.drawer_seat {
            return true;
        }
        // Already guessed: suppress leak without double-scoring.
        if self.guessed_seats.contains(&seat) {
            return true;
        }

        let guesser_points: u32 = match self.guessed_seats.len() {
            0 => 100,
            1 => 75,
            _ => 50,
        };
        if let Some(score) = self.scores.get_mut(usize::from(seat)) {
            *score = score.saturating_add(guesser_points);
        }
        if let Some(drawer_score) = self.scores.get_mut(usize::from(self.drawer_seat)) {
            *drawer_score = drawer_score.saturating_add(35);
        }
        self.guessed_seats.push(seat);

        let total_guessers = self.player_count.saturating_sub(1);
        if self.guessed_seats.len() >= total_guessers {
            self.advance_turn();
        }
        true
    }

    fn handle_guess_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != CrocodilePhase::Drawing {
            return Err("Not currently guessing".to_owned());
        }
        if seat == self.drawer_seat {
            return Err("Drawer cannot submit guesses".to_owned());
        }
        if self.guessed_seats.contains(&seat) {
            return Err("You have already guessed this word".to_owned());
        }
        let Some(raw_text) = action.get("text").and_then(Value::as_str) else {
            return Err("Guess must include `text`".to_owned());
        };
        let cleaned: String = raw_text.trim().chars().take(MAX_GUESS_CHARS).collect();
        if cleaned.is_empty() {
            return Err("Guess cannot be empty".to_owned());
        }

        if !self.try_match_guess(seat, &cleaned) {
            if self.recent_guesses.len() >= MAX_RECENT_GUESSES {
                self.recent_guesses.remove(0);
            }
            self.recent_guesses.push(GuessFeedback {
                seat,
                text: cleaned,
            });
        }
        Ok(())
    }
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn clamp_coord(value: f64) -> u16 {
    value.round().clamp(0.0, f64::from(MAX_COORD)) as u16
}

impl RoomHandler for CrocodileRoomHandler {
    fn game_slug(&self) -> &'static str {
        "crocodile"
    }

    fn mode_id(&self) -> String {
        self.difficulty.as_str().to_owned()
    }

    fn min_players(&self) -> usize {
        2
    }

    fn max_players(&self) -> usize {
        12
    }

    fn auto_start_when_full(&self) -> bool {
        false
    }

    fn allow_waiting_actions(&self) -> bool {
        true
    }

    fn on_match_start(&mut self, player_count: usize, _player_names: &[String]) {
        self.start_fresh_match(player_count);
    }

    fn on_chat_message(&mut self, seat: u8, text: &str) -> bool {
        self.try_match_guess(seat, text)
    }

    fn apply_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        let Some(action_type) = action.get("type").and_then(Value::as_str) else {
            return Err("Action must include `type`".to_owned());
        };
        match action_type {
            "configure" => self.handle_configure(seat, action),
            "pick_word" => self.handle_pick_word(seat, action),
            "stroke" => self.handle_stroke(seat, action),
            "undo" => self.handle_undo(seat),
            "clear" => self.handle_clear(seat),
            "guess" => self.handle_guess_action(seat, action),
            "next_turn" => self.handle_next_turn(seat),
            _ => Err(format!("Unsupported crocodile action `{action_type}`")),
        }
    }

    fn project_state(&self, viewer_seat: Option<u8>) -> Value {
        let is_drawer = viewer_seat == Some(self.drawer_seat);
        let has_guessed = viewer_seat.is_some_and(|s| self.guessed_seats.contains(&s));
        let can_see_secret = is_drawer || has_guessed || self.phase == CrocodilePhase::Finished;

        let secret_word = if can_see_secret {
            self.secret_word.clone()
        } else {
            None
        };
        let word_choices = if self.phase == CrocodilePhase::Choosing && is_drawer {
            Some(self.word_choices.clone())
        } else {
            None
        };
        let word_hint = self.secret_word.as_deref().map(mask_secret_word);
        let word_length = self.secret_word.as_deref().map(secret_letter_count);
        let total_turns = u32::from(self.total_rounds)
            .saturating_mul(u32::try_from(self.player_count).unwrap_or(2));

        json!({
            "phase": self.phase,
            "difficulty": self.difficulty.as_str(),
            "language": self.language.as_str(),
            "rounds": self.total_rounds,
            "current_round": self.current_round,
            "drawer_seat": self.drawer_seat,
            "turn_number": self.turn_number,
            "total_turns": total_turns,
            "turn_duration_secs": TURN_DURATION_SECS,
            "turn_started_at_ms": self.turn_started_at_ms,
            "scores": self.scores,
            "guessed_seats": self.guessed_seats,
            "word_hint": word_hint,
            "word_length": word_length,
            "secret_word": secret_word,
            "word_choices": word_choices,
            "last_turn_word": self.last_turn_word,
            "strokes": self.strokes,
            "recent_guesses": self.recent_guesses,
            "winner_seat": self.winner_seat(),
        })
    }

    fn is_finished(&self) -> bool {
        self.phase == CrocodilePhase::Finished
    }

    fn winner_seat(&self) -> Option<u8> {
        if self.phase != CrocodilePhase::Finished || self.scores.is_empty() {
            return None;
        }
        let max_score = self.scores.iter().copied().max()?;
        let leaders: Vec<usize> = self
            .scores
            .iter()
            .enumerate()
            .filter_map(|(idx, &score)| (score == max_score).then_some(idx))
            .collect();
        if leaders.len() == 1 {
            leaders.first().and_then(|&idx| u8::try_from(idx).ok())
        } else {
            None
        }
    }

    fn set_starting_seat(&mut self, seat: u8) {
        self.starting_drawer_seat = seat;
    }

    fn reset_for_rematch(&mut self) {
        let count = self.player_count.max(1);
        let next_start = (usize::from(self.starting_drawer_seat) + 1) % count;
        self.starting_drawer_seat = u8::try_from(next_start).unwrap_or(0);
        self.start_fresh_match(self.player_count);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn word_bank_has_rich_bilingual_coverage() {
        assert!(EASY_WORDS_RU.len() >= 30);
        assert!(MEDIUM_WORDS_RU.len() >= 30);
        assert!(HARD_WORDS_RU.len() >= 30);
        assert!(EASY_WORDS_EN.len() >= 30);
        assert!(MEDIUM_WORDS_EN.len() >= 30);
        assert!(HARD_WORDS_EN.len() >= 30);
    }

    #[test]
    fn normalize_guess_handles_yo_ye_case_and_spaces() {
        assert_eq!(normalize_guess("  Вертолёт  "), normalize_guess("вертолет"));
        assert_eq!(
            normalize_guess("ЧЁРНАЯ   ДЫРА!"),
            normalize_guess("черная дыра")
        );
        assert_eq!(
            normalize_guess("Time-Machine"),
            normalize_guess("time machine")
        );
    }

    #[test]
    fn fog_of_war_hides_secret_and_choices_from_guessers() {
        let mut handler = CrocodileRoomHandler::new("mixed");
        handler.on_match_start(3, &["Alice".into(), "Bob".into(), "Cara".into()]);

        let drawer_choosing = handler.project_state(Some(0));
        let guesser_choosing = handler.project_state(Some(1));
        let spectator_choosing = handler.project_state(None);

        assert!(drawer_choosing["word_choices"].is_array());
        assert!(guesser_choosing["word_choices"].is_null());
        assert!(spectator_choosing["word_choices"].is_null());

        let pick_res = handler.apply_action(0, &json!({"type": "pick_word", "index": 0}));
        assert!(pick_res.is_ok());

        let drawer_drawing = handler.project_state(Some(0));
        let guesser_drawing = handler.project_state(Some(1));

        assert!(drawer_drawing["secret_word"].is_string());
        assert!(guesser_drawing["secret_word"].is_null());
        assert!(guesser_drawing["word_hint"].is_string());
    }

    #[test]
    fn chat_guess_matches_yo_ye_awards_speed_points_and_suppresses_leak() {
        let mut handler = CrocodileRoomHandler::new("medium");
        let cfg = handler.apply_action(
            0,
            &json!({"type": "configure", "difficulty": "medium", "rounds": 2, "language": "ru"}),
        );
        assert!(cfg.is_ok());
        handler.on_match_start(3, &["A".into(), "B".into(), "C".into()]);
        // Deterministically set secret word with `ё` to test `ё`/`е` normalization.
        handler.word_choices = vec!["Вертолёт".to_owned(), "Маяк".to_owned(), "Робот".to_owned()];
        assert!(
            handler
                .apply_action(0, &json!({"type": "pick_word", "index": 0}))
                .is_ok()
        );

        // Wrong chat message is NOT consumed.
        assert!(!handler.on_chat_message(1, "самолёт"));
        // Drawer typing the word is suppressed without scoring.
        assert!(handler.on_chat_message(0, "вертолет"));
        assert_eq!(handler.scores, vec![0, 0, 0]);

        // 1st guesser matches with `е` instead of `ё`: +100 guesser, +35 drawer.
        assert!(handler.on_chat_message(1, "  вертолет "));
        assert_eq!(handler.scores, vec![35, 100, 0]);
        // Guesser 1 can now see the secret word, guesser 2 still cannot.
        assert_eq!(handler.project_state(Some(1))["secret_word"], "Вертолёт");
        assert!(handler.project_state(Some(2))["secret_word"].is_null());

        // 2nd guesser matches via explicit guess action: +75 guesser, +35 drawer, advances turn!
        assert!(
            handler
                .apply_action(2, &json!({"type": "guess", "text": "ВЕРТОЛЁТ"}))
                .is_ok()
        );
        assert_eq!(handler.scores, vec![70, 100, 75]);
        assert_eq!(handler.drawer_seat, 1);
        assert_eq!(handler.phase, CrocodilePhase::Choosing);
        assert_eq!(handler.last_turn_word.as_deref(), Some("Вертолёт"));
    }

    #[test]
    fn stroke_undo_and_clear_work_with_bounds() {
        let mut handler = CrocodileRoomHandler::new("easy");
        handler.on_match_start(2, &["A".into(), "B".into()]);
        assert!(
            handler
                .apply_action(0, &json!({"type": "pick_word", "index": 1}))
                .is_ok()
        );

        // Non-drawer cannot draw.
        assert!(
            handler
                .apply_action(
                    1,
                    &json!({"type": "stroke", "color": "#ff6600", "width": 6, "points": [[10, 20], [50, 80]]})
                )
                .is_err()
        );

        // Drawer draws two strokes.
        assert!(
            handler
                .apply_action(
                    0,
                    &json!({"type": "stroke", "color": "#ff6600", "width": 6, "points": [[10, 20], [1500, 80]]})
                )
                .is_ok()
        );
        assert!(
            handler
                .apply_action(
                    0,
                    &json!({"type": "stroke", "color": "#111111", "width": 12, "points": [[200, 300]]})
                )
                .is_ok()
        );
        assert_eq!(handler.strokes.len(), 2);
        assert_eq!(handler.strokes[0].points[1], [1000, 80]);

        // Undo removes last stroke.
        assert!(handler.apply_action(0, &json!({"type": "undo"})).is_ok());
        assert_eq!(handler.strokes.len(), 1);
        assert_eq!(handler.total_points, 2);

        // Clear removes remaining strokes.
        assert!(handler.apply_action(0, &json!({"type": "clear"})).is_ok());
        assert!(handler.strokes.is_empty());
        assert_eq!(handler.total_points, 0);
    }

    #[test]
    fn crocodile_rotates_first_drawer_on_rematch() {
        let mut handler = CrocodileRoomHandler::new("mixed");
        handler.on_match_start(3, &["A".into(), "B".into(), "C".into()]);
        assert_eq!(handler.drawer_seat, 0);

        handler.reset_for_rematch();
        assert_eq!(handler.drawer_seat, 1);

        handler.advance_turn();
        assert_eq!(handler.drawer_seat, 2);
        handler.advance_turn();
        assert_eq!(handler.drawer_seat, 0);
        // After 3 turns, round 2 starts with seat 1 again.
        handler.advance_turn();
        assert_eq!(handler.current_round, 2);
        assert_eq!(handler.drawer_seat, 1);
    }
}
