#!/usr/bin/env python3
"""Project-wide contract, i18n parity, manifest, forbidden-pattern, and codegen drift checks."""

from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent

SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")
MODE_ID_RE = re.compile(r"^[a-z0-9]+(?:[-_][a-z0-9]+)*$")
ACHIEVEMENT_ID_RE = re.compile(r"^[a-z0-9]+(?:[_-][a-z0-9]+)*$")
PLACEHOLDER_RE = re.compile(r"\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}")

GAME_ACCENTS = {"emerald", "amber", "violet", "indigo", "rose", "cyan", "orange", "sky"}
GAME_CATEGORIES = {
    "arcade",
    "puzzle",
    "board",
    "card",
    "strategy",
    "simulator",
    "party",
    "trivia",
    "word",
    "action",
}
GAME_DISPLAY_MODES = {"standard", "immersive"}
SUPPORTED_DEVICES = {"desktop", "mobile"}
ANTICHEAT_STRATEGIES = {"deterministic_replay", "invariants", "server_authoritative"}
SCORE_SORT_ORDERS = {"asc", "desc"}
SCORE_UNITS = {"points", "time_ms", "coins", "elements", "rating"}
RATING_STRATEGIES = {"none", "glicko2_1v1", "glicko2_ffa", "openskill_team", "seasonal_points"}
ACHIEVEMENT_OPERATORS = {">=", "<=", ">", "<", "=="}
ACHIEVEMENT_KINDS = {"one_shot", "tiered", "secret"}

FORBIDDEN_UI_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(r"\b(?:e|ev|evt|event)\.key\b"),
        "Forbidden `event.key` usage in game UI; use `KeyboardEvent.code` or `sdk.input` instead.",
    ),
    (
        re.compile(r"\bfetch\s*\(\s*['\"`]/api/"),
        "Forbidden direct `fetch('/api/...')` in game UI; use `sdk` namespaces instead.",
    ),
]


def is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def is_strict_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def load_json_file(path: Path, errors: list[str]) -> Any | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        errors.append(f"Missing required file: {path.relative_to(REPO_ROOT)}")
        return None
    except json.JSONDecodeError as exc:
        errors.append(f"Invalid JSON in {path.relative_to(REPO_ROOT)}: {exc}")
        return None


def flatten_locale_dict(data: Any, prefix: str = "") -> dict[str, str]:
    flat: dict[str, str] = {}
    if not isinstance(data, dict):
        return flat
    for key, value in data.items():
        full_key = f"{prefix}.{key}" if prefix else str(key)
        if isinstance(value, dict):
            flat.update(flatten_locale_dict(value, full_key))
        else:
            flat[full_key] = value if isinstance(value, str) else json.dumps(value)
    return flat


def check_locale_pair(en_path: Path, ru_path: Path, label: str, errors: list[str]) -> bool:
    en_data = load_json_file(en_path, errors)
    ru_data = load_json_file(ru_path, errors)
    if en_data is None or ru_data is None:
        return False

    if not isinstance(en_data, dict) or not isinstance(ru_data, dict):
        errors.append(f"[{label}] Locale files must be JSON objects.")
        return False

    en_flat = flatten_locale_dict(en_data)
    ru_flat = flatten_locale_dict(ru_data)

    en_keys = set(en_flat.keys())
    ru_keys = set(ru_flat.keys())
    before = len(errors)

    missing_in_ru = sorted(en_keys - ru_keys)
    missing_in_en = sorted(ru_keys - en_keys)
    if missing_in_ru:
        errors.append(f"[{label}] Keys missing in ru.json: {', '.join(missing_in_ru)}")
    if missing_in_en:
        errors.append(f"[{label}] Keys missing in en.json: {', '.join(missing_in_en)}")

    for key in sorted(en_keys & ru_keys):
        en_val = en_flat[key]
        ru_val = ru_flat[key]
        if not isinstance(en_val, str) or not en_val.strip():
            errors.append(f"[{label}] Empty or non-string value in en.json for key `{key}`")
        if not isinstance(ru_val, str) or not ru_val.strip():
            errors.append(f"[{label}] Empty or non-string value in ru.json for key `{key}`")
        en_placeholders = sorted(set(PLACEHOLDER_RE.findall(en_val)))
        ru_placeholders = sorted(set(PLACEHOLDER_RE.findall(ru_val)))
        if en_placeholders != ru_placeholders:
            errors.append(
                f"[{label}] Placeholder mismatch for key `{key}`: "
                f"en={en_placeholders} vs ru={ru_placeholders}"
            )

    return len(errors) == before


