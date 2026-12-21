use thiserror::Error;

/// Unified error type shared by `game-core`, WASM game engines, and server validators.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum GameCoreError {
    /// Decoded or encoded replay payload exceeds the maximum permitted byte size.
    #[error("replay payload size {size} bytes exceeds limit of {max} bytes")]
    ReplayTooLarge { size: usize, max: usize },

    /// Replay log contains more events than the maximum permitted count.
    #[error("replay event count {count} exceeds limit of {max} events")]
    TooManyReplayEvents { count: usize, max: usize },

    /// Failed to serialize a replay log to postcard bytes.
    #[error("failed to encode replay log: {0}")]
    ReplayEncode(String),

    /// Failed to deserialize a replay log from postcard bytes.
    #[error("failed to decode replay log: {0}")]
    ReplayDecode(String),

    /// Attempted to sample a random number from an empty or invalid range.
    #[error("invalid random range: start {start} must be strictly less than end {end}")]
    InvalidRange { start: u64, end: u64 },

    /// Invalid input parameter supplied to the rating engine.
    #[error("invalid rating input: {0}")]
    InvalidRatingInput(String),

    /// Invalid room configuration or seat list.
    #[error("invalid room configuration: {0}")]
    InvalidRoomConfig(String),

    /// Illegal or out-of-turn action submitted to a room game handler.
    #[error("invalid game action: {0}")]
    InvalidAction(String),

    /// Action or lookup referenced a seat index outside the match bounds.
    #[error("invalid seat index: {seat}")]
    InvalidSeat { seat: usize },

    /// Action or timeout occurred in an unexpected room phase.
    #[error("invalid room phase: expected {expected}, got {actual}")]
    InvalidPhase {
        expected: &'static str,
        actual: String,
    },

    /// Serialization or deserialization failure for game state/config.
    #[error("serialization error: {0}")]
    Serialization(String),

    /// Unexpected internal invariant violation.
    #[error("internal game-core error: {0}")]
    Internal(String),
}
