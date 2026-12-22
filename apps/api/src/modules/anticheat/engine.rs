use std::sync::Arc;

use game_core::ReplayLog;
use tokio::sync::Semaphore;

use crate::core::error::AppError;
use crate::modules::anticheat::decompress::{MAX_DECODED_REPLAY_BYTES, decompress_zstd_bounded};
use crate::modules::anticheat::validator::{ValidationInput, ValidationVerdict, ValidatorRegistry};

/// Raw binary magic header emitted by `@gamehub/game-sdk`'s `ReplayRecorder` (`"GHR1"`).
const GHR1_MAGIC: &[u8; 4] = b"GHR1";

/// Default maximum concurrent CPU-bound replay validations.
pub const DEFAULT_MAX_CONCURRENT_VALIDATIONS: usize = 4;

/// Concurrency-bounded anti-cheat execution engine.
///
/// All CPU-intensive work (`zstd` decompression, `postcard` decoding, and deterministic replay
/// simulation) runs on `tokio::task::spawn_blocking` gated by a global [`Semaphore`], ensuring
/// replay verification never starves the async HTTP/WebSocket runtime.
#[derive(Clone)]
pub struct AnticheatEngine {
    registry: Arc<ValidatorRegistry>,
    semaphore: Arc<Semaphore>,
}

impl AnticheatEngine {
    /// Builds an [`AnticheatEngine`] from `inventory`-discovered validators with default concurrency.
    pub fn new() -> Self {
        let concurrency = std::thread::available_parallelism()
            .map_or(DEFAULT_MAX_CONCURRENT_VALIDATIONS, |n| n.get().clamp(1, 8));
        Self::with_registry_and_concurrency(ValidatorRegistry::from_inventory(), concurrency)
    }

    /// Builds an [`AnticheatEngine`] with a custom [`ValidatorRegistry`] and concurrency bound.
    pub fn with_registry_and_concurrency(
        registry: ValidatorRegistry,
        max_concurrent: usize,
    ) -> Self {
        Self {
            registry: Arc::new(registry),
            semaphore: Arc::new(Semaphore::new(max_concurrent.max(1))),
        }
    }

    /// Returns a reference to the underlying [`ValidatorRegistry`].
    pub fn registry(&self) -> &ValidatorRegistry {
        &self.registry
    }

    /// Runs bounded `zstd` decompression (if compressed replay bytes are supplied), `postcard`
    /// decoding, and per-game validation inside `spawn_blocking` under the concurrency semaphore.
    pub async fn verify_submission(
        &self,
        mut input: ValidationInput,
        compressed_replay: Option<Vec<u8>>,
    ) -> Result<ValidationVerdict, AppError> {
        let permit = Arc::clone(&self.semaphore)
            .acquire_owned()
            .await
            .map_err(|_| AppError::service_unavailable("Anti-cheat engine is shutting down"))?;

        let validator = self.registry.resolve(&input.game_slug);

        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            if let Some(compressed) = compressed_replay {
                let decoded = if compressed.starts_with(GHR1_MAGIC) {
                    if compressed.len() > MAX_DECODED_REPLAY_BYTES {
                        return Err(AppError::payload_too_large(format!(
                            "Raw replay exceeds {MAX_DECODED_REPLAY_BYTES} byte limit"
                        )));
                    }
                    compressed
                } else {
                    decompress_zstd_bounded(&compressed, MAX_DECODED_REPLAY_BYTES)?
                };
                let parsed_log = if decoded.starts_with(GHR1_MAGIC) {
                    None
                } else {
                    ReplayLog::decode_postcard(&decoded).ok()
                };
                input.decoded_replay = Some(decoded);
                input.replay_log = parsed_log;
            }
            Ok(validator.validate(&input))
        })
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "anti-cheat blocking validation task failed");
            AppError::internal("Anti-cheat verification failed")
        })?
    }
}

impl Default for AnticheatEngine {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    use serde_json::json;

