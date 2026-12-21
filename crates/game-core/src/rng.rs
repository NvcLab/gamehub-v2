use std::ops::Range;

use rand_chacha::ChaCha8Rng;
use rand_core::{Rng, SeedableRng};
use sha2::{Digest, Sha256};

use crate::error::GameCoreError;

/// Cross-platform deterministic PRNG backed by `ChaCha8Rng` seeded via `SHA-256`.
///
/// All range and shuffle helpers use fixed-width integer arithmetic so `wasm32`
/// clients and 64-bit native server validators produce identical sequences.
#[derive(Debug, Clone)]
pub struct DeterministicRng {
    inner: ChaCha8Rng,
}

impl DeterministicRng {
    /// Creates a deterministic RNG from arbitrary seed bytes via `SHA-256`.
    pub fn from_seed_bytes(seed: &[u8]) -> Self {
        let hash: [u8; 32] = Sha256::digest(seed).into();
        Self {
            inner: ChaCha8Rng::from_seed(hash),
        }
    }

    /// Creates a deterministic RNG from a UTF-8 seed string via `SHA-256`.
    pub fn from_seed_str(seed: &str) -> Self {
        Self::from_seed_bytes(seed.as_bytes())
    }

    /// Returns the next uniformly distributed `u32`.
    pub fn next_u32(&mut self) -> u32 {
        self.inner.next_u32()
    }

    /// Returns the next uniformly distributed `u64`.
    pub fn next_u64(&mut self) -> u64 {
        self.inner.next_u64()
    }

    /// Returns a uniformly distributed `u32` in `range` using unbiased rejection sampling.
    pub fn gen_range_u32(&mut self, range: Range<u32>) -> Result<u32, GameCoreError> {
        if range.start >= range.end {
            return Err(GameCoreError::InvalidRange {
                start: u64::from(range.start),
                end: u64::from(range.end),
            });
        }
        let span = range.end - range.start;
        let offset = self.sample_below_u32(span);
        Ok(range.start + offset)
    }

    /// Returns a uniformly distributed `usize` in `range` using platform-independent `u64` sampling.
    pub fn gen_range_usize(&mut self, range: Range<usize>) -> Result<usize, GameCoreError> {
        let start = u64::try_from(range.start)
            .map_err(|_| GameCoreError::Internal("usize start exceeds u64".to_owned()))?;
        let end = u64::try_from(range.end)
            .map_err(|_| GameCoreError::Internal("usize end exceeds u64".to_owned()))?;

        if start >= end {
            return Err(GameCoreError::InvalidRange { start, end });
        }

        let span = end - start;
        let offset = self.sample_below_u64(span);
        let value = start + offset;
        usize::try_from(value)
            .map_err(|_| GameCoreError::Internal("sampled range value exceeds usize".to_owned()))
    }

    /// Returns a uniformly distributed `f64` in `[0.0, 1.0)` using 53 bits of entropy.
    #[allow(clippy::cast_precision_loss)]
    pub fn next_f64(&mut self) -> f64 {
        const SCALE: f64 = 1.0 / ((1_u64 << 53) as f64);
        let bits = self.next_u64() >> 11;
        (bits as f64) * SCALE
    }

    /// Shuffles `slice` in place using Fisher-Yates with platform-independent `u64` sampling.
    pub fn shuffle<T>(&mut self, slice: &mut [T]) {
        let len = slice.len();
        if len < 2 {
            return;
        }
        for i in (1..len).rev() {
            let bound = i as u64 + 1;
            let raw_idx = self.sample_below_u64(bound);
            if let Ok(j) = usize::try_from(raw_idx) {
                slice.swap(i, j);
            }
        }
    }

    fn sample_below_u32(&mut self, span: u32) -> u32 {
        debug_assert!(span > 0);
        if span == 1 {
            return 0;
        }
        let threshold = span.wrapping_neg() % span;
        loop {
            let candidate = self.next_u32();
            if candidate >= threshold {
                return candidate % span;
            }
        }
    }

    fn sample_below_u64(&mut self, span: u64) -> u64 {
        debug_assert!(span > 0);
        if span == 1 {
            return 0;
        }
        let threshold = span.wrapping_neg() % span;
        loop {
            let candidate = self.next_u64();
            if candidate >= threshold {
                return candidate % span;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identical_seeds_produce_identical_streams() -> Result<(), Box<dyn std::error::Error>> {
        let mut a = DeterministicRng::from_seed_str("daily:2026-12-21:tetris");
        let mut b = DeterministicRng::from_seed_str("daily:2026-12-21:tetris");

        for _ in 0..64 {
            assert_eq!(a.next_u32(), b.next_u32());
            assert_eq!(a.next_u64(), b.next_u64());
            assert_eq!(a.gen_range_u32(0..7)?, b.gen_range_u32(0..7)?);
            assert_eq!(a.gen_range_usize(10..50)?, b.gen_range_usize(10..50)?);
            assert_eq!(a.next_f64().to_bits(), b.next_f64().to_bits());
        }
        Ok(())
    }

    #[test]
    fn different_seeds_diverge() {
        let mut a = DeterministicRng::from_seed_str("seed-alpha");
        let mut b = DeterministicRng::from_seed_str("seed-beta");

        let seq_a: Vec<u64> = (0..8).map(|_| a.next_u64()).collect();
        let seq_b: Vec<u64> = (0..8).map(|_| b.next_u64()).collect();
        assert_ne!(seq_a, seq_b);
    }

    #[test]
    fn gen_range_rejects_empty_and_inverted_bounds() {
        let mut rng = DeterministicRng::from_seed_bytes(b"range-test");

        assert_eq!(
            rng.gen_range_u32(0..0),
            Err(GameCoreError::InvalidRange { start: 0, end: 0 })
        );
        assert_eq!(
            rng.gen_range_u32(5..5),
            Err(GameCoreError::InvalidRange { start: 5, end: 5 })
        );
        assert_eq!(
            rng.gen_range_usize(10..10),
            Err(GameCoreError::InvalidRange { start: 10, end: 10 })
        );
    }

    #[test]
    fn next_f64_stays_within_half_open_unit_interval() {
        let mut rng = DeterministicRng::from_seed_str("float-bounds");
        for _ in 0..1000 {
            let value = rng.next_f64();
            assert!((0.0..1.0).contains(&value));
        }
    }

    #[test]
    fn shuffle_is_deterministic_and_preserves_elements() {
        let mut deck_a: Vec<u8> = (0..20).collect();
        let mut deck_b: Vec<u8> = (0..20).collect();

        let mut rng_a = DeterministicRng::from_seed_str("tetris-7bag");
        let mut rng_b = DeterministicRng::from_seed_str("tetris-7bag");

        rng_a.shuffle(&mut deck_a);
        rng_b.shuffle(&mut deck_b);

        assert_eq!(deck_a, deck_b);
        assert_ne!(deck_a, (0..20).collect::<Vec<u8>>());

        let mut sorted = deck_a;
        sorted.sort_unstable();
        assert_eq!(sorted, (0..20).collect::<Vec<u8>>());
    }
}
