//! `wasm-bindgen` bindings exposing [`TetrisEngine`] to browser clients.

use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

use crate::{ENGINE_VERSION, TetrisAction, TetrisEngine, TetrisMode};

/// WebAssembly handle for the deterministic Tetris simulation engine.
#[wasm_bindgen]
pub struct WasmTetrisEngine {
    inner: TetrisEngine,
}

#[wasm_bindgen]
impl WasmTetrisEngine {
    /// Creates a new Tetris engine for `mode` (`"marathon"` or `"sprint"`) and `seed`.
    #[wasm_bindgen(constructor)]
    pub fn new(mode: &str, seed: &str) -> Result<Self, JsValue> {
        let parsed_mode =
            TetrisMode::parse(mode).map_err(|_| JsValue::from_str("invalid tetris mode"))?;
        Ok(Self {
            inner: TetrisEngine::new(parsed_mode, seed),
        })
    }

    /// Applies an immediate player action using canonical action code (`1..=7`).
    pub fn apply_action(&mut self, action_code: u16) -> bool {
        let Ok(action) = TetrisAction::from_action_code(action_code) else {
            return false;
        };
        self.inner.apply_action(action)
    }

    /// Advances the simulation by one fixed 50ms tick; returns `true` while playing.
    pub fn step_tick(&mut self) -> bool {
        self.inner.step_tick()
    }

    /// Returns the current score in points.
    pub fn score(&self) -> u32 {
        self.inner.score()
    }

    /// Returns total cleared lines.
    pub fn lines(&self) -> u32 {
        self.inner.lines()
    }

    /// Returns current 1-based speed level.
    pub fn level(&self) -> u32 {
        self.inner.level()
    }

    /// Returns the current logical tick counter.
    pub fn tick(&self) -> u32 {
        self.inner.tick()
    }

    /// Returns elapsed logical time in milliseconds (`tick * 50`).
    pub fn elapsed_ms(&self) -> u32 {
        self.inner.elapsed_ms()
    }

    /// Returns `true` when the run has ended (top-out or Sprint 40 completion).
    pub fn is_game_over(&self) -> bool {
        self.inner.is_game_over()
    }

    /// Returns the current engine snapshot encoded as compact JSON.
    pub fn state_json(&self) -> String {
        self.inner.state_json()
    }
}

/// Returns the compiled Tetris engine ruleset version.
#[wasm_bindgen]
pub fn tetris_engine_version() -> u32 {
    ENGINE_VERSION
}
