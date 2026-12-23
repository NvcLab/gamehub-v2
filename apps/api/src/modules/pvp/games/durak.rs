//! Authoritative server-side room handler for **Durak** (`durak`) — Classic Russian Card Game
//! supporting 2–6 players in both `podkidnoy` (Подкидной) and `perevodnoy` (Переводной) modes.
//!
//! Enforces strict Fog of War in [`DurakRoomHandler::project_state`]: a viewer only ever receives
//! their own hand cards, opponent card counts, visible table pairs, remaining deck count, and the
//! face-up bottom trump card.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::modules::pvp::engine::RoomHandler;

const HAND_TARGET_SIZE: usize = 6;
const MAX_BOUT_PAIRS: usize = 6;

/// Supported Durak rulesets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DurakMode {
    Podkidnoy,
    Perevodnoy,
}

impl DurakMode {
    pub fn from_mode_id(mode_id: &str) -> Self {
        match mode_id.trim().to_ascii_lowercase().as_str() {
            "perevodnoy" => Self::Perevodnoy,
            _ => Self::Podkidnoy,
        }
    }

    pub const fn as_mode_id(self) -> &'static str {
        match self {
            Self::Podkidnoy => "podkidnoy",
            Self::Perevodnoy => "perevodnoy",
        }
    }
}

/// Playing card suit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Suit {
    #[serde(rename = "S")]
    Spades,
    #[serde(rename = "H")]
    Hearts,
    #[serde(rename = "D")]
    Diamonds,
    #[serde(rename = "C")]
    Clubs,
}

impl Suit {
    pub const ALL: [Self; 4] = [Self::Spades, Self::Hearts, Self::Diamonds, Self::Clubs];

    pub const fn code(self) -> &'static str {
        match self {
            Self::Spades => "S",
            Self::Hearts => "H",
            Self::Diamonds => "D",
            Self::Clubs => "C",
        }
    }

    pub const fn sort_order(self) -> u8 {
        match self {
            Self::Spades => 0,
            Self::Hearts => 1,
            Self::Clubs => 2,
            Self::Diamonds => 3,
        }
    }
}

/// Playing card rank in a standard 36-card Russian deck (6 through Ace).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum Rank {
    Six = 6,
    Seven = 7,
    Eight = 8,
    Nine = 9,
    Ten = 10,
    Jack = 11,
    Queen = 12,
    King = 13,
    Ace = 14,
}

impl Rank {
    pub const ALL: [Self; 9] = [
        Self::Six,
        Self::Seven,
        Self::Eight,
        Self::Nine,
        Self::Ten,
        Self::Jack,
        Self::Queen,
        Self::King,
        Self::Ace,
    ];

    pub const fn value(self) -> u8 {
        self as u8
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::Six => "6",
            Self::Seven => "7",
            Self::Eight => "8",
            Self::Nine => "9",
            Self::Ten => "10",
            Self::Jack => "J",
            Self::Queen => "Q",
            Self::King => "K",
            Self::Ace => "A",
        }
    }
}

/// A single playing card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Card {
    pub id: String,
    pub suit: Suit,
    pub rank: u8,
    pub label: String,
}

impl Card {
    pub fn new(suit: Suit, rank: Rank) -> Self {
        let label = rank.label();
        Self {
            id: format!("{label}{}", suit.code()),
            suit,
            rank: rank.value(),
            label: label.to_owned(),
        }
    }

    /// Returns `true` if `self` legally beats `attack` given `trump_suit`.
    pub const fn can_beat(&self, attack: &Self, trump_suit: Suit) -> bool {
        if self.suit as u8 == attack.suit as u8 {
            self.rank > attack.rank
        } else {
            self.suit as u8 == trump_suit as u8
        }
    }
}

/// A pair of attacking and optional defending cards on the table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TablePair {
    pub attack: Card,
    pub defense: Option<Card>,
}

/// Lifecycle phase of the Durak match inside the room handler.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum DurakPhase {
    Waiting,
    Playing,
    Finished,
}

