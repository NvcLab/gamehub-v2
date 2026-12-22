use std::sync::Arc;

use game_2048_engine::Mode2048;
use game_core::replay::REPLAY_FORMAT_VERSION;
use game_core::{MAX_REPLAY_EVENTS, ReplayEvent, ReplayLog};
use game_tetris_engine::TetrisMode;
use snake_engine::SnakeMode;

use crate::modules::anticheat::validator::{
    AnticheatStrategy, DefaultHeuristicValidator, GameValidator, ValidationInput,
    ValidationVerdict, ValidatorRegistration,
};

/// Binary magic header written by `@gamehub/game-sdk`'s `ReplayRecorder` (`"GHR1"`).
const GHR1_MAGIC: &[u8; 4] = b"GHR1";

/// Deterministic server-side replay validator for `games/snake`.
#[derive(Debug, Default, Clone, Copy)]
pub struct SnakeValidator;

impl GameValidator for SnakeValidator {
    fn slug(&self) -> &'static str {
        "snake"
    }

    fn validate(&self, input: &ValidationInput) -> ValidationVerdict {
        if input.strategy != AnticheatStrategy::DeterministicReplay {
            return DefaultHeuristicValidator.validate(input);
        }
        if input.duration_ms < 0 {
            return ValidationVerdict::rejected("negative_duration");
        }
        if input.claimed_score < 0 {
            return ValidationVerdict::rejected("negative_score");
        }

        let Ok(mode) = SnakeMode::parse(&input.mode_id) else {
            return ValidationVerdict::rejected("invalid_snake_mode");
        };

        let log = match resolve_replay_log(input) {
            Ok(Some(log)) => log,
            Ok(None) => {
                return if input.claimed_score == 0 {
                    ValidationVerdict::verified(Some(0))
                } else {
                    ValidationVerdict::rejected("missing_replay_blob")
                };
            }
            Err(reason) => return ValidationVerdict::rejected(reason),
        };

        let Ok(expected_engine) = u32::try_from(input.engine_version) else {
            return ValidationVerdict::rejected("invalid_engine_version");
        };
        if log.engine_version != expected_engine {
            return ValidationVerdict::rejected("engine_version_mismatch");
        }

        match snake_engine::replay(mode, &input.seed, &log) {
            Ok(summary) => {
                let replayed_score = i64::from(summary.score);
                if replayed_score == input.claimed_score {
                    ValidationVerdict::verified(Some(replayed_score))
                } else {
                    ValidationVerdict::rejected(format!(
                        "score_mismatch:claimed={},replayed={replayed_score}",
                        input.claimed_score
                    ))
                }
            }
            Err(err) => ValidationVerdict::rejected(format!("snake_replay_failed:{err}")),
        }
    }
}

inventory::submit! {
    ValidatorRegistration {
        slug: "snake",
        factory: || Arc::new(SnakeValidator),
    }
}

/// Deterministic server-side replay validator for `games/2048`.
#[derive(Debug, Default, Clone, Copy)]
pub struct Game2048Validator;

impl GameValidator for Game2048Validator {
    fn slug(&self) -> &'static str {
        "2048"
    }

    fn validate(&self, input: &ValidationInput) -> ValidationVerdict {
        if input.strategy != AnticheatStrategy::DeterministicReplay {
            return DefaultHeuristicValidator.validate(input);
        }
        if input.duration_ms < 0 {
            return ValidationVerdict::rejected("negative_duration");
        }
        if input.claimed_score < 0 {
            return ValidationVerdict::rejected("negative_score");
        }

        let Ok(mode) = Mode2048::parse(&input.mode_id) else {
            return ValidationVerdict::rejected("invalid_2048_mode");
        };

        let log = match resolve_replay_log(input) {
            Ok(Some(log)) => log,
            Ok(None) => {
                return if input.claimed_score == 0 {
                    ValidationVerdict::verified(Some(0))
                } else {
                    ValidationVerdict::rejected("missing_replay_blob")
                };
            }
            Err(reason) => return ValidationVerdict::rejected(reason),
        };

        let Ok(expected_engine) = u32::try_from(input.engine_version) else {
            return ValidationVerdict::rejected("invalid_engine_version");
        };
        if log.engine_version != expected_engine {
            return ValidationVerdict::rejected("engine_version_mismatch");
        }

        match game_2048_engine::replay(mode, &input.seed, &log) {
            Ok(summary) => {
                let replayed_score = i64::from(summary.score);
                if replayed_score == input.claimed_score {
                    ValidationVerdict::verified(Some(replayed_score))
                } else {
                    ValidationVerdict::rejected(format!(
                        "score_mismatch:claimed={},replayed={replayed_score}",
                        input.claimed_score
                    ))
                }
            }
            Err(err) => ValidationVerdict::rejected(format!("game_2048_replay_failed:{err}")),
        }
    }
}