def load_lucide_icon_names() -> set[str] | None:
    """Optionally reads exported icon names from installed lucide-react declarations."""
    candidates = [
        REPO_ROOT / "apps/web/node_modules/lucide-react/dist/lucide-react.d.ts",
        REPO_ROOT / "node_modules/lucide-react/dist/lucide-react.d.ts",
    ]
    for candidate in candidates:
        if candidate.is_file():
            content = candidate.read_text(encoding="utf-8", errors="ignore")
            icons = set(
                re.findall(
                    r"declare const ([A-Z][A-Za-z0-9]+):\s*(?:LucideIcon|react\.ForwardRefExoticComponent)",
                    content,
                )
            )
            for export_block in re.findall(r"export\s*\{([^}]+)\}", content):
                for item in export_block.split(","):
                    part = item.strip()
                    if not part:
                        continue
                    exported_name = part.split(" as ")[-1].strip()
                    if exported_name and exported_name[0].isupper():
                        icons.add(exported_name)
            if icons:
                return icons
    return None


def validate_localized_pair(obj: Any, path_label: str, errors: list[str]) -> None:
    if not isinstance(obj, dict):
        errors.append(f"{path_label}: expected object with `en` and `ru` keys")
        return
    for lang in ("en", "ru"):
        entry = obj.get(lang)
        if not isinstance(entry, dict):
            errors.append(f"{path_label}.{lang}: expected object with `title` and `description`")
            continue
        for field in ("title", "description"):
            val = entry.get(field)
            if not isinstance(val, str) or not val.strip():
                errors.append(f"{path_label}.{lang}.{field}: must be a non-empty string")


