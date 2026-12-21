use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

use crate::rng::DeterministicRng;

/// Smoke-test WASM entrypoint verifying `game-core` deterministic RNG compiles and runs in `wasm32`.
#[wasm_bindgen]
pub fn game_core_smoke_roll(seed: &str, max: u32) -> u32 {
    if max == 0 {
        return 0;
    }
    let mut rng = DeterministicRng::from_seed_str(seed);
    rng.gen_range_u32(0..max).unwrap_or(0)
}

/// Generates a 128-bit hex seed backed by `getrandom` (`wasm_js` in browsers).
#[wasm_bindgen]
pub fn game_core_random_seed_hex() -> Result<String, JsValue> {
    const HEX: &[u8; 16] = b"0123456789abcdef";

    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).map_err(|err| JsValue::from_str(&err.to_string()))?;

    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(char::from(HEX[usize::from(byte >> 4)]));
        out.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_roll_is_deterministic_and_handles_zero() {
        assert_eq!(game_core_smoke_roll("smoke", 0), 0);
        let first = game_core_smoke_roll("smoke-seed", 100);
        let second = game_core_smoke_roll("smoke-seed", 100);
        assert_eq!(first, second);
        assert!(first < 100);
    }
}