/// Authoritative server-side room handler for `durak`.
pub struct DurakRoomHandler {
    mode: DurakMode,
    phase: DurakPhase,
    player_count: usize,
    player_names: Vec<String>,
    /// Remaining draw pile. Index `0` is the face-up bottom trump card; `pop()` draws from the top.
    deck: Vec<Card>,
    trump_suit: Suit,
    trump_card: Option<Card>,
    discard_count: usize,
    hands: Vec<Vec<Card>>,
    attacker_seat: u8,
    defender_seat: u8,
    bout_number: u32,
    bout_max_pairs: usize,
    table: Vec<TablePair>,
    passed_attackers: HashSet<u8>,
    finished_order: Vec<u8>,
    winner_seat: Option<u8>,
    loser_seat: Option<u8>,
    last_event: Option<String>,
}

impl DurakRoomHandler {
    /// Creates a new Durak room handler in `Waiting` phase with the requested mode.
    pub fn new(mode_id: &str) -> Self {
        Self {
            mode: DurakMode::from_mode_id(mode_id),
            phase: DurakPhase::Waiting,
            player_count: 0,
            player_names: Vec::new(),
            deck: Vec::new(),
            trump_suit: Suit::Hearts,
            trump_card: None,
            discard_count: 0,
            hands: Vec::new(),
            attacker_seat: 0,
            defender_seat: 1,
            bout_number: 0,
            bout_max_pairs: MAX_BOUT_PAIRS,
            table: Vec::new(),
            passed_attackers: HashSet::new(),
            finished_order: Vec::new(),
            winner_seat: None,
            loser_seat: None,
            last_event: None,
        }
    }

    fn build_standard_deck() -> Vec<Card> {
        let mut deck = Vec::with_capacity(36);
        for suit in Suit::ALL {
            for rank in Rank::ALL {
                deck.push(Card::new(suit, rank));
            }
        }
        deck
    }

    fn shuffle_deck(deck: &mut [Card], seed_override: Option<u64>) {
        let mut state = seed_override.unwrap_or_else(Self::random_u64);
        if state == 0 {
            state = 0x9E37_79B9_7F4A_7C15;
        }
        for i in (1..deck.len()).rev() {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            let bound = u64::try_from(i + 1).unwrap_or(1);
            let idx = usize::try_from(state % bound).unwrap_or(0);
            deck.swap(i, idx);
        }
    }

    fn random_u64() -> u64 {
        let mut buf = [0u8; 8];
        if getrandom::fill(&mut buf).is_ok() {
            u64::from_le_bytes(buf)
        } else {
            let now = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(1);
            u64::from_ne_bytes(now.to_ne_bytes()) ^ 0xA5A5_5A5A_1357_2468
        }
    }

    fn deal_new_match(&mut self, player_count: usize, player_names: &[String], seed: Option<u64>) {
        let count = player_count.clamp(2, 6);
        self.player_count = count;
        self.player_names = (0..count)
            .map(|idx| {
                player_names
                    .get(idx)
                    .cloned()
                    .unwrap_or_else(|| format!("Player {}", idx + 1))
            })
            .collect();

        let mut deck = Self::build_standard_deck();
        Self::shuffle_deck(&mut deck, seed);

        let mut hands: Vec<Vec<Card>> = (0..count)
            .map(|_| Vec::with_capacity(HAND_TARGET_SIZE))
            .collect();
        let mut last_dealt: Option<Card> = None;

        for _ in 0..HAND_TARGET_SIZE {
            for hand in &mut hands {
                if let Some(card) = deck.pop() {
                    last_dealt = Some(card.clone());
                    hand.push(card);
                }
            }
        }

        // Bottom of deck (`deck[0]`) is the face-up trump card; in 6-player games all 36 cards
        // are dealt so the final dealt card determines the trump suit.
        let trump_card = deck.first().cloned().or(last_dealt);
        let trump_suit = trump_card.as_ref().map_or(Suit::Hearts, |card| card.suit);

        for hand in &mut hands {
            Self::sort_hand(hand, trump_suit);
        }

        let attacker_seat = Self::find_lowest_trump_holder(&hands, trump_suit);
        let defender_seat = u8::try_from((usize::from(attacker_seat) + 1) % count).unwrap_or(0);
        let defender_cards = hands.get(usize::from(defender_seat)).map_or(0, Vec::len);

        self.deck = deck;
        self.trump_suit = trump_suit;
        self.trump_card = trump_card;
        self.discard_count = 0;
        self.hands = hands;
        self.attacker_seat = attacker_seat;
        self.defender_seat = defender_seat;
        self.bout_number = 1;
        self.bout_max_pairs = MAX_BOUT_PAIRS.min(defender_cards);
        self.table.clear();
        self.passed_attackers.clear();
        self.finished_order.clear();
        self.winner_seat = None;
        self.loser_seat = None;
        self.phase = DurakPhase::Playing;
        self.last_event = Some("match_started".to_owned());
    }

