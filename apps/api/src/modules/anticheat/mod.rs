pub mod decompress;
pub mod engine;
pub mod plugins;
pub mod validator;

pub use decompress::{MAX_DECODED_REPLAY_BYTES, compress_zstd, decompress_zstd_bounded};
pub use engine::{AnticheatEngine, DEFAULT_MAX_CONCURRENT_VALIDATIONS};
pub use plugins::SnakeValidator;
pub use validator::{
    AnticheatStrategy, DefaultHeuristicValidator, GameValidator, ValidationInput,
    ValidationVerdict, ValidatorRegistration, ValidatorRegistry,
};
