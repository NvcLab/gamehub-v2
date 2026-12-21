# GameHub v2 — Гайд автора игр и спецификация `game.json` (`GAME_AUTHORING.md`)

**Принцип:** 1 папка = вся игра целиком (`games/<slug>/`) с нулевой ручной регистрацией на фронтенде и бэкенде.

---

## 1. Структура папки игры

```text
games/<slug>/
├── game.json                 # Single Source of Truth (читается Vite и apps/api)
├── locales/
│   ├── en.json               # 100% паритет ключей и {{placeholders}} с ru.json
│   └── ru.json
├── assets/                   # Опционально (спрайты, .ogg/.mp3 -> /assets/games/<slug>/*)
├── engine/                   # Опциональный Rust-крейт (WASM + native server validator / RoomHandler / AI)
│   ├── Cargo.toml
│   └── src/
│       ├── lib.rs            # Чистая логика + unit-тесты
│       ├── wasm.rs           # #[cfg(feature = "wasm")] wasm-bindgen экспорты
│       └── server.rs         # #[cfg(feature = "server")] GameValidator / RoomGameHandler + inventory::submit!
└── ui/
    ├── index.tsx             # default export Game({ sdk }) + опц. ReplayView({ sdk, blob })
    └── *.tsx / *.ts          # Тонкие UI-компоненты, рендер (Canvas / React+motion / PixiJS)
```

---

## 2. Полная спецификация `games/<slug>/game.json`

```json
{
  "slug": "tetris",
  "version": "1.0.0",
  "engineVersion": 1,
  "category": "puzzle",
  "icon": "Grid2x2",
  "accent": "violet",
  "displayMode": "standard",
  "defaultEnabled": true,
  "sortOrder": 20,
  "supportedDevices": ["desktop", "mobile"],
  "tags": ["puzzle", "arcade", "daily", "tetris", "тетрис"],
  "anticheat": {
    "strategy": "deterministic_replay",
    "minDurationMs": 15000,
    "minScoreForXp": 100
  },
  "saves": {
    "enabled": false,
    "schemaVersion": 1
  },
  "multiplayer": {
    "enabled": false,
    "minPlayers": 2,
    "maxPlayers": 2,
    "supportsSpectators": false,
    "supportsAi": false
  },
  "modes": [
    {
      "id": "marathon",
      "sortOrder": "desc",
      "scoreUnit": "points",
      "dailyEligible": true,
      "splitDeviceLeaderboard": true,
      "rating": { "strategy": "none" },
      "locales": {
        "en": { "title": "Marathon", "description": "Endless blocks with rising speed." },
        "ru": { "title": "Марафон", "description": "Бесконечный режим с ростом скорости." }
      }
    },
    {
      "id": "sprint",
      "sortOrder": "asc",
      "scoreUnit": "time_ms",
      "dailyEligible": true,
      "splitDeviceLeaderboard": true,
      "rating": { "strategy": "none" },
      "locales": {
        "en": { "title": "Sprint 40", "description": "Clear 40 lines as fast as possible." },
        "ru": { "title": "Спринт 40", "description": "Соберите 40 линий как можно быстрее." }
      }
    }
  ],
  "defaultSettings": {
    "ghostPiece": true,
    "gridLines": true
  },
  "achievements": [
    {
      "id": "tetris_first_tetris",
      "kind": "one_shot",
      "xpReward": 75,
      "icon": "Zap",
      "rule": { "metric": "metadata.tetrises", "op": ">=", "target": 1 },
      "locales": {
        "en": { "title": "Clean Sweep", "description": "Clear 4 lines at once." },
        "ru": { "title": "Тетрис!", "description": "Уберите 4 линии за один ход." }
      }
    },
    {
      "id": "tetris_sprint_master",
      "kind": "tiered",
      "icon": "Timer",
      "tiers": [
        { "tier": 1, "target": 120000, "xpReward": 100 },
        { "tier": 2, "target": 90000, "xpReward": 200 },
        { "tier": 3, "target": 60000, "xpReward": 400 }
      ],
      "rule": { "modeId": "sprint", "metric": "score", "op": "<=" },
      "locales": {
        "en": { "title": "Speedrunner", "description": "Finish Sprint 40 faster than target time." },
        "ru": { "title": "Спидраннер", "description": "Пройдите Спринт 40 быстрее целевого времени." }
      }
    }
  ]
}
```

### Поля и допустимые значения
- **`icon`:** имя иконки из `lucide-react` (валидируется `scripts/check-project`).
- **`accent`:** `emerald | amber | violet | indigo | rose | cyan | orange | sky`.
- **`displayMode`:** `standard` (центрированная игровая область с тонким HUD) | `immersive` (100% viewport для 2D/2.5D симуляторов).
- **`anticheat.strategy`:** `deterministic_replay` | `invariants` | `server_authoritative`.
- **`modes[].sortOrder`:** `desc` (больше = лучше) | `asc` (меньше = лучше, напр. `time_ms`).
- **`modes[].scoreUnit`:** `points` | `time_ms` | `coins` | `elements` | `rating`.
- **`modes[].rating.strategy`:** `none` | `glicko2_1v1` | `glicko2_ffa` | `openskill_team` | `seasonal_points`.