    fn find_lowest_trump_holder(hands: &[Vec<Card>], trump_suit: Suit) -> u8 {
        let mut best: Option<(u8, u8)> = None;
        for (seat_idx, hand) in hands.iter().enumerate() {
            let Ok(seat) = u8::try_from(seat_idx) else {
                continue;
            };
            for card in hand {
                if card.suit == trump_suit {
                    match best {
                        None => best = Some((card.rank, seat)),
                        Some((best_rank, _)) if card.rank < best_rank => {
                            best = Some((card.rank, seat));
                        }
                        Some(_) => {}
                    }
                }
            }
        }
        best.map_or(0, |(_, seat)| seat)
    }

    fn sort_hand(hand: &mut [Card], trump_suit: Suit) {
        hand.sort_by_key(|card| {
            let is_trump = u8::from(card.suit == trump_suit);
            (is_trump, card.suit.sort_order(), card.rank)
        });
    }

    fn is_seat_active(&self, seat: u8) -> bool {
        usize::from(seat) < self.player_count && !self.finished_order.contains(&seat)
    }

    fn active_seats(&self) -> Vec<u8> {
        let mut seats = Vec::with_capacity(self.player_count);
        for idx in 0..self.player_count {
            if let Ok(seat) = u8::try_from(idx)
                && !self.finished_order.contains(&seat)
            {
                seats.push(seat);
            }
        }
        seats
    }

    fn next_active_after(&self, seat: u8) -> Option<u8> {
        if self.player_count == 0 {
            return None;
        }
        let start = usize::from(seat);
        for offset in 1..=self.player_count {
            let candidate_idx = (start + offset) % self.player_count;
            if let Ok(candidate) = u8::try_from(candidate_idx)
                && self.is_seat_active(candidate)
            {
                return Some(candidate);
            }
        }
        None
    }

    fn remove_card_from_hand(&mut self, seat: u8, card_id: &str) -> Result<Card, String> {
        let hand = self
            .hands
            .get_mut(usize::from(seat))
            .ok_or_else(|| "Invalid seat".to_owned())?;
        let pos = hand
            .iter()
            .position(|c| c.id == card_id)
            .ok_or_else(|| "Card not found in your hand".to_owned())?;
        Ok(hand.remove(pos))
    }

    fn table_contains_rank(&self, rank: u8) -> bool {
        self.table.iter().any(|pair| {
            pair.attack.rank == rank || pair.defense.as_ref().is_some_and(|def| def.rank == rank)
        })
    }

    fn uncovered_count(&self) -> usize {
        self.table
            .iter()
            .filter(|pair| pair.defense.is_none())
            .count()
    }

    fn all_table_defended(&self) -> bool {
        !self.table.is_empty() && self.table.iter().all(|pair| pair.defense.is_some())
    }

    fn refill_hands(&mut self, defender_last: bool) {
        if self.player_count == 0 {
            return;
        }
        let mut order = Vec::with_capacity(self.player_count);
        let start = usize::from(self.attacker_seat);
        for offset in 0..self.player_count {
            let seat_idx = (start + offset) % self.player_count;
            let Ok(seat) = u8::try_from(seat_idx) else {
                continue;
            };
            if !self.is_seat_active(seat) {
                continue;
            }
            if defender_last && seat == self.defender_seat {
                continue;
            }
            order.push(seat);
        }
        if defender_last && self.is_seat_active(self.defender_seat) {
            order.push(self.defender_seat);
        }

        let trump_suit = self.trump_suit;
        for seat in order {
            if let Some(hand) = self.hands.get_mut(usize::from(seat)) {
                while hand.len() < HAND_TARGET_SIZE {
                    let Some(card) = self.deck.pop() else {
                        break;
                    };
                    hand.push(card);
                }
                Self::sort_hand(hand, trump_suit);
            }
        }
    }