inventory::submit! {
    ValidatorRegistration {
        slug: "2048",
        factory: || Arc::new(Game2048Validator),
    }
}

/// Deterministic server-side replay validator for `games/tetris`.
#[derive(Debug, Default, Clone, Copy)]
pub struct TetrisValidator;

impl GameValidator for TetrisValidator {
    fn slug(&self) -> &'static str {
        "tetris"
    }

    fn validate(&self, input: &ValidationInput) -> ValidationVerdict {
        if input.strategy != AnticheatStrategy::DeterministicReplay {
            return DefaultHeuristicValidator.validate(input);
        }
        if input.duration_ms < 0 {
            return ValidationVerdict::rejected("negative_duration");
        }
        if input.claimed_score < 0 {
            return ValidationVerdict::rejected("negative_score");
        }

        let Ok(mode) = TetrisMode::parse(&input.mode_id) else {
            return ValidationVerdict::rejected("invalid_tetris_mode");
        };

        let log = match resolve_replay_log(input) {
            Ok(Some(log)) => log,
            Ok(None) => {
                return if mode == TetrisMode::Marathon && input.claimed_score == 0 {
                    ValidationVerdict::verified(Some(0))
                } else {
                    ValidationVerdict::rejected("missing_replay_blob")
                };
            }
            Err(reason) => return ValidationVerdict::rejected(reason),
        };

        let Ok(expected_engine) = u32::try_from(input.engine_version) else {
            return ValidationVerdict::rejected("invalid_engine_version");
        };
        if log.engine_version != expected_engine {
            return ValidationVerdict::rejected("engine_version_mismatch");
        }

        match game_tetris_engine::replay(mode, &input.seed, &log) {
            Ok(summary) => match mode {
                TetrisMode::Marathon => {
                    let replayed_score = i64::from(summary.score);
                    if replayed_score == input.claimed_score {
                        ValidationVerdict::verified(Some(replayed_score))
                    } else {
                        ValidationVerdict::rejected(format!(
                            "score_mismatch:claimed={},replayed={replayed_score}",
                            input.claimed_score
                        ))
                    }
                }
                TetrisMode::Sprint => {
                    if !summary.sprint_completed {
                        return ValidationVerdict::rejected("sprint_not_completed");
                    }
                    let replayed_time_ms = i64::from(summary.elapsed_ms);
                    if replayed_time_ms <= 0 {
                        return ValidationVerdict::rejected("invalid_sprint_time");
                    }
                    if replayed_time_ms == input.claimed_score {
                        ValidationVerdict::verified(Some(replayed_time_ms))
                    } else {
                        ValidationVerdict::rejected(format!(
                            "score_mismatch:claimed={},replayed={replayed_time_ms}",
                            input.claimed_score
                        ))
                    }
                }
            },
            Err(err) => ValidationVerdict::rejected(format!("tetris_replay_failed:{err}")),
        }
    }
}

inventory::submit! {
    ValidatorRegistration {
        slug: "tetris",
        factory: || Arc::new(TetrisValidator),
    }
}

fn resolve_replay_log(input: &ValidationInput) -> Result<Option<ReplayLog>, &'static str> {
    // Check explicit `"GHR1"` magic header first so long SDK binary replays are never
    // accidentally misparsed by headerless `postcard` decoding.
    if let Some(raw) = &input.decoded_replay
        && raw.starts_with(GHR1_MAGIC)
    {
        return decode_ghr1_replay(raw, &input.seed).map(Some);
    }
    if let Some(log) = &input.replay_log {
        return Ok(Some(log.clone()));
    }
    let Some(raw) = &input.decoded_replay else {
        return Ok(None);
    };
    decode_ghr1_replay(raw, &input.seed).map(Some)
}

fn read_varint_u32(bytes: &[u8], cursor: &mut usize) -> Result<u32, &'static str> {
    let mut result = 0_u32;
    let mut shift = 0_u32;

    while let Some(&byte) = bytes.get(*cursor) {
        *cursor += 1;
        let low = u32::from(byte & 0x7f);
        result |= low.checked_shl(shift).ok_or("invalid_replay_encoding")?;
        if (byte & 0x80) == 0 {
            return Ok(result);
        }
        shift += 7;
        if shift > 35 {
            return Err("invalid_replay_encoding");
        }
    }
    Err("invalid_replay_encoding")
}

