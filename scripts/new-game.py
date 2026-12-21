#!/usr/bin/env python3
"""CLI scaffolder for self-contained games under games/<slug>/."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def slug_to_title(slug: str) -> str:
    return " ".join(part.capitalize() for part in slug.split("-"))


def slug_to_rust_ident(slug: str) -> str:
    ident = slug.replace("-", "_")
    if ident[0].isdigit():
        ident = f"game_{ident}"
    return ident


def build_manifest(slug: str, template: str, title_en: str, title_ru: str) -> dict[str, Any]:
    is_pvp = template == "pvp"
    is_sim = template == "simulator"

    category = "board" if is_pvp else ("simulator" if is_sim else "arcade")
    icon = "Swords" if is_pvp else ("Sparkles" if is_sim else "Gamepad2")
    accent = "rose" if is_pvp else ("emerald" if is_sim else "violet")
    display_mode = "immersive" if is_sim else "standard"
    anticheat_strategy = (
        "server_authoritative"
        if is_pvp
        else ("invariants" if is_sim else "deterministic_replay")
    )

    mode: dict[str, Any] = {
        "id": "ranked" if is_pvp else "classic",
        "sortOrder": "desc",
        "scoreUnit": "rating" if is_pvp else "points",
        "dailyEligible": not is_pvp and not is_sim,
        "splitDeviceLeaderboard": template == "arcade",
        "rating": {"strategy": "glicko2_1v1" if is_pvp else "none"},
        "locales": {
            "en": {
                "title": "Ranked Match" if is_pvp else "Classic",
                "description": (
                    f"Competitive 1v1 matches in {title_en}."
                    if is_pvp
                    else f"Standard mode for {title_en}."
                ),
            },
            "ru": {
                "title": "Рейтинговый матч" if is_pvp else "Классика",
                "description": (
                    f"Соревновательные матчи 1 на 1 в {title_ru}."
                    if is_pvp
                    else f"Основной режим игры {title_ru}."
                ),
            },
        },
    }

    return {
        "slug": slug,
        "version": "0.1.0",
        "engineVersion": 1,
        "category": category,
        "icon": icon,
        "accent": accent,
        "displayMode": display_mode,
        "defaultEnabled": True,
        "sortOrder": 100,
        "supportedDevices": ["desktop", "mobile"],
        "tags": [category, slug],
        "anticheat": {
            "strategy": anticheat_strategy,
            "minDurationMs": 5000,
            "minScoreForXp": 10,
        },
        "saves": {
            "enabled": is_sim,
            "schemaVersion": 1,
        },
        "multiplayer": {
            "enabled": is_pvp,
            "minPlayers": 2,
            "maxPlayers": 2,
            "supportsSpectators": is_pvp,
            "supportsAi": is_pvp,
        },
        "modes": [mode],
        "defaultSettings": {},
        "achievements": [],
    }


def write_engine(game_dir: Path, slug: str) -> None:
    crate_name = f"game-engine-{slug}"
    lib_ident = f"game_engine_{slug_to_rust_ident(slug)}"
    engine_dir = game_dir / "engine"
    src_dir = engine_dir / "src"
    src_dir.mkdir(parents=True, exist_ok=True)

    cargo_toml = f"""[package]
name = "{crate_name}"
version = "0.1.0"
edition.workspace = true
rust-version.workspace = true
license.workspace = true
authors.workspace = true
description = "Deterministic Rust/WASM engine for GameHub v2 `{slug}`."

[lib]
name = "{lib_ident}"
crate-type = ["cdylib", "rlib"]

[features]
default = []
wasm = ["dep:wasm-bindgen", "game-core/wasm"]

[dependencies]
game-core = {{ path = "../../../crates/game-core" }}
serde.workspace = true
wasm-bindgen = {{ workspace = true, optional = true }}

[lints]
workspace = true
"""

    lib_rs = f"""//! Pure deterministic game engine for `{slug}`.

use game_core::DeterministicRng;

#[cfg(feature = "wasm")]
pub mod wasm;

/// Initial deterministic state derived from a match/run seed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineState {{
    pub score: u32,
    pub initial_roll: u32,
}}

impl EngineState {{
    /// Creates a deterministic starting state from `seed`.
    pub fn from_seed(seed: &str) -> Self {{
        let mut rng = DeterministicRng::from_seed_str(seed);
        let initial_roll = rng.gen_range_u32(0..100).unwrap_or(0);
        Self {{
            score: 0,
            initial_roll,
        }}
    }}
}}

#[cfg(test)]
mod tests {{
    use super::*;

    #[test]
    fn seed_initialization_is_deterministic() {{
        let a = EngineState::from_seed("test-seed");
        let b = EngineState::from_seed("test-seed");
        assert_eq!(a, b);
    }}
}}
"""

    wasm_rs = f"""//! `wasm-bindgen` exports for `{slug}`.

use wasm_bindgen::prelude::wasm_bindgen;

use crate::EngineState;

/// Smoke export returning the deterministic initial roll for `seed`.
#[wasm_bindgen]
pub fn initial_roll(seed: &str) -> u32 {{
    EngineState::from_seed(seed).initial_roll
}}
"""

    (engine_dir / "Cargo.toml").write_text(cargo_toml, encoding="utf-8")
    (src_dir / "lib.rs").write_text(lib_rs, encoding="utf-8")
    (src_dir / "wasm.rs").write_text(wasm_rs, encoding="utf-8")


def write_ui(game_dir: Path, slug: str, title_en: str) -> None:
    ui_dir = game_dir / "ui"
    ui_dir.mkdir(parents=True, exist_ok=True)

    game_tsx = f"""import type {{ GameComponentProps }} from '@gamehub/game-sdk';