    fn record_empty_hands_as_finished(&mut self) {
        if !self.deck.is_empty() {
            return;
        }
        // Check in turn order starting from attacker so first-out tie-breaking is deterministic.
        let start = usize::from(self.attacker_seat);
        for offset in 0..self.player_count {
            let seat_idx = (start + offset) % self.player_count;
            let Ok(seat) = u8::try_from(seat_idx) else {
                continue;
            };
            if !self.finished_order.contains(&seat)
                && self.hands.get(seat_idx).is_some_and(Vec::is_empty)
            {
                self.finished_order.push(seat);
            }
        }
    }

    fn check_match_finished(&mut self) -> bool {
        self.record_empty_hands_as_finished();
        let remaining = self.active_seats();
        if remaining.len() <= 1 {
            self.phase = DurakPhase::Finished;
            self.winner_seat = self.finished_order.first().copied();
            self.loser_seat = remaining.first().copied();
            self.last_event = Some("match_finished".to_owned());
            return true;
        }
        false
    }

    fn start_next_bout(&mut self, next_attacker_anchor: u8, anchor_takes_turn: bool) {
        let next_attacker = if anchor_takes_turn && self.is_seat_active(next_attacker_anchor) {
            Some(next_attacker_anchor)
        } else {
            self.next_active_after(next_attacker_anchor)
        };

        let Some(attacker) = next_attacker else {
            self.phase = DurakPhase::Finished;
            self.winner_seat = self.finished_order.first().copied();
            return;
        };
        let Some(defender) = self.next_active_after(attacker) else {
            self.phase = DurakPhase::Finished;
            self.winner_seat = self.finished_order.first().copied();
            self.loser_seat = Some(attacker);
            return;
        };

        let defender_cards = self.hands.get(usize::from(defender)).map_or(0, Vec::len);
        self.attacker_seat = attacker;
        self.defender_seat = defender;
        self.bout_max_pairs = MAX_BOUT_PAIRS.min(defender_cards);
        self.passed_attackers.clear();
        self.bout_number = self.bout_number.saturating_add(1);
    }

    fn resolve_bito(&mut self) {
        let cleared_cards: usize = self
            .table
            .iter()
            .map(|pair| 1 + usize::from(pair.defense.is_some()))
            .sum();
        self.discard_count = self.discard_count.saturating_add(cleared_cards);
        self.table.clear();
        self.passed_attackers.clear();

        self.refill_hands(true);
        if self.check_match_finished() {
            return;
        }
        let prev_defender = self.defender_seat;
        self.start_next_bout(prev_defender, true);
        self.last_event = Some("bito".to_owned());
    }

    fn handle_attack(&mut self, seat: u8, card_id: &str) -> Result<(), String> {
        if !self.is_seat_active(seat) {
            return Err("You have already finished the match".to_owned());
        }
        if seat == self.defender_seat {
            return Err("Defender cannot attack".to_owned());
        }
        if self.table.is_empty() && seat != self.attacker_seat {
            return Err("Only the lead attacker can start the bout".to_owned());
        }
        if self.table.len() >= self.bout_max_pairs {
            return Err("Maximum number of attacking cards reached for this bout".to_owned());
        }
        let defender_cards = self
            .hands
            .get(usize::from(self.defender_seat))
            .map_or(0, Vec::len);
        if self.uncovered_count() >= defender_cards {
            return Err("Defender does not have enough cards to cover more attacks".to_owned());
        }

        let candidate_rank = self
            .hands
            .get(usize::from(seat))
            .and_then(|hand| hand.iter().find(|c| c.id == card_id))
            .map(|c| c.rank)
            .ok_or_else(|| "Card not found in your hand".to_owned())?;

        if !self.table.is_empty() && !self.table_contains_rank(candidate_rank) {
            return Err("Thrown-in card rank must match a card already on the table".to_owned());
        }

        let card = self.remove_card_from_hand(seat, card_id)?;
        self.table.push(TablePair {
            attack: card,
            defense: None,
        });
        self.passed_attackers.clear();
        self.last_event = Some("attack".to_owned());
        Ok(())
    }

