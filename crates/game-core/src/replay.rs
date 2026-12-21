use serde::{Deserialize, Serialize};

use crate::error::GameCoreError;

/// Maximum decoded replay payload size in bytes (128 KiB, decompression bomb guard).
pub const MAX_REPLAY_DECODED_BYTES: usize = 128 * 1024;

/// Maximum number of input events permitted in a single replay log.
pub const MAX_REPLAY_EVENTS: usize = 100_000;

/// Current binary replay format schema version.
pub const REPLAY_FORMAT_VERSION: u16 = 1;

/// Single deterministic input event recorded during a game run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ReplayEvent {
    /// Logical tick or elapsed milliseconds from run start.
    pub tick: u32,
    /// Compact game-specific action opcode.
    pub action: u16,
    /// Optional game-specific scalar payload (direction, column, flags, etc.).
    pub value: i32,
}

/// Compact `postcard`-serializable replay log shared by browser WASM and server validators.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ReplayLog {
    /// Replay container schema version.
    pub version: u16,
    /// Engine version of the game that produced this replay.
    pub engine_version: u32,
    /// Chronological list of input events.
    pub events: Vec<ReplayEvent>,
}

impl ReplayLog {
    /// Creates an empty replay log for the given game `engine_version`.
    pub fn new(engine_version: u32) -> Self {
        Self {
            version: REPLAY_FORMAT_VERSION,
            engine_version,
            events: Vec::new(),
        }
    }

    /// Appends an event while enforcing [`MAX_REPLAY_EVENTS`].
    pub fn push(&mut self, event: ReplayEvent) -> Result<(), GameCoreError> {
        if self.events.len() >= MAX_REPLAY_EVENTS {
            return Err(GameCoreError::TooManyReplayEvents {
                count: self.events.len() + 1,
                max: MAX_REPLAY_EVENTS,
            });
        }
        self.events.push(event);
        Ok(())
    }

    /// Encodes the replay log into `postcard` bytes while enforcing default size and event limits.
    pub fn encode_postcard(&self) -> Result<Vec<u8>, GameCoreError> {
        self.encode_postcard_with_limits(MAX_REPLAY_DECODED_BYTES, MAX_REPLAY_EVENTS)
    }

    /// Encodes the replay log into `postcard` bytes with explicit byte and event caps.
    pub fn encode_postcard_with_limits(
        &self,
        max_bytes: usize,
        max_events: usize,
    ) -> Result<Vec<u8>, GameCoreError> {
        if self.events.len() > max_events {
            return Err(GameCoreError::TooManyReplayEvents {
                count: self.events.len(),
                max: max_events,
            });
        }

        let bytes = postcard::to_allocvec(self)
            .map_err(|err| GameCoreError::ReplayEncode(err.to_string()))?;

        if bytes.len() > max_bytes {
            return Err(GameCoreError::ReplayTooLarge {
                size: bytes.len(),
                max: max_bytes,
            });
        }

        Ok(bytes)
    }

    /// Decodes a `postcard` replay log while enforcing [`MAX_REPLAY_DECODED_BYTES`] and [`MAX_REPLAY_EVENTS`].
    pub fn decode_postcard(bytes: &[u8]) -> Result<Self, GameCoreError> {
        Self::decode_postcard_with_limits(bytes, MAX_REPLAY_DECODED_BYTES, MAX_REPLAY_EVENTS)
    }

    /// Decodes a `postcard` replay log with explicit byte and event caps.
    pub fn decode_postcard_with_limits(
        bytes: &[u8],
        max_bytes: usize,
        max_events: usize,
    ) -> Result<Self, GameCoreError> {
        if bytes.len() > max_bytes {
            return Err(GameCoreError::ReplayTooLarge {
                size: bytes.len(),
                max: max_bytes,
            });
        }

        let log: Self = postcard::from_bytes(bytes)
            .map_err(|err| GameCoreError::ReplayDecode(err.to_string()))?;

        if log.events.len() > max_events {
            return Err(GameCoreError::TooManyReplayEvents {
                count: log.events.len(),
                max: max_events,
            });
        }

        Ok(log)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn postcard_round_trip_preserves_replay() -> Result<(), Box<dyn std::error::Error>> {
        let mut log = ReplayLog::new(2);
        log.push(ReplayEvent {
            tick: 0,
            action: 1,
            value: -1,
        })?;
        log.push(ReplayEvent {
            tick: 120,
            action: 4,
            value: 42,
        })?;

        let encoded = log.encode_postcard()?;
        let decoded = ReplayLog::decode_postcard(&encoded)?;
        assert_eq!(decoded, log);
        Ok(())
    }

    #[test]
    fn decode_rejects_payload_exceeding_byte_limit() {
        let oversized = vec![0_u8; MAX_REPLAY_DECODED_BYTES + 1];
        let result = ReplayLog::decode_postcard(&oversized);
        assert_eq!(
            result,
            Err(GameCoreError::ReplayTooLarge {
                size: MAX_REPLAY_DECODED_BYTES + 1,
                max: MAX_REPLAY_DECODED_BYTES,
            })
        );
    }

    #[test]
    fn encode_rejects_payload_exceeding_byte_limit() {
        let mut log = ReplayLog::new(1);
        log.events = (0..35_000_u32)
            .map(|tick| ReplayEvent {
                tick: tick * 1000,
                action: 500,
                value: 1_000_000,
            })
            .collect();

        let result = log.encode_postcard();
        assert!(matches!(
            result,
            Err(GameCoreError::ReplayTooLarge {
                max: MAX_REPLAY_DECODED_BYTES,
                ..
            })
        ));
    }

    #[test]
    fn event_limit_is_enforced_on_push_encode_and_decode() -> Result<(), Box<dyn std::error::Error>>
    {
        let mut log = ReplayLog::new(1);
        log.events = vec![
            ReplayEvent {
                tick: 1,
                action: 1,
                value: 0,
            };
            MAX_REPLAY_EVENTS
        ];

        assert_eq!(
            log.push(ReplayEvent {
                tick: 2,
                action: 1,
                value: 0,
            }),
            Err(GameCoreError::TooManyReplayEvents {
                count: MAX_REPLAY_EVENTS + 1,
                max: MAX_REPLAY_EVENTS,
            })
        );

        log.events.push(ReplayEvent {
            tick: 2,
            action: 1,
            value: 0,
        });
        assert_eq!(
            log.encode_postcard(),
            Err(GameCoreError::TooManyReplayEvents {
                count: MAX_REPLAY_EVENTS + 1,
                max: MAX_REPLAY_EVENTS,
            })
        );

        let small_log = ReplayLog {
            version: REPLAY_FORMAT_VERSION,
            engine_version: 1,
            events: vec![
                ReplayEvent {
                    tick: 1,
                    action: 1,
                    value: 0,
                };
                5
            ],
        };
        let bytes = small_log.encode_postcard()?;
        assert_eq!(
            ReplayLog::decode_postcard_with_limits(&bytes, MAX_REPLAY_DECODED_BYTES, 4),
            Err(GameCoreError::TooManyReplayEvents { count: 5, max: 4 })
        );
        Ok(())
    }

    #[test]
    fn decode_rejects_corrupted_bytes() {
        let corrupted = [0xFF_u8, 0xFF, 0xFF, 0xFF];
        let result = ReplayLog::decode_postcard(&corrupted);
        assert!(matches!(result, Err(GameCoreError::ReplayDecode(_))));
    }
}
