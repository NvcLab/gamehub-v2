use std::io::{Cursor, Read, Write};

use game_core::MAX_REPLAY_DECODED_BYTES;

use crate::core::error::AppError;

/// Maximum permitted decoded size for a single replay payload (128 KiB).
pub const MAX_DECODED_REPLAY_BYTES: usize = MAX_REPLAY_DECODED_BYTES;

/// Maximum zstd decoding window log (2^24 = 16 MiB), accommodating standard zstd streaming
/// compression levels (which emit windowLog 21-23 when content size is unpledged) while
/// still blocking extreme `--long` window-memory bombs.
const MAX_ZSTD_WINDOW_LOG: u32 = 24;

/// Streaming bounded `zstd` decompression that refuses to read or allocate beyond
/// `max_decoded_bytes + 1` bytes, defeating decompression bombs safely.
pub fn decompress_zstd_bounded(
    compressed: &[u8],
    max_decoded_bytes: usize,
) -> Result<Vec<u8>, AppError> {
    if compressed.is_empty() {
        return Err(AppError::validation_failed(
            "Compressed replay payload must not be empty",
        ));
    }

    let mut decoder = zstd::stream::read::Decoder::new(Cursor::new(compressed))
        .map_err(|_| AppError::validation_failed("Invalid zstd replay header"))?;

    if decoder.window_log_max(MAX_ZSTD_WINDOW_LOG).is_err() {
        return Err(AppError::validation_failed(
            "Unsupported zstd replay window configuration",
        ));
    }

    let take_limit = u64::try_from(max_decoded_bytes)
        .unwrap_or(u64::MAX)
        .saturating_add(1);
    let mut bounded = decoder.take(take_limit);

    let initial_cap = compressed.len().min(max_decoded_bytes).min(8 * 1024);
    let mut output = Vec::with_capacity(initial_cap);
    bounded
        .read_to_end(&mut output)
        .map_err(|_| AppError::validation_failed("Invalid or corrupted zstd replay payload"))?;

    if output.len() > max_decoded_bytes {
        return Err(AppError::payload_too_large(format!(
            "Decompressed replay exceeds {max_decoded_bytes} byte limit"
        )));
    }

    Ok(output)
}

/// Compresses raw bytes with `zstd` at the requested compression level.
pub fn compress_zstd(raw: &[u8], level: i32) -> Result<Vec<u8>, AppError> {
    let mut encoder = zstd::stream::write::Encoder::new(Vec::new(), level).map_err(|err| {
        tracing::error!(error = %err, "failed to create zstd encoder");
        AppError::internal("Failed to compress replay payload")
    })?;
    encoder.write_all(raw).map_err(|err| {
        tracing::error!(error = %err, "failed to write zstd stream");
        AppError::internal("Failed to compress replay payload")
    })?;
    encoder.finish().map_err(|err| {
        tracing::error!(error = %err, "failed to finalize zstd stream");
        AppError::internal("Failed to compress replay payload")
    })
}

#[cfg(test)]
mod tests {
    use http::StatusCode;

    use super::*;

    #[test]
    fn round_trips_valid_payload_within_limit() -> Result<(), Box<dyn std::error::Error>> {
        let payload = b"deterministic-replay-payload-v1".repeat(64);
        let compressed = compress_zstd(&payload, 3)?;
        let decoded = decompress_zstd_bounded(&compressed, MAX_DECODED_REPLAY_BYTES)?;
        assert_eq!(decoded, payload);
        Ok(())
    }

    #[test]
    fn rejects_zstd_bomb_without_unbounded_allocation() -> Result<(), Box<dyn std::error::Error>> {
        let bomb_raw = vec![0_u8; 200 * 1024];
        let compressed = compress_zstd(&bomb_raw, 19)?;
        assert!(
            compressed.len() < 128,
            "expected highly compressed bomb, got {} bytes",
            compressed.len()
        );

        let err = match decompress_zstd_bounded(&compressed, MAX_DECODED_REPLAY_BYTES) {
            Ok(bytes) => {
                return Err(format!("expected bomb rejection, got {} bytes", bytes.len()).into());
            }
            Err(err) => err,
        };
        assert_eq!(err.status(), StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(err.code(), "payload_too_large");
        Ok(())
    }

    #[test]
    fn rejects_corrupted_zstd_bytes() -> Result<(), Box<dyn std::error::Error>> {
        let garbage = b"not-a-zstd-frame-at-all";
        let Err(err) = decompress_zstd_bounded(garbage, MAX_DECODED_REPLAY_BYTES) else {
            return Err("expected invalid zstd error".into());
        };
        assert_eq!(err.status(), StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(err.code(), "validation_failed");
        Ok(())
    }
}