fn decode_zigzag_i32(encoded: u32) -> i32 {
    let shifted = encoded >> 1;
    let sign_mask = (encoded & 1).wrapping_neg();
    let combined = shifted ^ sign_mask;
    i32::from_ne_bytes(combined.to_ne_bytes())
}

/// Decodes the compact `"GHR1"` binary replay envelope emitted by `@gamehub/game-sdk`'s
/// `ReplayRecorder` into a canonical [`ReplayLog`].
fn decode_ghr1_replay(bytes: &[u8], expected_seed: &str) -> Result<ReplayLog, &'static str> {
    if bytes.len() < GHR1_MAGIC.len() + 4 || bytes.get(..4) != Some(GHR1_MAGIC.as_slice()) {
        return Err("invalid_replay_encoding");
    }

    let mut cursor = GHR1_MAGIC.len();
    let version = read_varint_u32(bytes, &mut cursor)?;
    if version != u32::from(REPLAY_FORMAT_VERSION) {
        return Err("unsupported_replay_version");
    }

    let engine_version = read_varint_u32(bytes, &mut cursor)?;
    let seed_len =
        usize::try_from(read_varint_u32(bytes, &mut cursor)?).map_err(|_| "invalid_replay_seed")?;
    let seed_end = cursor.checked_add(seed_len).ok_or("invalid_replay_seed")?;
    let seed_bytes = bytes.get(cursor..seed_end).ok_or("invalid_replay_seed")?;
    let replay_seed = std::str::from_utf8(seed_bytes).map_err(|_| "invalid_replay_seed")?;
    if !replay_seed.is_empty() && replay_seed != expected_seed {
        return Err("replay_seed_mismatch");
    }
    cursor = seed_end;

    let event_count = usize::try_from(read_varint_u32(bytes, &mut cursor)?)
        .map_err(|_| "invalid_replay_encoding")?;
    if event_count > MAX_REPLAY_EVENTS {
        return Err("too_many_replay_events");
    }

    let mut log = ReplayLog::new(engine_version);
    let mut running_tick = 0_u32;

    for _ in 0..event_count {
        let delta_tick = read_varint_u32(bytes, &mut cursor)?;
        running_tick = running_tick
            .checked_add(delta_tick)
            .ok_or("invalid_replay_encoding")?;

        let tagged_action = read_varint_u32(bytes, &mut cursor)?;
        let has_payload = (tagged_action & 1) == 1;
        let action_u32 = tagged_action >> 1;
        let action = u16::try_from(action_u32).map_err(|_| "invalid_replay_encoding")?;

        let value = if has_payload {
            decode_zigzag_i32(read_varint_u32(bytes, &mut cursor)?)
        } else {
            0
        };

        log.push(ReplayEvent {
            tick: running_tick,
            action,
            value,
        })
        .map_err(|_| "too_many_replay_events")?;
    }

    if cursor != bytes.len() {
        return Err("invalid_replay_encoding");
    }

    Ok(log)
}

#[cfg(test)]
mod tests {
    use game_core::ReplayEvent;
    use serde_json::json;
    use snake_engine::{ACTION_FINISH, Direction, ENGINE_VERSION, SnakeEngine, SnakeMode};

    use super::*;
    use crate::core::models_runs::{AnticheatStatus, DeviceType};
    use crate::modules::anticheat::decompress::compress_zstd;
    use crate::modules::anticheat::engine::AnticheatEngine;
    use crate::modules::anticheat::validator::{AnticheatStrategy, ValidatorRegistry};

    fn build_genuine_snake_run(
        mode: SnakeMode,
        seed: &str,
        max_ticks: u32,
    ) -> Result<(u32, ReplayLog), Box<dyn std::error::Error>> {
        let mut engine = SnakeEngine::new(mode, seed);
        let mut log = ReplayLog::new(ENGINE_VERSION);

        while !engine.is_game_over() && engine.tick() < max_ticks {
            if let Some(food) = engine.food() {
                let snapshot = engine.snapshot();
                if let Some(head) = snapshot.snake.first().copied() {
                    let preferred = if head.x < food.x {
                        [
                            Direction::Right,
                            Direction::Up,
                            Direction::Down,
                            Direction::Left,
                        ]
                    } else if head.x > food.x {
                        [
                            Direction::Left,
                            Direction::Up,
                            Direction::Down,
                            Direction::Right,
                        ]
                    } else if head.y < food.y {
                        [
                            Direction::Down,
                            Direction::Right,
                            Direction::Left,
                            Direction::Up,
                        ]
                    } else {
                        [
                            Direction::Up,
                            Direction::Right,
                            Direction::Left,
                            Direction::Down,
                        ]
                    };
                    let mut chosen: Option<Direction> = None;
                    for dir in preferred {
                        if dir == engine.direction().opposite() {
                            continue;
                        }
                        let next_ok = match (mode, dir) {
                            (SnakeMode::Classic, Direction::Up) => head.y > 0,
                            (SnakeMode::Classic, Direction::Down) => head.y + 1 < snapshot.height,
                            (SnakeMode::Classic, Direction::Left) => head.x > 0,
                            (SnakeMode::Classic, Direction::Right) => head.x + 1 < snapshot.width,
                            (SnakeMode::Wrap, _) => true,
                        };
                        if next_ok {
                            chosen = Some(dir);
                            break;
                        }
                    }
                    if let Some(candidate) = chosen
                        && candidate != engine.direction()
                        && engine.queue_direction(candidate)
                    {
                        log.push(ReplayEvent {
                            tick: engine.tick(),
                            action: candidate.as_action_code(),
                            value: 0,
                        })?;
                    }
                }
            }
            engine.step_tick();
        }

        log.push(ReplayEvent {
            tick: engine.tick(),
            action: ACTION_FINISH,
            value: 0,
        })?;

        Ok((engine.score(), log))
    }