    use super::*;
    use crate::core::models_runs::{AnticheatStatus, DeviceType};
    use crate::modules::anticheat::decompress::compress_zstd;
    use crate::modules::anticheat::validator::{AnticheatStrategy, GameValidator};

    struct SlowConcurrencyProbe {
        active: Arc<AtomicUsize>,
        peak: Arc<AtomicUsize>,
    }

    impl GameValidator for SlowConcurrencyProbe {
        fn slug(&self) -> &'static str {
            "probe"
        }

        fn validate(&self, input: &ValidationInput) -> ValidationVerdict {
            let current = self.active.fetch_add(1, Ordering::SeqCst) + 1;
            self.peak.fetch_max(current, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(30));
            self.active.fetch_sub(1, Ordering::SeqCst);
            ValidationVerdict::verified(Some(input.claimed_score))
        }
    }

    fn base_input(slug: &str) -> ValidationInput {
        ValidationInput {
            game_slug: slug.to_owned(),
            mode_id: "classic".to_owned(),
            engine_version: 1,
            seed: "seed-1".to_owned(),
            claimed_score: 500,
            duration_ms: 15_000,
            is_daily: false,
            device_type: DeviceType::Desktop,
            strategy: AnticheatStrategy::DeterministicReplay,
            metadata: json!({}),
            decoded_replay: None,
            replay_log: None,
            game_config: json!({}),
        }
    }

    #[tokio::test]
    async fn enforces_semaphore_concurrency_cap_across_parallel_validations()
    -> Result<(), Box<dyn std::error::Error>> {
        let active = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let registry =
            ValidatorRegistry::from_inventory().with_override(Arc::new(SlowConcurrencyProbe {
                active: Arc::clone(&active),
                peak: Arc::clone(&peak),
            }));
        let engine = AnticheatEngine::with_registry_and_concurrency(registry, 2);

        let mut handles = Vec::new();
        for _ in 0..6 {
            let engine = engine.clone();
            handles.push(tokio::spawn(async move {
                engine.verify_submission(base_input("probe"), None).await
            }));
        }

        for handle in handles {
            let verdict = handle.await??;
            assert_eq!(verdict.status, AnticheatStatus::Verified);
        }

        assert!(
            peak.load(Ordering::SeqCst) <= 2,
            "semaphore cap exceeded: peak={}",
            peak.load(Ordering::SeqCst)
        );
        Ok(())
    }

    #[tokio::test]
    async fn decompresses_valid_postcard_replay_and_verifies()
    -> Result<(), Box<dyn std::error::Error>> {
        let engine = AnticheatEngine::new();
        let mut log = ReplayLog::new(1);
        log.push(game_core::ReplayEvent {
            tick: 10,
            action: 1,
            value: 1,
        })?;
        let raw = log.encode_postcard()?;
        let compressed = compress_zstd(&raw, 3)?;

        let verdict = engine
            .verify_submission(base_input("unregistered-arcade-test"), Some(compressed))
            .await?;
        assert_eq!(verdict.status, AnticheatStatus::Verified);
        assert_eq!(verdict.computed_score, Some(500));
        Ok(())
    }

    #[tokio::test]
    async fn accepts_raw_uncompressed_ghr1_replay_within_size_limit()
    -> Result<(), Box<dyn std::error::Error>> {
        let engine = AnticheatEngine::new();
        // Minimal valid GHR1 envelope: magic "GHR1", version 1, engine 1, seed "seed-1", 0 events
        let mut raw_ghr1 = Vec::new();
        raw_ghr1.extend_from_slice(b"GHR1");
        raw_ghr1.push(1); // format version
        raw_ghr1.push(1); // engine version
        raw_ghr1.push(6); // seed len
        raw_ghr1.extend_from_slice(b"seed-1");
        raw_ghr1.push(0); // event count

        let mut input = base_input("snake");
        input.claimed_score = 0;

        let verdict = engine.verify_submission(input, Some(raw_ghr1)).await?;
        assert_eq!(verdict.status, AnticheatStatus::Verified);
        assert_eq!(verdict.computed_score, Some(0));
        Ok(())
    }
}