    fn handle_defend(
        &mut self,
        seat: u8,
        attack_index: usize,
        card_id: &str,
    ) -> Result<(), String> {
        if seat != self.defender_seat {
            return Err("Only the defender can defend".to_owned());
        }
        let pair = self
            .table
            .get(attack_index)
            .ok_or_else(|| "Invalid attack_index".to_owned())?;
        if pair.defense.is_some() {
            return Err("This attack card is already covered".to_owned());
        }
        let attack_card = pair.attack.clone();

        let candidate = self
            .hands
            .get(usize::from(seat))
            .and_then(|hand| hand.iter().find(|c| c.id == card_id))
            .cloned()
            .ok_or_else(|| "Card not found in your hand".to_owned())?;

        if !candidate.can_beat(&attack_card, self.trump_suit) {
            return Err("Card cannot beat the attacking card".to_owned());
        }

        let card = self.remove_card_from_hand(seat, card_id)?;
        if let Some(target_pair) = self.table.get_mut(attack_index) {
            target_pair.defense = Some(card);
        }
        self.last_event = Some("defend".to_owned());

        let defender_empty = self
            .hands
            .get(usize::from(self.defender_seat))
            .is_some_and(Vec::is_empty);
        if self.all_table_defended() && defender_empty {
            self.resolve_bito();
        }
        Ok(())
    }

    fn handle_transfer(&mut self, seat: u8, card_id: &str) -> Result<(), String> {
        if self.mode != DurakMode::Perevodnoy {
            return Err("Transfer is only allowed in Perevodnoy mode".to_owned());
        }
        if seat != self.defender_seat {
            return Err("Only the defender can transfer an attack".to_owned());
        }
        if self.table.is_empty() {
            return Err("There are no attacking cards to transfer".to_owned());
        }
        if self.table.iter().any(|pair| pair.defense.is_some()) {
            return Err("Cannot transfer after defending a card".to_owned());
        }
        let expected_rank = self
            .table
            .first()
            .map(|pair| pair.attack.rank)
            .ok_or_else(|| "There are no attacking cards to transfer".to_owned())?;

        let candidate_rank = self
            .hands
            .get(usize::from(seat))
            .and_then(|hand| hand.iter().find(|c| c.id == card_id))
            .map(|c| c.rank)
            .ok_or_else(|| "Card not found in your hand".to_owned())?;

        if candidate_rank != expected_rank {
            return Err("Transfer card must match the attacking rank".to_owned());
        }

        let next_defender = self
            .next_active_after(self.defender_seat)
            .ok_or_else(|| "No active player available to transfer to".to_owned())?;
        let next_defender_cards = self
            .hands
            .get(usize::from(next_defender))
            .map_or(0, Vec::len);
        let new_attack_count = self.table.len() + 1;
        if new_attack_count > MAX_BOUT_PAIRS || next_defender_cards < new_attack_count {
            return Err("Next player does not have enough cards to receive transfer".to_owned());
        }

        let card = self.remove_card_from_hand(seat, card_id)?;
        self.table.push(TablePair {
            attack: card,
            defense: None,
        });

        let old_defender = self.defender_seat;
        self.attacker_seat = old_defender;
        self.defender_seat = next_defender;
        self.bout_max_pairs = MAX_BOUT_PAIRS.min(next_defender_cards);
        self.passed_attackers.clear();
        self.last_event = Some("transfer".to_owned());

        // If the old defender just emptied their hand with an empty deck, record them as finished.
        self.record_empty_hands_as_finished();
        Ok(())
    }

    fn handle_take(&mut self, seat: u8) -> Result<(), String> {
        if seat != self.defender_seat {
            return Err("Only the defender can take cards".to_owned());
        }
        if self.table.is_empty() {
            return Err("No cards on the table to take".to_owned());
        }

        let mut picked = Vec::with_capacity(self.table.len() * 2);
        for pair in self.table.drain(..) {
            picked.push(pair.attack);
            if let Some(defense) = pair.defense {
                picked.push(defense);
            }
        }

        let trump_suit = self.trump_suit;
        if let Some(hand) = self.hands.get_mut(usize::from(self.defender_seat)) {
            hand.extend(picked);
            Self::sort_hand(hand, trump_suit);
        }

        self.passed_attackers.clear();
        self.refill_hands(false);
        if self.check_match_finished() {
            return Ok(());
        }

        let prev_defender = self.defender_seat;
        self.start_next_bout(prev_defender, false);
        self.last_event = Some("take".to_owned());
        Ok(())
    }