    fn make_validation_input(mode_id: &str, seed: &str, claimed_score: i64) -> ValidationInput {
        ValidationInput {
            game_slug: "snake".to_owned(),
            mode_id: mode_id.to_owned(),
            engine_version: 1,
            seed: seed.to_owned(),
            claimed_score,
            duration_ms: 12_500,
            is_daily: false,
            device_type: DeviceType::Desktop,
            strategy: AnticheatStrategy::DeterministicReplay,
            metadata: json!({}),
            decoded_replay: None,
            replay_log: None,
            game_config: json!({
                "anticheat": {
                    "strategy": "deterministic_replay"
                }
            }),
        }
    }

    #[test]
    fn snake_validator_is_registered_via_inventory() {
        let registry = ValidatorRegistry::from_inventory();
        assert!(registry.has_custom_validator("snake"));
        assert_eq!(registry.resolve("snake").slug(), "snake");
    }

    #[tokio::test]
    async fn verifies_genuine_snake_replay_via_anticheat_engine()
    -> Result<(), Box<dyn std::error::Error>> {
        let seed = "snake-anticheat-genuine-classic";
        let (score, log) = build_genuine_snake_run(SnakeMode::Classic, seed, 300)?;
        assert!(score >= 10, "expected positive snake score, got {score}");

        let raw = log.encode_postcard()?;
        let compressed = compress_zstd(&raw, 3)?;

        let engine = AnticheatEngine::new();
        let verdict = engine
            .verify_submission(
                make_validation_input("classic", seed, i64::from(score)),
                Some(compressed),
            )
            .await?;

        assert_eq!(verdict.status, AnticheatStatus::Verified);
        assert_eq!(verdict.computed_score, Some(i64::from(score)));
        assert_eq!(verdict.reason, None);
        Ok(())
    }

    #[tokio::test]
    async fn rejects_spoofed_snake_score() -> Result<(), Box<dyn std::error::Error>> {
        let seed = "snake-anticheat-spoof";
        let (score, log) = build_genuine_snake_run(SnakeMode::Wrap, seed, 200)?;

        let raw = log.encode_postcard()?;
        let compressed = compress_zstd(&raw, 3)?;

        let engine = AnticheatEngine::new();
        let verdict = engine
            .verify_submission(
                make_validation_input("wrap", seed, i64::from(score) + 500),
                Some(compressed),
            )
            .await?;

        assert_eq!(verdict.status, AnticheatStatus::Rejected);
        assert!(
            verdict
                .reason
                .as_deref()
                .is_some_and(|r| r.starts_with("score_mismatch:"))
        );
        Ok(())
    }

    #[tokio::test]
    async fn rejects_mismatched_seed_replay() -> Result<(), Box<dyn std::error::Error>> {
        let (score, log) = build_genuine_snake_run(SnakeMode::Classic, "seed-alpha-real", 300)?;
        assert!(score >= 10);

        let raw = log.encode_postcard()?;
        let compressed = compress_zstd(&raw, 3)?;

        let engine = AnticheatEngine::new();
        let verdict = engine
            .verify_submission(
                make_validation_input("classic", "seed-beta-tampered", i64::from(score)),
                Some(compressed),
            )
            .await?;

        assert_eq!(verdict.status, AnticheatStatus::Rejected);
        Ok(())
    }

