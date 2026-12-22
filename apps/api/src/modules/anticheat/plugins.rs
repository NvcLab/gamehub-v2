use std::sync::Arc;

use game_core::replay::REPLAY_FORMAT_VERSION;
use game_core::{MAX_REPLAY_EVENTS, ReplayEvent, ReplayLog};
use snake_engine::SnakeMode;

use crate::modules::anticheat::validator::{
    GameValidator, ValidationInput, ValidationVerdict, ValidatorRegistration,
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

fn resolve_replay_log(input: &ValidationInput) -> Result<Option<ReplayLog>, &'static str> {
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
}