---

## 3. Контракт Rust-движка (`games/<slug>/engine/`)

1. **Запрет зависимостей от платформы в ядре:**
   - В `src/lib.rs` только чистый Rust + `game-core` (`DeterministicRng`, `ReplayLog`, `RoomGameHandler`, `GameCoreError`). Никаких `std::time::Instant`, `rand::thread_rng()`, `axum`, `sqlx` или `web-sys`.
   - Запрещены `.unwrap()`, `.expect()`, `panic!()` (наследуются `[lints] workspace = true`).
2. **Feature flags в `games/<slug>/engine/Cargo.toml`:**
   - `wasm = ["dep:wasm-bindgen", "game-core/wasm"]` — собирается в `pkg/` через `wasm-pack --profile wasm-release` (`opt-level = "z"`, `lto = true`, `panic = "abort"`) + `wasm-opt -Oz`.
   - `server = ["dep:inventory"]` — подключается в `apps/api` и регистрирует `GameValidator` / `RoomGameHandler` без правки центральных роутеров.
3. **Античит и `ReplayLog`:**
   - Для `deterministic_replay` движок реализует `pub fn replay(mode_id: &str, seed: &str, log: &ReplayLog) -> Result<ReplayResult, GameCoreError>`.
   - Та же функция используется на сервере (верификация `score` и `metadata_json`) и в браузерном Web Worker (`ReplayView`).
4. **Fog of War для PvP:**
   - Любая PvP-игра определяет отдельный тип `ProjectedState` и покрывает `project_state(&state, None)` и `project_state(&state, Some(other_seat))` unit-тестами, доказывающими отсутствие скрытых полей.

---

## 4. Контракт тонкого UI (`games/<slug>/ui/`)

1. **Стартовый цикл соло-игры (15 строк):**
   - Вызвать `const { runToken, seed } = await sdk.runs.start()` (для гостей вернёт локальный `seed` и `runToken: null`, 0 запросов к серверу).
   - Вызвать `sdk.hud.setPlaying(true)`, `sdk.replay.reset()`, инициализировать WASM-движок через `loadGameWasm(...)`.
   - Обновлять счёт через `sdk.hud.setScore(score)` (без собственного верхнего хедера).
   - Подписаться на `sdk.input.onAction(...)` (уже с ремапом `KeyboardEvent.code`, `KeyF` зарезервирован за Fullscreen) и `sdk.hud.onPauseChange` / `sdk.hud.onRestart`.
   - При завершении: `sdk.hud.setPlaying(false)` → `const res = await sdk.runs.finish({ runToken, score, durationMs, replay: sdk.replay.encode(), metadata })` → `sdk.hud.showSummary(...)`.
2. **Стартовый цикл долгого симулятора / Idle:**
   - При маунте: `const loaded = await sdk.saves.load<MyState>(SCHEMA_VERSION)` → применить `loaded.elapsedSec` для оффлайн-прогресса.
   - На значимых изменениях: `sdk.saves.save(state, SCHEMA_VERSION)` — `SaveManager` сам пишет в IndexedDB, дебаунсит облако и решает `409 Conflict`.
   - Опционально: `sdk.ads.isRewardedAvailable('boost')` → `sdk.ads.showRewarded('boost')` (мягко скрывается, если реклама выключена или AdBlock).
3. **Стартовый цикл PvP-игры:**
   - Обернуть поле в `<RoomShell sdk={sdk}>...</RoomShell>` — чат, эмодзи, список мест, Ready Check, смена игры хостом, таймер хода и рематч уже внутри. Игра рисует только поле и шлёт `sdk.room.sendAction(...)`.
4. **Запрещено внутри игр:**
   - Нельзя хардкодить строки (только `sdk.t('...')`), использовать `e.key` вместо `sdk.input` / `e.code`, перехватывать `KeyF`, создавать горизонтальный скролл (`overflow-x`), писать прямые `fetch` к `/api/*` в обход `sdk`.

---

## 5. Чек-лист добавления новой игры

1. `just new-game <slug> --template arcade|simulator|pvp` (создаёт `game.json`, `locales/{en,ru}.json`, `engine/`, `ui/`).
2. Реализовать чистый `engine/` + unit-тесты (`cargo nextest run -p game-engine-<slug>`).
3. Собрать WASM (`just wasm <slug>`) и реализовать тонкий `ui/index.tsx` (+ опц. `ReplayView`).
4. Добавить переводы в `locales/en.json` и `locales/ru.json` (100% паритет).
5. Прогнать `just check` (проверяет схему `game.json`, валидность иконки `lucide-react`, EN/RU паритет, `cargo clippy -- -D warnings`, `tsc`, `biome`, unit-тесты и размер `.wasm`).