import {{ useEffect, useState }} from 'react';

export function Game({{ sdk }}: GameComponentProps) {{
  const [score, setScore] = useState(0);

  useEffect(() => {{
    sdk.hud.setScore(score);
  }}, [sdk, score]);

  useEffect(() => {{
    return sdk.input.onAction((action) => {{
      if (action === 'primary') {{
        setScore((prev) => prev + 1);
      }}
    }});
  }}, [sdk]);

  return (
    <section
      className="flex min-h-[320px] flex-col items-center justify-center gap-4 p-6 text-center"
      data-game-slug="{slug}"
    >
      <h2 className="text-xl font-semibold">{{sdk.t('title')}}</h2>
      <p className="text-sm opacity-80">{{sdk.t('subtitle')}}</p>
      <p className="font-mono text-2xl tabular-nums">
        {{sdk.t('scoreLabel', {{ score }})}}
      </p>
      <button
        type="button"
        className="rounded-md border px-4 py-2 text-sm font-medium"
        onClick={{() => setScore((prev) => prev + 1)}}
      >
        {{sdk.t('actionTap')}}
      </button>
    </section>
  );
}}

export default Game;
"""

    replay_tsx = f"""import type {{ ReplayViewProps }} from '@gamehub/game-sdk';

export function ReplayView({{ sdk }}: ReplayViewProps) {{
  return (
    <section
      className="flex min-h-[240px] flex-col items-center justify-center gap-2 p-6 text-center"
      data-game-replay="{slug}"
    >
      <h2 className="text-lg font-semibold">{{sdk.t('title')}}</h2>
      <p className="text-sm opacity-80">{{sdk.t('replayPlaceholder')}}</p>
    </section>
  );
}}

export default ReplayView;
"""

    index_ts = f"""// Self-contained UI entrypoint for {title_en} (`games/{slug}/`).
export {{ default, Game }} from './Game.js';
export {{ ReplayView }} from './ReplayView.js';
"""

    (ui_dir / "Game.tsx").write_text(game_tsx, encoding="utf-8")
    (ui_dir / "ReplayView.tsx").write_text(replay_tsx, encoding="utf-8")
    (ui_dir / "index.ts").write_text(index_ts, encoding="utf-8")


def write_locales(game_dir: Path, title_en: str, title_ru: str) -> None:
    locales_dir = game_dir / "locales"
    locales_dir.mkdir(parents=True, exist_ok=True)

    en_locale = {
        "title": title_en,
        "subtitle": f"Deterministic Rust/WASM module for {title_en}.",
        "scoreLabel": "Score: {{score}}",
        "actionTap": "Add Point",
        "replayPlaceholder": "Replay viewer is ready to wire to the WASM engine.",
    }
    ru_locale = {
        "title": title_ru,
        "subtitle": f"Детерминированный Rust/WASM-модуль для {title_ru}.",
        "scoreLabel": "Счёт: {{score}}",
        "actionTap": "Добавить очко",
        "replayPlaceholder": "Просмотр реплея готов к подключению WASM-движка.",
    }

    (locales_dir / "en.json").write_text(
        json.dumps(en_locale, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    (locales_dir / "ru.json").write_text(
        json.dumps(ru_locale, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Scaffold a self-contained game under games/<slug>/."
    )
    parser.add_argument("slug", help="Kebab-case game identifier (e.g. snake, tetris, gomoku)")
    parser.add_argument(
        "--template",
        choices=("arcade", "simulator", "pvp"),
        default="arcade",
        help="Starter game template preset (default: arcade).",
    )
    parser.add_argument(
        "--title",
        dest="title_en",
        help="English display title (defaults to Title Case of slug).",
    )
    parser.add_argument(
        "--title-ru",
        dest="title_ru",
        help="Russian display title (defaults to --title).",
    )
    parser.add_argument(
        "--no-engine",
        action="store_true",
        help="Skip generating the optional Rust/WASM engine/ crate.",
    )
    args = parser.parse_args()

    slug: str = args.slug.strip()
    if not SLUG_RE.match(slug):
        print(
            f"Error: invalid slug `{slug}`. Use lowercase kebab-case (e.g. `snake`, `tic-tac-toe`).",
            file=sys.stderr,
        )
        return 2

    game_dir = REPO_ROOT / "games" / slug
    if game_dir.exists():
        print(f"Error: `{game_dir.relative_to(REPO_ROOT)}` already exists.", file=sys.stderr)
        return 1

    title_en = args.title_en or slug_to_title(slug)
    title_ru = args.title_ru or title_en

    game_dir.mkdir(parents=True, exist_ok=False)
    manifest = build_manifest(slug, args.template, title_en, title_ru)
    (game_dir / "game.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    write_locales(game_dir, title_en, title_ru)
    write_ui(game_dir, slug, title_en)
    if not args.no_engine:
        write_engine(game_dir, slug)

    print(f"Created self-contained game scaffold at games/{slug}/ (template={args.template}).")
    print("Next steps:")
    if not args.no_engine:
        print(f"  1. Ensure `games/{slug}/engine` is included in workspace `Cargo.toml` members.")
        print(f"  2. Build WASM: `./scripts/build-wasm.sh`")
    print("  3. Validate manifests, locales & invariants: `python3 scripts/check-project.py`")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