    #[tokio::test]
    async fn rejects_corrupted_replay_and_missing_replay_for_positive_score()
    -> Result<(), Box<dyn std::error::Error>> {
        let engine = AnticheatEngine::new();

        let corrupted_compressed = compress_zstd(b"not-a-valid-replay", 3)?;
        let corrupted = engine
            .verify_submission(
                make_validation_input("classic", "seed-corrupt", 50),
                Some(corrupted_compressed),
            )
            .await?;
        assert_eq!(corrupted.status, AnticheatStatus::Rejected);
        assert_eq!(corrupted.reason.as_deref(), Some("invalid_replay_encoding"));

        let missing = engine
            .verify_submission(make_validation_input("classic", "seed-missing", 50), None)
            .await?;
        assert_eq!(missing.status, AnticheatStatus::Rejected);
        assert_eq!(missing.reason.as_deref(), Some("missing_replay_blob"));
        Ok(())
    }

    fn build_genuine_2048_run(
        mode: Mode2048,
        seed: &str,
        max_moves: u32,
    ) -> Result<(u32, ReplayLog), Box<dyn std::error::Error>> {
        use game_2048_engine::{
            ACTION_FINISH as FINISH_2048, ENGINE_VERSION as EV_2048, Engine2048, MoveDirection,
        };

        let mut engine = Engine2048::new(mode, seed);
        let mut log = ReplayLog::new(EV_2048);
        let order = [
            MoveDirection::Left,
            MoveDirection::Down,
            MoveDirection::Right,
            MoveDirection::Up,
        ];

        for step in 0..max_moves {
            if engine.is_game_over() {
                break;
            }
            let start_idx = (step as usize) % order.len();
            for offset in 0..order.len() {
                let dir = order
                    .get((start_idx + offset) % order.len())
                    .copied()
                    .unwrap_or(MoveDirection::Left);
                if engine.apply_move(dir) {
                    log.push(ReplayEvent {
                        tick: engine.moves(),
                        action: dir.as_action_code(),
                        value: 0,
                    })?;
                    break;
                }
            }
        }

        log.push(ReplayEvent {
            tick: engine.moves(),
            action: FINISH_2048,
            value: 0,
        })?;

        Ok((engine.score(), log))
    }

    fn write_varint_u32(out: &mut Vec<u8>, mut value: u32) {
        while value >= 0x80 {
            out.push(((value & 0x7f) as u8) | 0x80);
            value >>= 7;
        }
        out.push((value & 0x7f) as u8);
    }

    fn encode_ghr1_replay_for_test(seed: &str, log: &ReplayLog) -> Vec<u8> {
        let mut out = Vec::with_capacity(64 + log.events.len() * 4);
        out.extend_from_slice(GHR1_MAGIC);
        write_varint_u32(&mut out, u32::from(REPLAY_FORMAT_VERSION));
        write_varint_u32(&mut out, log.engine_version);
        write_varint_u32(&mut out, u32::try_from(seed.len()).unwrap_or(0));
        out.extend_from_slice(seed.as_bytes());
        write_varint_u32(&mut out, u32::try_from(log.events.len()).unwrap_or(0));

        let mut prev_tick = 0_u32;
        for event in &log.events {
            let delta = event.tick.saturating_sub(prev_tick);
            prev_tick = event.tick;
            write_varint_u32(&mut out, delta);
            let has_payload = u32::from(event.value != 0);
            let tagged = (u32::from(event.action) << 1) | has_payload;
            write_varint_u32(&mut out, tagged);
            if event.value != 0 {
                let zigzag = ((event.value << 1) ^ (event.value >> 31)).cast_unsigned();
                write_varint_u32(&mut out, zigzag);
            }
        }
        out
    }

    fn make_2048_validation_input(
        mode_id: &str,
        seed: &str,
        claimed_score: i64,
    ) -> ValidationInput {
        ValidationInput {
            game_slug: "2048".to_owned(),
            mode_id: mode_id.to_owned(),
            engine_version: 1,
            seed: seed.to_owned(),
            claimed_score,
            duration_ms: 15_000,
            is_daily: false,
            device_type: DeviceType::Desktop,
            strategy: AnticheatStrategy::DeterministicReplay,
            metadata: json!({}),
            decoded_replay: None,
            replay_log: None,
            game_config: json!({
                "anticheat": {
                    "strategy": "deterministic_replay"
                }
            }),
        }
    }

    #[test]
    fn game_2048_validator_is_registered_via_inventory() {
        let registry = ValidatorRegistry::from_inventory();
        assert!(registry.has_custom_validator("2048"));
        assert_eq!(registry.resolve("2048").slug(), "2048");
    }