    fn handle_pass(&mut self, seat: u8) -> Result<(), String> {
        if !self.is_seat_active(seat) {
            return Err("You have already finished the match".to_owned());
        }
        if seat == self.defender_seat {
            return Err("Defender cannot pass; defend or take instead".to_owned());
        }
        if !self.all_table_defended() {
            return Err("Cannot end bout while uncovered cards remain on the table".to_owned());
        }

        self.passed_attackers.insert(seat);
        let all_attackers_passed = self
            .active_seats()
            .into_iter()
            .filter(|s| *s != self.defender_seat)
            .all(|s| self.passed_attackers.contains(&s));

        if seat == self.attacker_seat || all_attackers_passed {
            self.resolve_bito();
        }
        Ok(())
    }
}

impl RoomHandler for DurakRoomHandler {
    fn game_slug(&self) -> &'static str {
        "durak"
    }

    fn mode_id(&self) -> String {
        self.mode.as_mode_id().to_owned()
    }

    fn min_players(&self) -> usize {
        2
    }

    fn max_players(&self) -> usize {
        6
    }

    fn auto_start_when_full(&self) -> bool {
        false
    }

    fn allow_waiting_actions(&self) -> bool {
        true
    }

    fn on_match_start(&mut self, player_count: usize, player_names: &[String]) {
        self.deal_new_match(player_count, player_names, None);
    }

    fn apply_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        let action_type = action
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| "Action must include a string `type`".to_owned())?;

        if self.phase == DurakPhase::Waiting {
            if action_type == "set_mode" {
                if seat != 0 {
                    return Err("Only the host can change the game mode".to_owned());
                }
                let mode_str = action
                    .get("mode")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "Missing `mode` field".to_owned())?;
                self.mode = DurakMode::from_mode_id(mode_str);
                self.last_event = Some("mode_changed".to_owned());
                return Ok(());
            }
            return Err("Match has not started yet".to_owned());
        }

        if self.phase == DurakPhase::Finished {
            return Err("Match is already finished".to_owned());
        }

        match action_type {
            "attack" => {
                let card_id = action
                    .get("card_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "Attack action requires `card_id`".to_owned())?;
                self.handle_attack(seat, card_id)
            }
            "defend" => {
                let attack_index = action
                    .get("attack_index")
                    .and_then(Value::as_u64)
                    .and_then(|v| usize::try_from(v).ok())
                    .ok_or_else(|| "Defend action requires numeric `attack_index`".to_owned())?;
                let card_id = action
                    .get("card_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "Defend action requires `card_id`".to_owned())?;
                self.handle_defend(seat, attack_index, card_id)
            }
            "transfer" => {
                let card_id = action
                    .get("card_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "Transfer action requires `card_id`".to_owned())?;
                self.handle_transfer(seat, card_id)
            }
            "take" => self.handle_take(seat),
            "pass" => self.handle_pass(seat),
            _ => Err(format!("Unsupported action type: {action_type}")),
        }
    }

    fn project_state(&self, viewer_seat: Option<u8>) -> Value {
        let players: Vec<Value> = (0..self.player_count)
            .map(|idx| {
                let seat = u8::try_from(idx).unwrap_or(0);
                let card_count = self.hands.get(idx).map_or(0, Vec::len);
                let finish_rank = self
                    .finished_order
                    .iter()
                    .position(|s| *s == seat)
                    .map(|pos| pos + 1);
                json!({
                    "seat": seat,
                    "name": self.player_names.get(idx).cloned().unwrap_or_default(),
                    "card_count": card_count,
                    "is_out": finish_rank.is_some(),
                    "finish_rank": finish_rank,
                    "passed": self.passed_attackers.contains(&seat),
                })
            })
            .collect();

        // STRICT Fog of War: ONLY return the viewer's own hand cards.
        let your_hand: Vec<Card> = viewer_seat
            .and_then(|seat| self.hands.get(usize::from(seat)))
            .cloned()
            .unwrap_or_default();

        json!({
            "mode": self.mode.as_mode_id(),
            "phase": self.phase,
            "trump_suit": self.trump_suit,
            "trump_card": self.trump_card,
            "deck_count": self.deck.len(),
            "discard_count": self.discard_count,
            "attacker_seat": self.attacker_seat,
            "defender_seat": self.defender_seat,
            "bout_number": self.bout_number,
            "bout_max_pairs": self.bout_max_pairs,
            "table": self.table,
            "players": players,
            "your_seat": viewer_seat,
            "your_hand": your_hand,
            "finished_order": self.finished_order,
            "winner_seat": self.winner_seat,
            "loser_seat": self.loser_seat,
            "last_event": self.last_event,
        })
    }

    fn is_finished(&self) -> bool {
        self.phase == DurakPhase::Finished
    }

    fn winner_seat(&self) -> Option<u8> {
        self.winner_seat
    }

    fn reset_for_rematch(&mut self) {
        let count = self.player_count;
        let names = self.player_names.clone();
        if count >= 2 {
            self.deal_new_match(count, &names, None);
        } else {
            self.phase = DurakPhase::Waiting;
            self.table.clear();
            self.hands.clear();
            self.deck.clear();
            self.finished_order.clear();
            self.winner_seat = None;
            self.loser_seat = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card(suit: Suit, rank: Rank) -> Card {
        Card::new(suit, rank)
    }

    fn setup_custom_game(
        mode: DurakMode,
        trump_suit: Suit,
        hands: Vec<Vec<Card>>,
        deck: Vec<Card>,
        attacker_seat: u8,
        defender_seat: u8,
    ) -> DurakRoomHandler {
        let count = hands.len();
        let defender_cards = hands.get(usize::from(defender_seat)).map_or(0, Vec::len);
        DurakRoomHandler {
            mode,
            phase: DurakPhase::Playing,
            player_count: count,
            player_names: (0..count).map(|i| format!("P{i}")).collect(),
            trump_card: deck.first().cloned(),
            deck,
            trump_suit,
            discard_count: 0,
            hands,
            attacker_seat,
            defender_seat,
            bout_number: 1,
            bout_max_pairs: MAX_BOUT_PAIRS.min(defender_cards),
            table: Vec::new(),
            passed_attackers: HashSet::new(),
            finished_order: Vec::new(),
            winner_seat: None,
            loser_seat: None,
            last_event: None,
        }
    }

    #[test]
    fn deal_and_fog_of_war_projection() {
        let mut handler = DurakRoomHandler::new("podkidnoy");
        assert_eq!(handler.game_slug(), "durak");
        assert_eq!(handler.min_players(), 2);
        assert_eq!(handler.max_players(), 6);
        assert!(!handler.auto_start_when_full());
        assert!(handler.allow_waiting_actions());

        handler.deal_new_match(
            3,
            &["Alice".to_owned(), "Bob".to_owned(), "Cara".to_owned()],
            Some(42),
        );

        assert_eq!(handler.deck.len(), 18);
        assert_eq!(handler.hands.len(), 3);
        for hand in &handler.hands {
            assert_eq!(hand.len(), 6);
        }

        // Strict Fog of War check: seat 0 only sees seat 0's cards, never seat 1 or 2.
        let p0 = handler.project_state(Some(0));
        let p0_hand = p0["your_hand"].as_array().map_or(0, Vec::len);
        assert_eq!(p0_hand, 6);
        let p0_str = p0.to_string();
        for opp_card in &handler.hands[1] {
            assert!(!p0_str.contains(&format!("\"{}\"", opp_card.id)));
        }

        // Spectator sees empty hand and deck_count only.
        let spec = handler.project_state(None);
        assert_eq!(spec["your_hand"].as_array().map_or(99, Vec::len), 0);
        assert_eq!(spec["deck_count"], json!(18));
    }

    #[test]
    fn attack_defend_trump_beat_and_bito() {
        let mut handler = setup_custom_game(
            DurakMode::Podkidnoy,
            Suit::Hearts,
            vec![
                vec![
                    card(Suit::Spades, Rank::Seven),
                    card(Suit::Clubs, Rank::King),
                ],
                vec![
                    card(Suit::Hearts, Rank::Six),
                    card(Suit::Diamonds, Rank::Ace),
                ],
            ],
            vec![
                card(Suit::Hearts, Rank::Ace),
                card(Suit::Spades, Rank::Eight),
            ],
            0,
            1,
        );

        // Attacker plays 7S.
        assert!(
            handler
                .apply_action(0, &json!({"type": "attack", "card_id": "7S"}))
                .is_ok()
        );
        assert_eq!(handler.table.len(), 1);

        // Defender cannot beat 7S with AD (wrong non-trump suit).
        assert!(
            handler
                .apply_action(
                    1,
                    &json!({"type": "defend", "attack_index": 0, "card_id": "AD"})
                )
                .is_err()
        );

        // Defender beats 7S with trump 6H.
        assert!(
            handler
                .apply_action(
                    1,
                    &json!({"type": "defend", "attack_index": 0, "card_id": "6H"})
                )
                .is_ok()
        );
        assert!(handler.all_table_defended());

        // Attacker passes -> bito, discard grows by 2, hands refill, defender becomes attacker.
        assert!(handler.apply_action(0, &json!({"type": "pass"})).is_ok());
        assert_eq!(handler.discard_count, 2);
        assert!(handler.table.is_empty());
        assert_eq!(handler.attacker_seat, 1);
        assert_eq!(handler.defender_seat, 0);
        assert_eq!(handler.deck.len(), 0);
    }

    #[test]
    fn perevodnoy_transfer_shifts_defender() {
        let mut handler = setup_custom_game(
            DurakMode::Perevodnoy,
            Suit::Hearts,
            vec![
                vec![card(Suit::Spades, Rank::Nine), card(Suit::Clubs, Rank::Ace)],
                vec![
                    card(Suit::Diamonds, Rank::Nine),
                    card(Suit::Clubs, Rank::Seven),
                ],
                vec![
                    card(Suit::Spades, Rank::Ten),
                    card(Suit::Diamonds, Rank::Ten),
                    card(Suit::Hearts, Rank::Ace),
                ],
            ],
            vec![],
            0,
            1,
        );

        assert!(
            handler
                .apply_action(0, &json!({"type": "attack", "card_id": "9S"}))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(1, &json!({"type": "transfer", "card_id": "9D"}))
                .is_ok()
        );

        assert_eq!(handler.table.len(), 2);
        assert_eq!(handler.attacker_seat, 1);
        assert_eq!(handler.defender_seat, 2);
    }

    #[test]
    fn defender_take_skips_defenders_turn() {
        let mut handler = setup_custom_game(
            DurakMode::Podkidnoy,
            Suit::Hearts,
            vec![
                vec![card(Suit::Spades, Rank::Ten), card(Suit::Clubs, Rank::Ace)],
                vec![
                    card(Suit::Diamonds, Rank::Six),
                    card(Suit::Clubs, Rank::Seven),
                ],
                vec![
                    card(Suit::Diamonds, Rank::King),
                    card(Suit::Spades, Rank::Ace),
                ],
            ],
            vec![],
            0,
            1,
        );

        assert!(
            handler
                .apply_action(0, &json!({"type": "attack", "card_id": "10S"}))
                .is_ok()
        );
        assert!(handler.apply_action(1, &json!({"type": "take"})).is_ok());

        assert!(handler.table.is_empty());
        assert_eq!(handler.hands[1].len(), 3);
        // Seat 1 took, so seat 2 becomes the next attacker and seat 0 defends.
        assert_eq!(handler.attacker_seat, 2);
        assert_eq!(handler.defender_seat, 0);
    }

    #[test]
    fn durak_finish_identifies_winner_and_loser() {
        let mut handler = setup_custom_game(
            DurakMode::Podkidnoy,
            Suit::Hearts,
            vec![
                vec![card(Suit::Spades, Rank::Ace)],
                vec![
                    card(Suit::Clubs, Rank::Six),
                    card(Suit::Diamonds, Rank::Seven),
                ],
            ],
            vec![],
            0,
            1,
        );

        assert!(
            handler
                .apply_action(0, &json!({"type": "attack", "card_id": "AS"}))
                .is_ok()
        );
        assert!(handler.apply_action(1, &json!({"type": "take"})).is_ok());

        assert!(handler.is_finished());
        assert_eq!(handler.winner_seat(), Some(0));
        assert_eq!(handler.loser_seat, Some(1));
    }

    #[test]
    fn waiting_mode_change_only_for_host() {
        let mut handler = DurakRoomHandler::new("podkidnoy");
        assert!(
            handler
                .apply_action(1, &json!({"type": "set_mode", "mode": "perevodnoy"}))
                .is_err()
        );
        assert!(
            handler
                .apply_action(0, &json!({"type": "set_mode", "mode": "perevodnoy"}))
                .is_ok()
        );
        assert_eq!(handler.mode_id(), "perevodnoy");
    }
}