def validate_game_manifest(
    game_dir: Path,
    lucide_icons: set[str] | None,
    errors: list[str],
) -> None:
    manifest_path = game_dir / "game.json"
    rel = manifest_path.relative_to(REPO_ROOT)
    data = load_json_file(manifest_path, errors)
    if data is None:
        return
    if not isinstance(data, dict):
        errors.append(f"{rel}: root must be a JSON object")
        return

    slug = data.get("slug")
    if not isinstance(slug, str) or not SLUG_RE.match(slug):
        errors.append(f"{rel}: `slug` must be kebab-case")
    elif slug != game_dir.name:
        errors.append(f"{rel}: `slug` (`{slug}`) must match directory name (`{game_dir.name}`)")

    version = data.get("version")
    if not isinstance(version, str) or not SEMVER_RE.match(version):
        errors.append(f"{rel}: `version` must follow semver (e.g. `1.0.0`)")

    engine_version = data.get("engineVersion")
    if not is_strict_int(engine_version) or engine_version < 1:
        errors.append(f"{rel}: `engineVersion` must be a positive integer")

    category = data.get("category")
    if category not in GAME_CATEGORIES:
        errors.append(f"{rel}: `category` must be one of {sorted(GAME_CATEGORIES)}")

    icon = data.get("icon")
    if not isinstance(icon, str) or not icon.strip():
        errors.append(f"{rel}: `icon` must be a non-empty lucide-react icon name")
    elif lucide_icons is not None and icon not in lucide_icons:
        errors.append(f"{rel}: `icon` (`{icon}`) was not found in installed `lucide-react` exports")

    accent = data.get("accent")
    if accent not in GAME_ACCENTS:
        errors.append(f"{rel}: `accent` must be one of {sorted(GAME_ACCENTS)}")

    display_mode = data.get("displayMode", "standard")
    if display_mode not in GAME_DISPLAY_MODES:
        errors.append(f"{rel}: `displayMode` must be one of {sorted(GAME_DISPLAY_MODES)}")

    default_enabled = data.get("defaultEnabled", True)
    if not isinstance(default_enabled, bool):
        errors.append(f"{rel}: `defaultEnabled` must be a boolean")

    sort_order = data.get("sortOrder", 100)
    if not is_strict_int(sort_order):
        errors.append(f"{rel}: `sortOrder` must be an integer")

    devices = data.get("supportedDevices")
    if (
        not isinstance(devices, list)
        or not devices
        or any(d not in SUPPORTED_DEVICES for d in devices)
    ):
        errors.append(f"{rel}: `supportedDevices` must be a non-empty subset of {sorted(SUPPORTED_DEVICES)}")

    anticheat = data.get("anticheat")
    if not isinstance(anticheat, dict) or anticheat.get("strategy") not in ANTICHEAT_STRATEGIES:
        errors.append(f"{rel}: `anticheat.strategy` must be one of {sorted(ANTICHEAT_STRATEGIES)}")

    saves = data.get("saves")
    if saves is not None:
        if (
            not isinstance(saves, dict)
            or not isinstance(saves.get("enabled"), bool)
            or not is_strict_int(saves.get("schemaVersion"))
            or saves["schemaVersion"] < 1
        ):
            errors.append(f"{rel}: `saves` must have boolean `enabled` and positive integer `schemaVersion`")

    multiplayer = data.get("multiplayer")
    if multiplayer is not None:
        if (
            not isinstance(multiplayer, dict)
            or not isinstance(multiplayer.get("enabled"), bool)
            or not is_strict_int(multiplayer.get("minPlayers"))
            or not is_strict_int(multiplayer.get("maxPlayers"))
            or multiplayer["minPlayers"] < 1
            or multiplayer["maxPlayers"] < multiplayer["minPlayers"]
        ):
            errors.append(
                f"{rel}: `multiplayer` requires boolean `enabled` and positive integers with `maxPlayers >= minPlayers`"
            )

    modes = data.get("modes")
    mode_ids: set[str] = set()
    if not isinstance(modes, list) or not modes:
        errors.append(f"{rel}: `modes` must be a non-empty array")
    else:
        for idx, mode in enumerate(modes):
            m_label = f"{rel}: modes[{idx}]"
            if not isinstance(mode, dict):
                errors.append(f"{m_label} must be an object")
                continue
            mode_id = mode.get("id")
            if not isinstance(mode_id, str) or not MODE_ID_RE.match(mode_id):
                errors.append(f"{m_label}.id must be lowercase alphanumeric with `-` or `_`")
            elif mode_id in mode_ids:
                errors.append(f"{m_label}.id `{mode_id}` is duplicated")
            else:
                mode_ids.add(mode_id)

            if mode.get("sortOrder") not in SCORE_SORT_ORDERS:
                errors.append(f"{m_label}.sortOrder must be `asc` or `desc`")
            if mode.get("scoreUnit") not in SCORE_UNITS:
                errors.append(f"{m_label}.scoreUnit must be one of {sorted(SCORE_UNITS)}")

            rating = mode.get("rating", {"strategy": "none"})
            if not isinstance(rating, dict) or rating.get("strategy") not in RATING_STRATEGIES:
                errors.append(f"{m_label}.rating.strategy must be one of {sorted(RATING_STRATEGIES)}")

            validate_localized_pair(mode.get("locales"), f"{m_label}.locales", errors)

    daily = data.get("daily")
    if isinstance(daily, dict):
        default_mode_id = daily.get("defaultModeId")
        if default_mode_id is not None and default_mode_id not in mode_ids:
            errors.append(f"{rel}: `daily.defaultModeId` (`{default_mode_id}`) not found in `modes`")

    achievements = data.get("achievements", [])
    if not isinstance(achievements, list):
        errors.append(f"{rel}: `achievements` must be an array")
    else:
        seen_ach: set[str] = set()
        for idx, ach in enumerate(achievements):
            a_label = f"{rel}: achievements[{idx}]"
            if not isinstance(ach, dict):
                errors.append(f"{a_label} must be an object")
                continue
            ach_id = ach.get("id")
            if not isinstance(ach_id, str) or not ACHIEVEMENT_ID_RE.match(ach_id):
                errors.append(f"{a_label}.id must be lowercase snake/kebab-case")
            elif ach_id in seen_ach:
                errors.append(f"{a_label}.id `{ach_id}` is duplicated")
            else:
                seen_ach.add(ach_id)

            kind = ach.get("kind")
            if kind not in ACHIEVEMENT_KINDS:
                errors.append(f"{a_label}.kind must be one of {sorted(ACHIEVEMENT_KINDS)}")

            rule = ach.get("rule")
            if not isinstance(rule, dict):
                errors.append(f"{a_label}.rule must be an object")
            else:
                if not isinstance(rule.get("metric"), str) or not rule["metric"].strip():
                    errors.append(f"{a_label}.rule.metric must be a non-empty string")
                if rule.get("op") not in ACHIEVEMENT_OPERATORS:
                    errors.append(f"{a_label}.rule.op must be one of {sorted(ACHIEVEMENT_OPERATORS)}")
                rule_mode = rule.get("modeId")
                if rule_mode is not None and rule_mode not in mode_ids:
                    errors.append(f"{a_label}.rule.modeId `{rule_mode}` not found in `modes`")
                if kind in {"one_shot", "secret"} and not is_strict_number(rule.get("target")):
                    errors.append(f"{a_label}.rule.target must be numeric for `{kind}` achievements")

            if kind in {"one_shot", "secret"}:
                xp = ach.get("xpReward")
                if not is_strict_int(xp) or xp < 0:
                    errors.append(f"{a_label}.xpReward must be a non-negative integer")
            elif kind == "tiered":
                tiers = ach.get("tiers")
                if not isinstance(tiers, list) or not tiers:
                    errors.append(f"{a_label}.tiers must be a non-empty array")
                else:
                    prev_tier = 0
                    for t_idx, tier_entry in enumerate(tiers):
                        if (
                            not isinstance(tier_entry, dict)
                            or not is_strict_int(tier_entry.get("tier"))
                            or tier_entry["tier"] <= prev_tier
                            or not is_strict_number(tier_entry.get("target"))
                            or not is_strict_int(tier_entry.get("xpReward"))
                            or tier_entry["xpReward"] < 0
                        ):
                            errors.append(
                                f"{a_label}.tiers[{t_idx}] requires strictly increasing integer `tier`, numeric `target`, and non-negative integer `xpReward`"
                            )
                        else:
                            prev_tier = tier_entry["tier"]

            validate_localized_pair(ach.get("locales"), f"{a_label}.locales", errors)