    #[tokio::test]
    async fn verifies_genuine_2048_replays_for_classic_postcard_and_big_ghr1()
    -> Result<(), Box<dyn std::error::Error>> {
        let engine = AnticheatEngine::new();

        // 4x4 classic via postcard ReplayLog
        let classic_seed = "2048-anticheat-classic-v1";
        let (classic_score, classic_log) =
            build_genuine_2048_run(Mode2048::Classic4x4, classic_seed, 60)?;
        assert!(classic_score > 0, "expected positive 4x4 score");
        let classic_compressed = compress_zstd(&classic_log.encode_postcard()?, 3)?;

        let classic_verdict = engine
            .verify_submission(
                make_2048_validation_input("classic", classic_seed, i64::from(classic_score)),
                Some(classic_compressed),
            )
            .await?;
        assert_eq!(classic_verdict.status, AnticheatStatus::Verified);
        assert_eq!(
            classic_verdict.computed_score,
            Some(i64::from(classic_score))
        );
        assert_eq!(classic_verdict.reason, None);

        // 5x5 big via SDK "GHR1" binary replay envelope
        let big_seed = "2048-anticheat-big-v1";
        let (big_score, big_log) = build_genuine_2048_run(Mode2048::Big5x5, big_seed, 80)?;
        assert!(big_score > 0, "expected positive 5x5 score");
        let ghr1_raw = encode_ghr1_replay_for_test(big_seed, &big_log);
        let big_compressed = compress_zstd(&ghr1_raw, 3)?;

        let big_verdict = engine
            .verify_submission(
                make_2048_validation_input("big", big_seed, i64::from(big_score)),
                Some(big_compressed),
            )
            .await?;
        assert_eq!(big_verdict.status, AnticheatStatus::Verified);
        assert_eq!(big_verdict.computed_score, Some(i64::from(big_score)));
        assert_eq!(big_verdict.reason, None);
        Ok(())
    }

    #[tokio::test]
    async fn rejects_spoofed_score_tampered_seed_and_missing_replay_for_2048()
    -> Result<(), Box<dyn std::error::Error>> {
        let engine = AnticheatEngine::new();
        let seed = "2048-anticheat-reject-cases";
        let (score, log) = build_genuine_2048_run(Mode2048::Classic4x4, seed, 40)?;
        assert!(score > 0);
        let compressed = compress_zstd(&log.encode_postcard()?, 3)?;

        // Spoofed score
        let spoofed = engine
            .verify_submission(
                make_2048_validation_input("classic", seed, i64::from(score) + 2048),
                Some(compressed.clone()),
            )
            .await?;
        assert_eq!(spoofed.status, AnticheatStatus::Rejected);
        assert!(
            spoofed
                .reason
                .as_deref()
                .is_some_and(|r| r.starts_with("score_mismatch:"))
        );

        // Tampered seed
        let tampered_seed = engine
            .verify_submission(
                make_2048_validation_input("classic", "2048-different-seed", i64::from(score)),
                Some(compressed),
            )
            .await?;
        assert_eq!(tampered_seed.status, AnticheatStatus::Rejected);

        // Tampered seed inside GHR1 header
        let ghr1_wrong_seed =
            compress_zstd(&encode_ghr1_replay_for_test("wrong-header-seed", &log), 3)?;
        let header_mismatch = engine
            .verify_submission(
                make_2048_validation_input("classic", seed, i64::from(score)),
                Some(ghr1_wrong_seed),
            )
            .await?;
        assert_eq!(header_mismatch.status, AnticheatStatus::Rejected);
        assert_eq!(
            header_mismatch.reason.as_deref(),
            Some("replay_seed_mismatch")
        );

        // Missing replay with positive score
        let missing = engine
            .verify_submission(make_2048_validation_input("classic", seed, 128), None)
            .await?;
        assert_eq!(missing.status, AnticheatStatus::Rejected);
        assert_eq!(missing.reason.as_deref(), Some("missing_replay_blob"));
        Ok(())
    }

    fn score_tetris_board(board: &[u8], width: usize, height: usize) -> i32 {
        let mut heights = vec![0_i32; width];
        let mut holes = 0_i32;
        for (col, col_height) in heights.iter_mut().enumerate().take(width) {
            let mut seen_block = false;
            for row in 0..height {
                let filled = board.get(row * width + col).copied().unwrap_or(0) != 0;
                if filled {
                    if !seen_block {
                        *col_height = i32::try_from(height - row).unwrap_or(0);
                        seen_block = true;
                    }
                } else if seen_block {
                    holes += 1;
                }
            }
        }
        let aggregate_height: i32 = heights.iter().sum();
        let mut bumpiness = 0_i32;
        for col in 0..width.saturating_sub(1) {
            bumpiness += (heights[col] - heights[col + 1]).abs();
        }
        -aggregate_height * 5 - holes * 36 - bumpiness * 2
    }

