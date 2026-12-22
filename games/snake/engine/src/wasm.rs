//! `wasm-bindgen` bindings exposing [`SnakeEngine`] to browser clients.

use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

use crate::{Direction, ENGINE_VERSION, SnakeEngine, SnakeMode};

/// WebAssembly handle for the deterministic Snake simulation engine.
#[wasm_bindgen]
pub struct WasmSnakeEngine {
    inner: SnakeEngine,
}

#[wasm_bindgen]
impl WasmSnakeEngine {
    /// Creates a new Snake engine for `mode` (`"classic"` or `"wrap"`) and `seed`.
    #[wasm_bindgen(constructor)]
    pub fn new(mode: &str, seed: &str) -> Result<Self, JsValue> {
        let parsed_mode =
            SnakeMode::parse(mode).map_err(|_| JsValue::from_str("invalid snake mode"))?;
        Ok(Self {
            inner: SnakeEngine::new(parsed_mode, seed),
        })
    }

    /// Queues a directional turn using canonical action code (`1=Up, 2=Down, 3=Left, 4=Right`).
    pub fn queue_direction(&mut self, dir: u16) -> bool {
        let Ok(direction) = Direction::from_action_code(dir) else {
            return false;
        };
        self.inner.queue_direction(direction)
    }

    /// Advances the simulation by one tick; returns `true` while alive.
    pub fn step_tick(&mut self) -> bool {
        self.inner.step_tick()
    }

    /// Returns the current score.
    pub fn score(&self) -> u32 {
        self.inner.score()
    }

    /// Returns the number of eaten apples.
    pub fn apples(&self) -> u32 {
        self.inner.apples()
    }

    /// Returns the current logical tick counter.
    pub fn tick(&self) -> u32 {
        self.inner.tick()
    }

    /// Returns `true` when the game is over.
    pub fn is_game_over(&self) -> bool {
        self.inner.is_game_over()
    }

    /// Returns the current engine snapshot encoded as compact JSON.
    pub fn state_json(&self) -> String {
        self.inner.state_json()
    }
}

/// Returns the compiled Snake engine ruleset version.
#[wasm_bindgen]
pub fn snake_engine_version() -> u32 {
    ENGINE_VERSION
}