def check_games(errors: list[str], verbose: bool) -> int:
    games_dir = REPO_ROOT / "games"
    if not games_dir.is_dir():
        if verbose:
            print("[INFO] No games/ directory yet; skipping per-game manifest & UI checks.")
        return 0

    lucide_icons = load_lucide_icon_names()
    game_dirs = sorted(p for p in games_dir.iterdir() if p.is_dir() and not p.name.startswith("."))
    for game_dir in game_dirs:
        validate_game_manifest(game_dir, lucide_icons, errors)
        check_locale_pair(
            game_dir / "locales/en.json",
            game_dir / "locales/ru.json",
            f"games/{game_dir.name}/locales",
            errors,
        )
        ui_dir = game_dir / "ui"
        if ui_dir.is_dir():
            for src_file in sorted(ui_dir.rglob("*")):
                if src_file.suffix not in {".ts", ".tsx", ".js", ".jsx"} or not src_file.is_file():
                    continue
                content = src_file.read_text(encoding="utf-8", errors="ignore")
                for line_no, line in enumerate(content.splitlines(), start=1):
                    for pattern, msg in FORBIDDEN_UI_PATTERNS:
                        if pattern.search(line):
                            rel_src = src_file.relative_to(REPO_ROOT)
                            errors.append(f"{rel_src}:{line_no}: {msg}")
    return len(game_dirs)