    fn build_genuine_tetris_run(
        mode: TetrisMode,
        seed: &str,
        max_pieces: u32,
    ) -> Result<(u32, u32, bool, ReplayLog), Box<dyn std::error::Error>> {
        use game_tetris_engine::{
            ACTION_FINISH as FINISH_TETRIS, BOARD_WIDTH, ENGINE_VERSION as EV_TETRIS, TetrisAction,
            TetrisEngine, VISIBLE_HEIGHT,
        };

        let mut engine = TetrisEngine::new(mode, seed);
        let mut log = ReplayLog::new(EV_TETRIS);

        for _ in 0..max_pieces {
            if engine.is_game_over() {
                break;
            }
            engine.step_tick();
            if engine.is_game_over() {
                break;
            }

            let mut best_eval = i32::MIN;
            let mut best_plan: Vec<TetrisAction> = vec![TetrisAction::HardDrop];

            for rot in 0..4_u8 {
                for shift in -5..=5_i32 {
                    let mut sim = engine.clone();
                    let mut plan = Vec::with_capacity(10);
                    for _ in 0..rot {
                        if sim.apply_action(TetrisAction::RotateCw) {
                            plan.push(TetrisAction::RotateCw);
                        }
                    }
                    if shift < 0 {
                        for _ in 0..shift.unsigned_abs() {
                            if sim.apply_action(TetrisAction::MoveLeft) {
                                plan.push(TetrisAction::MoveLeft);
                            }
                        }
                    } else {
                        for _ in 0..shift {
                            if sim.apply_action(TetrisAction::MoveRight) {
                                plan.push(TetrisAction::MoveRight);
                            }
                        }
                    }
                    let lines_before = sim.lines();
                    sim.apply_action(TetrisAction::HardDrop);
                    plan.push(TetrisAction::HardDrop);
                    let cleared = sim.lines().saturating_sub(lines_before).cast_signed();
                    let snap = sim.snapshot();
                    let eval = score_tetris_board(&snap.board, BOARD_WIDTH, VISIBLE_HEIGHT)
                        + cleared * 76
                        - if sim.is_game_over() && snap.lines < 40 {
                            10_000
                        } else {
                            0
                        };
                    if eval > best_eval {
                        best_eval = eval;
                        best_plan = plan;
                    }
                }
            }

            for action in best_plan {
                if engine.is_game_over() {
                    break;
                }
                engine.apply_action(action);
                log.push(ReplayEvent {
                    tick: engine.tick(),
                    action: action.as_action_code(),
                    value: 0,
                })?;
            }
        }

        log.push(ReplayEvent {
            tick: engine.tick(),
            action: FINISH_TETRIS,
            value: 0,
        })?;

        let sprint_completed =
            engine.lines() >= game_tetris_engine::SPRINT_TARGET_LINES && engine.is_game_over();
        Ok((engine.score(), engine.elapsed_ms(), sprint_completed, log))
    }

    fn make_tetris_validation_input(
        mode_id: &str,
        seed: &str,
        claimed_score: i64,
    ) -> ValidationInput {
        ValidationInput {
            game_slug: "tetris".to_owned(),
            mode_id: mode_id.to_owned(),
            engine_version: 1,
            seed: seed.to_owned(),
            claimed_score,
            duration_ms: 25_000,
            is_daily: false,
            device_type: DeviceType::Desktop,
            strategy: AnticheatStrategy::DeterministicReplay,
            metadata: json!({}),
            decoded_replay: None,
            replay_log: None,
            game_config: json!({
                "anticheat": {
                    "strategy": "deterministic_replay"
                }
            }),
        }
    }

    #[test]
    fn tetris_validator_is_registered_via_inventory() {
        let registry = ValidatorRegistry::from_inventory();
        assert!(registry.has_custom_validator("tetris"));
        assert_eq!(registry.resolve("tetris").slug(), "tetris");
    }

