//! `wasm-bindgen` bindings exposing [`Engine2048`] to browser clients.

use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

use crate::{ENGINE_VERSION, Engine2048, Mode2048, MoveDirection};

/// WebAssembly handle for the deterministic 2048 simulation engine.
#[wasm_bindgen]
pub struct Wasm2048Engine {
    inner: Engine2048,
}

#[wasm_bindgen]
impl Wasm2048Engine {
    /// Creates a new 2048 engine for `mode` (`"classic"` or `"big"`) and `seed`.
    #[wasm_bindgen(constructor)]
    pub fn new(mode: &str, seed: &str) -> Result<Self, JsValue> {
        let parsed_mode = match mode {
            "classic" => Mode2048::Classic4x4,
            "big" => Mode2048::Big5x5,
            _ => return Err(JsValue::from_str("invalid 2048 mode")),
        };
        Ok(Self {
            inner: Engine2048::new(parsed_mode, seed),
        })
    }

    /// Slides tiles in the direction specified by canonical action code (`1=Up, 2=Down, 3=Left, 4=Right`).
    ///
    /// Returns `true` when the board changed and a new tile spawned.
    pub fn apply_move(&mut self, action: u16) -> bool {
        let direction = match action {
            crate::ACTION_UP => MoveDirection::Up,
            crate::ACTION_DOWN => MoveDirection::Down,
            crate::ACTION_LEFT => MoveDirection::Left,
            crate::ACTION_RIGHT => MoveDirection::Right,
            _ => return false,
        };
        self.inner.apply_move(direction)
    }

    /// Returns the current score.
    pub fn score(&self) -> u32 {
        self.inner.score()
    }

    /// Returns the highest tile currently on the board.
    pub fn max_tile(&self) -> u32 {
        self.inner.max_tile()
    }

    /// Returns the number of accepted moves executed so far.
    pub fn moves(&self) -> u32 {
        self.inner.moves()
    }

    /// Returns `true` when no valid moves remain.
    pub fn is_game_over(&self) -> bool {
        self.inner.is_game_over()
    }

    /// Returns `true` once the 2048 tile has been reached.
    pub fn won_2048(&self) -> bool {
        self.inner.won_2048()
    }

    /// Returns the current engine snapshot encoded as compact JSON.
    pub fn state_json(&self) -> String {
        self.inner.state_json()
    }
}

/// Returns the compiled 2048 engine ruleset version.
#[wasm_bindgen]
pub fn game_2048_engine_version() -> u32 {
    ENGINE_VERSION
}