def check_openapi_drift(errors: list[str]) -> None:
    api_cargo = REPO_ROOT / "apps/api/Cargo.toml"
    openapi_file = REPO_ROOT / "packages/api-client/openapi.json"
    if not api_cargo.is_file():
        return

    env = dict(os.environ)
    env["SQLX_OFFLINE"] = "true"
    proc = subprocess.run(
        ["cargo", "run", "--quiet", "-p", "gamehub-api", "--", "--export-openapi"],
        cwd=REPO_ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        errors.append(
            f"Failed to export OpenAPI schema from apps/api (exit {proc.returncode}): {proc.stderr.strip()}"
        )
        return

    try:
        fresh_spec = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        errors.append(f"apps/api --export-openapi produced invalid JSON: {exc}")
        return

    committed_spec = load_json_file(openapi_file, errors)
    if committed_spec is None:
        return

    if fresh_spec != committed_spec:
        fresh_lines = json.dumps(fresh_spec, indent=2, sort_keys=True).splitlines()
        committed_lines = json.dumps(committed_spec, indent=2, sort_keys=True).splitlines()
        diff = "\n".join(
            list(
                difflib.unified_diff(
                    committed_lines,
                    fresh_lines,
                    fromfile="packages/api-client/openapi.json",
                    tofile="apps/api --export-openapi",
                    lineterm="",
                )
            )[:40]
        )
        errors.append(
            "OpenAPI drift detected! Run `pnpm run codegen` and commit updated files.\n" + diff
        )


def check_ts_rs_drift(errors: list[str]) -> None:
    core_cargo = REPO_ROOT / "crates/game-core/Cargo.toml"
    generated_dir = REPO_ROOT / "packages/game-sdk/src/generated"
    if not core_cargo.is_file():
        return

    with tempfile.TemporaryDirectory(prefix="gamehub_ts_rs_check_") as tmp_name:
        tmp_dir = Path(tmp_name)
        env = dict(os.environ)
        env["TS_RS_EXPORT_DIR"] = str(tmp_dir)
        proc = subprocess.run(
            [
                "cargo",
                "run",
                "--quiet",
                "-p",
                "game-core",
                "--features",
                "ts",
                "--bin",
                "export-ts",
                "--",
                str(tmp_dir),
            ],
            cwd=REPO_ROOT,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            errors.append(
                f"Failed to export ts-rs bindings from crates/game-core (exit {proc.returncode}): "
                f"{proc.stderr.strip()}"
            )
            return

        if not generated_dir.is_dir():
            errors.append("Missing packages/game-sdk/src/generated directory; run `pnpm run codegen`.")
            return

        fresh_files = sorted(p.name for p in tmp_dir.glob("*.ts"))
        committed_files = sorted(p.name for p in generated_dir.glob("*.ts") if p.name != "index.ts")

        if fresh_files != committed_files:
            errors.append(
                "ts-rs generated file set drifted! Run `pnpm run codegen`.\n"
                f"  expected: {fresh_files}\n"
                f"  actual:   {committed_files}"
            )
            return

        for name in fresh_files:
            fresh_content = (tmp_dir / name).read_text(encoding="utf-8")
            committed_content = (generated_dir / name).read_text(encoding="utf-8")
            if fresh_content != committed_content:
                errors.append(
                    f"ts-rs drift in packages/game-sdk/src/generated/{name}; run `pnpm run codegen`."
                )

        barrel_path = generated_dir / "index.ts"
        if not barrel_path.is_file():
            errors.append("Missing packages/game-sdk/src/generated/index.ts; run `pnpm run codegen`.")
        else:
            barrel_text = barrel_path.read_text(encoding="utf-8")
            for name in fresh_files:
                stem = name[:-3]
                if f"'./{stem}.js'" not in barrel_text and f"'./{stem}'" not in barrel_text:
                    errors.append(
                        f"packages/game-sdk/src/generated/index.ts is missing export for `{name}`; run `pnpm run codegen`."
                    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Validate GameHub v2 manifests, EN/RU locale parity, game UI invariants, and codegen drift."
    )
    parser.add_argument(
        "--skip-codegen",
        action="store_true",
        help="Skip OpenAPI and ts-rs codegen drift checks.",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Print additional informational output.",
    )
    args = parser.parse_args()

    errors: list[str] = []

    # 1. Hub locales parity
    hub_ok = check_locale_pair(
        REPO_ROOT / "apps/web/src/locales/en.json",
        REPO_ROOT / "apps/web/src/locales/ru.json",
        "apps/web/src/locales",
        errors,
    )
    print(f"[{'OK' if hub_ok else 'FAIL'}] Hub EN/RU locale parity (keys & {{{{placeholders}}}})")

    # 2. Self-contained games (manifests, per-game locales, forbidden UI patterns)
    before_games = len(errors)
    game_count = check_games(errors, args.verbose)
    games_ok = len(errors) == before_games
    print(f"[{'OK' if games_ok else 'FAIL'}] Self-contained game manifests, locales & UI checks ({game_count} game(s))")

    # 3. Codegen drift (OpenAPI + ts-rs)
    if args.skip_codegen:
        print("[SKIP] OpenAPI & ts-rs codegen drift checks (--skip-codegen)")
    else:
        before_openapi = len(errors)
        check_openapi_drift(errors)
        print(f"[{'OK' if len(errors) == before_openapi else 'FAIL'}] OpenAPI schema drift (apps/api vs packages/api-client)")

        before_ts = len(errors)
        check_ts_rs_drift(errors)
        print(f"[{'OK' if len(errors) == before_ts else 'FAIL'}] ts-rs bindings drift (crates/game-core vs packages/game-sdk)")

    if errors:
        print("\nProject check failed with the following issues:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print("\nAll project checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
