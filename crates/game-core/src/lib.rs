//! Core shared primitives for `GameHub` v2 game engines, server validators, and WASM builds.

pub mod error;
pub mod rating;
pub mod replay;
pub mod rng;
pub mod room;
#[cfg(feature = "wasm")]
pub mod wasm;

pub use error::GameCoreError;
pub use rating::{
    DEFAULT_RATING, DEFAULT_RD, DEFAULT_TAU, DEFAULT_VOLATILITY, Glicko2Config, Glicko2Rating,
    MatchOutcomeScore, RatingStrategyKind, update_1v1, update_ffa, update_rating_period,
};
pub use replay::{MAX_REPLAY_DECODED_BYTES, MAX_REPLAY_EVENTS, ReplayEvent, ReplayLog};
pub use rng::DeterministicRng;
pub use room::{
    MatchOutcome, ParticipantOutcome, RoomGameHandler, RoomPhase, RoomTransition, SeatInfo,
};

/// Exports TypeScript declarations for all `game-core` types into `out_dir`.
///
/// Intended to be called from the dedicated `just codegen` step rather than
/// parallel `cargo nextest` runs.
#[cfg(feature = "ts")]
pub fn export_ts_bindings(out_dir: &std::path::Path) -> Result<(), ts_rs::ExportError> {
    use ts_rs::{Config, TS};

    let config = Config::default().with_out_dir(out_dir);
    ReplayEvent::export_all(&config)?;
    ReplayLog::export_all(&config)?;
    Glicko2Rating::export_all(&config)?;
    Glicko2Config::export_all(&config)?;
    MatchOutcomeScore::export_all(&config)?;
    RatingStrategyKind::export_all(&config)?;
    RoomPhase::export_all(&config)?;
    SeatInfo::export_all(&config)?;
    ParticipantOutcome::export_all(&config)?;
    MatchOutcome::export_all(&config)?;
    RoomTransition::export_all(&config)?;
    Ok(())
}

#[cfg(all(test, feature = "ts"))]
mod ts_tests {
    use super::*;
    use ts_rs::{Config, TS};

    #[test]
    fn exports_valid_typescript_declarations() -> Result<(), Box<dyn std::error::Error>> {
        let cfg = Config::default();

        let rating_ts = RatingStrategyKind::export_to_string(&cfg)?;
        assert!(rating_ts.contains("glicko2_1v1"));
        assert!(rating_ts.contains("glicko2_ffa"));
        assert!(rating_ts.contains("openskill_team"));
        assert!(rating_ts.contains("seasonal_points"));

        let phase_ts = RoomPhase::export_to_string(&cfg)?;
        assert!(phase_ts.contains("\"lobby\""));
        assert!(phase_ts.contains("\"finished\""));

        let transition_ts = RoomTransition::export_to_string(&cfg)?;
        assert!(transition_ts.contains("match_finished"));

        let replay_ts = ReplayLog::export_to_string(&cfg)?;
        assert!(replay_ts.contains("ReplayEvent"));

        let out_dir =
            std::env::temp_dir().join(format!("game_core_ts_export_test_{}", std::process::id()));
        if out_dir.exists() {
            std::fs::remove_dir_all(&out_dir)?;
        }
        export_ts_bindings(&out_dir)?;
        assert!(out_dir.join("ReplayLog.ts").exists());
        assert!(out_dir.join("Glicko2Rating.ts").exists());
        assert!(out_dir.join("RoomPhase.ts").exists());
        assert!(out_dir.join("MatchOutcome.ts").exists());
        assert!(out_dir.join("RoomTransition.ts").exists());
        std::fs::remove_dir_all(&out_dir)?;
        Ok(())
    }
}