    #[tokio::test]
    async fn verifies_genuine_tetris_marathon_postcard_and_sprint_ghr1_replays()
    -> Result<(), Box<dyn std::error::Error>> {
        let engine = AnticheatEngine::new();

        // Marathon via postcard ReplayLog
        let marathon_seed = "tetris-anticheat-marathon-v1";
        let (marathon_score, _, _, marathon_log) =
            build_genuine_tetris_run(TetrisMode::Marathon, marathon_seed, 30)?;
        assert!(marathon_score > 0, "expected positive marathon score");
        let marathon_compressed = compress_zstd(&marathon_log.encode_postcard()?, 3)?;

        let marathon_verdict = engine
            .verify_submission(
                make_tetris_validation_input("marathon", marathon_seed, i64::from(marathon_score)),
                Some(marathon_compressed),
            )
            .await?;
        assert_eq!(marathon_verdict.status, AnticheatStatus::Verified);
        assert_eq!(
            marathon_verdict.computed_score,
            Some(i64::from(marathon_score))
        );
        assert_eq!(marathon_verdict.reason, None);

        // Sprint 40 via SDK "GHR1" binary replay envelope
        let sprint_seed = "tetris-anticheat-sprint-v1";
        let (_, sprint_elapsed_ms, sprint_completed, sprint_log) =
            build_genuine_tetris_run(TetrisMode::Sprint, sprint_seed, 160)?;
        assert!(sprint_completed, "expected heuristic run to clear 40 lines");
        assert!(sprint_elapsed_ms > 0);
        let sprint_ghr1 = encode_ghr1_replay_for_test(sprint_seed, &sprint_log);
        let sprint_compressed = compress_zstd(&sprint_ghr1, 3)?;

        let sprint_verdict = engine
            .verify_submission(
                make_tetris_validation_input("sprint", sprint_seed, i64::from(sprint_elapsed_ms)),
                Some(sprint_compressed),
            )
            .await?;
        assert_eq!(
            sprint_verdict.status,
            AnticheatStatus::Verified,
            "sprint_verdict rejected: {:?}",
            sprint_verdict.reason
        );
        assert_eq!(
            sprint_verdict.computed_score,
            Some(i64::from(sprint_elapsed_ms))
        );
        assert_eq!(sprint_verdict.reason, None);
        Ok(())
    }

    #[tokio::test]
    async fn rejects_spoofed_tetris_score_time_seed_and_incomplete_sprint()
    -> Result<(), Box<dyn std::error::Error>> {
        let engine = AnticheatEngine::new();

        // Spoofed marathon score + tampered seed
        let seed = "tetris-anticheat-reject-v1";
        let (score, _, _, log) = build_genuine_tetris_run(TetrisMode::Marathon, seed, 25)?;
        assert!(score > 0);
        let compressed = compress_zstd(&log.encode_postcard()?, 3)?;

        let spoofed_score = engine
            .verify_submission(
                make_tetris_validation_input("marathon", seed, i64::from(score) + 10_000),
                Some(compressed.clone()),
            )
            .await?;
        assert_eq!(spoofed_score.status, AnticheatStatus::Rejected);
        assert!(
            spoofed_score
                .reason
                .as_deref()
                .is_some_and(|r| r.starts_with("score_mismatch:"))
        );

        let wrong_seed = engine
            .verify_submission(
                make_tetris_validation_input("marathon", "tetris-tampered-seed", i64::from(score)),
                Some(compressed),
            )
            .await?;
        assert_eq!(wrong_seed.status, AnticheatStatus::Rejected);

        // Incomplete sprint run (only 10 pieces -> < 40 lines)
        let incomplete_seed = "tetris-sprint-incomplete";
        let (_, incomplete_ms, completed, incomplete_log) =
            build_genuine_tetris_run(TetrisMode::Sprint, incomplete_seed, 10)?;
        assert!(!completed);
        let incomplete_compressed = compress_zstd(&incomplete_log.encode_postcard()?, 3)?;
        let incomplete_verdict = engine
            .verify_submission(
                make_tetris_validation_input("sprint", incomplete_seed, i64::from(incomplete_ms)),
                Some(incomplete_compressed),
            )
            .await?;
        assert_eq!(incomplete_verdict.status, AnticheatStatus::Rejected);
        assert_eq!(
            incomplete_verdict.reason.as_deref(),
            Some("sprint_not_completed")
        );

        // Spoofed sprint time (claiming faster time than actual replay)
        let sprint_seed = "tetris-sprint-spoof-time";
        let (_, actual_ms, sprint_ok, sprint_log) =
            build_genuine_tetris_run(TetrisMode::Sprint, sprint_seed, 160)?;
        assert!(sprint_ok);
        let sprint_compressed = compress_zstd(&sprint_log.encode_postcard()?, 3)?;
        let spoofed_time = engine
            .verify_submission(
                make_tetris_validation_input("sprint", sprint_seed, i64::from(actual_ms) - 500),
                Some(sprint_compressed),
            )
            .await?;
        assert_eq!(spoofed_time.status, AnticheatStatus::Rejected);
        assert!(
            spoofed_time
                .reason
                .as_deref()
                .is_some_and(|r| r.starts_with("score_mismatch:"))
        );
        Ok(())
    }
}
