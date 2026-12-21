# GameHub v2 — Пошаговый план реализации MVP (MVP_PLAN.md)

План разбит на **7 последовательных фаз** (Rust Workspace + WASM Shared Engines + React 19). Каждая фаза завершается зелёными автотестами, `cargo clippy` и проверками качества.

---

## Фаза 0: Каркас монорепы (Rust + WASM + pnpm), тулинг и Docker/CI
**Цель:** чистая рабочая монорепа, где поднимаются `apps/api` (Axum), `apps/web` (Vite + React 19), PostgreSQL 18 и Valkey 9, собирается тестовый WASM-крейт и проходят все базовые проверки CI.

1. Инициализировать корневой `Cargo.toml` workspace (`apps/api`, `crates/game-core`, `games/*/engine`) с жёсткими workspace-линтами (`clippy::unwrap_used = "deny"`, `clippy::expect_used = "deny"`) и авто-регистрацией игровых плагинов (`inventory`/`build.rs`).
2. Инициализировать `apps/api`: `axum`, `tokio`, `tower-http` (`precompressed_br`/`gzip` + `Cache-Control: immutable` + security headers CSP/`Referrer-Policy`), `sqlx` (postgres 18 + migrate + uuid + chrono + json + offline `.sqlx/`), `fred` (Valkey 9), `idwick-sdk` (`0.6.0`, `features = ["axum"]`), `utoipa`, `ts-rs`, `postcard`, `zstd`, `aho-corasick`, `resvg`, `serde`, `thiserror`, `anyhow`, `tracing`, `sentry` (GlitchTip), `clap` (подкоманда `--export-openapi` без подключения к БД).
3. Инициализировать `crates/game-core` (общий детерминированный `ChaCha8Rng`, `getrandom` с `wasm_js`, `postcard`-совместимый `ReplayLog`, `GameError`, `Glicko2`, `ts-rs` типы) и отдельный профиль **`[profile.wasm-release]`** (`lto = true`, `opt-level = "z"`, `panic = "abort"` — только для WASM; сервер остаётся на `panic = "unwind"`).
4. Инициализировать `pnpm-workspace.yaml` (`apps/*`, `packages/*`, `games/*`), `biome.json`, `justfile` (`just dev`, `just wasm`, `just codegen`, `just sqlx-prepare`, `just check`) и `apps/web` (React 19, Vite, `vite-plugin-wasm`, Tailwind CSS v4, `shadcn/ui`, `lucide-react`, TanStack Router, TanStack Query с отключением polling на скрытой вкладке, `zustand`, `zod`, `@idwick/sdk`, PWA-манифест).
5. Создать `packages/game-sdk` (контракт `GameSDK v2`, нативный Web Audio модуль, `sdk.haptics`, `useGameLoop`, `HiDpiCanvas`, `ts-rs` типы) и `packages/api-client` (генерация из `apps/api --export-openapi` → `@hey-api/openapi-ts`).
6. Настроить `compose.yaml` (`postgres:18` + `valkey:9`), multi-stage `Dockerfile` (двухтаргетный `cargo-chef` + `wasm-pack` + `wasm-opt -Oz` + `pnpm` + pre-compression `.br`/`.gz` + кириллические шрифты для `resvg` → `debian:bookworm-slim`), скрипты `scripts/build-wasm` и `scripts/check-project` (EN/RU паритет, `game.json`, OpenAPI & `ts-rs` drift), а также `.github/workflows/ci.yml` (`cargo-nextest`) + публикацию в GHCR.

**DoD Фазы 0:** `/api/v1/health` отвечает `200 OK` (с проверкой PG и Valkey), `apps/web` успешно импортирует тестовую функцию из WASM, Docker-образ собирается, `cargo clippy` / `cargo test` / `pnpm typecheck` / `check-project` зелёные.

---

## Фаза 1: Авторизация (`idwick` Rust SDK + `ws_ticket`), каталог игр и базовый App Shell
**Цель:** гость и авторизованный через `idwick` пользователь могут работать с платформой, переключать EN/RU и Dark/Light и видеть каталог игр.

1. **Backend (`apps/api`):**
   - SQLx-миграция 0001: таблицы `users` (включая `role`, `profile_json`, поля санкций `is_banned`/`banned_until`/`chat_muted_until`/`leaderboard_banned`, `daily_streak`, `streak_freezes_left`, `streak_freeze_reset_at`), `games` (с `engine_version`, `current_season_id`, `modes[].sort_order`), `platform_settings`.
   - Модуль `core/auth.rs` + `modules/auth`: интеграция **`idwick-sdk` (`0.6.0`, `features = ["axum"]`)**, Axum-экстракторы `AuthUser`, `OptionalAuth` (User | Guest), `ModeratorUser`, `AdminUser` (per-client RBAC `user_client_roles`), upsert локальной проекции `users`, `POST /api/v1/auth/telegram-miniapp` (`exchange_telegram_miniapp` для бесшовного входа из Telegram Mini App), `PATCH /api/v1/me/profile`, выдача одноразовых 15с `ws_ticket` (`POST /api/v1/ws/ticket` с атомарным `GETDEL`).
   - Модуль `modules/catalog`: чтение `games/*/game.json` при старте → sync в PG (с сохранением админских оверрайдов), эндпоинты `GET /api/v1/me`, `GET /api/v1/games`, `GET /api/v1/games/{slug}`.
   - Экспорт OpenAPI → генерация `packages/api-client`.
2. **Frontend (`apps/web`):**
   - Подключение `AuthAdapter` (`@idwick/sdk` PKCE в браузере + `Telegram.WebApp.initData` в Telegram Mini App + гостевой `guest_id`).
   - **Dual-Launch Link Resolver:** маппинг `startapp` (`j_CODE`, `g_slug`, `c_slug__id`, `d`, `u_name`) ↔ веб-маршруты `TanStack Router` + TMA lifecycle (`ready`, `expand`, `disableVerticalSwipes`, `requestFullscreen`, `contentSafeAreaInset`, `BackButton`, `HapticFeedback`).
   - Адаптивный **App Shell** (Modern Arcade / Clean-Contrast): компактный Topbar (Desktop) + Bottom Tab Bar (Mobile), переключатели EN/RU и Dark/Light/System.
   - Базовая главная `/` (каталог, фильтры, поиск) и страница `/profile` со ссылкой на управление аккаунтом/Passkeys/2FA в `id.nvclab.com`.

**DoD Фазы 1:** тесты на OIDC/JWKS (валидный/просроченный/поддельный JWT, guest fallback, admin guard) и catalog API зелёные; 100% EN/RU паритет.

---

## Фаза 2: Игровое ядро — `GameRun`, Лидерборды, Облачные сейвы, Античит и `GamePlayerPage`
**Цель:** полный сквозной цикл запуска игры, верификации результата, записи рекордов и облачных сохранений.

1. **Backend (`modules/runs`, `modules/anticheat`):**
   - SQLx-миграция 0002: `game_runs` (с `engine_version`, `season_id`, `replay_sha256`, выборочным `replay_blob` `BYTEA`, покрывающими индексами под `weekly`/`daily`), `best_scores` (с `season_id`), `user_game_stats` (`playtime_sec`, `sessions_count`, `last_played_at`), `game_saves` (с `revision` для Optimistic Locking и лимитом 256 КБ).
   - Выдача и атомарное потребление (`GETDEL`) `run_token` в Valkey (`POST /api/v1/runs/start`, `POST /api/v1/runs/submit`).
   - Trait `GameValidator` + реестр валидаторов по `slug` (изоляция CPU-реплеев через `Semaphore` + `spawn_blocking`, лимит HTTP 64 КБ / `zstd` `max_decoded_size = 128 КБ`, бинарный формат `postcard` + `zstd`).
   - Лидерборды на **Valkey `ZSET` rank-index** (`ZRANK`/`ZREVRANK` по `sort_order: asc | desc` для точного места `#N из M` и соседей + авто-прогрев `all_time` из `best_scores` и `weekly`/`daily` из `game_runs` + `Cache-Control: public, s-maxage=15, stale-while-revalidate=30`), история матчей (`GameRun` по Match ID + выдача `replay_blob` с защитой Daily до 00:00 UTC), облачные сохранения (`GET/PUT /api/v1/games/{slug}/save` с `409 Conflict`).
2. **Frontend (`packages/game-sdk`, `apps/web`):**
   - Реализовать `packages/game-sdk` с чистыми namespaces (`env`, `auth`, `t`, `hud`, `runs`, `saves`, `room`, `audio`, `haptics`, `input`, `ads` — по умолчанию `disabled`-адаптер), умным `SaveManager` (IndexedDB + 30с debounce + системный диалог `409 Conflict`), нативным Web Audio, абстрактными `GameAction` и готовыми компонентами (`<HiDpiCanvas />`, `<TouchDPad />`, `<ArcadeButtons />`, `useGameLoop`).
   - Тонкий `GamePlayerPage` (`/games/$slug`): сворачиваемый верхний HUD, стандартные системные оверлеи Паузы и Game Over (место `#N`, +XP, ачивки, «Ещё раз», «Вызов на сид»), lazy-load бандла и `.wasm`, Drawer с режимами, лидербордом и историей матчей.
   - Страница `/leaderboards` (фильтры `Все` / `Только друзья` / `Соседи вокруг меня`) и кнопка **«Вызов на тот же сид»** (`/games/$slug?challenge=$runId`).
   - Глобальные настройки игрока (`/settings`: звук, haptics, ремап клавиш, мобильная раскладка, colorblind/reduced-motion, избранные игры, приватность; локальные настройки переносятся в профиль при первом входе через `idwick`).

**DoD Фазы 2:** интеграционные тесты на `startRun` → `submitRun` (`verified`/`flagged`/`rejected`), раздельные desktop/mobile лидерборды, облачные сейвы и гостевые ограничения.

---

## Фаза 3: Мета-геймплей — Daily Challenge, XP, Уровни и Ачивки
**Цель:** полная мета-прогрессия, встроенная в каждый завершённый заезд/матч.

1. **Backend (`modules/daily`, `modules/progression`):**
   - SQLx-миграция 0003: `daily_challenges`, `achievements` (`one_shot`/`tiered`/`secret`), `user_achievements`, `seasonal_xp`, `user_unlocks` (единый инвентарь рамок/титулов/бейджей/кубков), `notifications` + внутренняя шина `DomainEvent` (`core/events.rs`).
   - Детерминированный генератор сида дня (`HMAC-SHA256`), эндпоинты `GET /api/v1/daily/today`, `GET /api/v1/daily/{date}/leaderboard`, `GET /api/v1/daily/archive/{date}` (тренировочный сид без рейтинга).
   - Движок **вечного + сезонного XP/уровней** (порог `>= 15s` против фарма, дневной soft-cap, косметические награды по уровням, **сезонный лидерборд по уровню/XP** в Valkey `ZSET`, расчёт серий + автоматическое списание `streak_freezes_left`).
   - Модульный движок ачивок: парсинг декларативных `achievements[]` из `games/*/game.json` + платформенные ачивки, расчёт `%` редкости (кэш Valkey 10 мин), опциональный Rust-хук и автопроверка после `GameRun` / `MatchOutcome`.
   - Серверная генерация PNG OG-карточек (`resvg`) и инъекция `<meta property="og:*">` для профилей и вызовов.
2. **Frontend:**
   - Hero-блок Daily Challenge и двойной прогресс (вечный + сезонный уровень) на главной `/`.
   - Страница `/daily` (сегодняшние челленджи, стрик, **«Заморозка стрика»**, архив прошлых Daily для тренировки, дневные лидерборды) и вкладка **сезонного топа по уровню** в `/leaderboards`.
   - Витрина ачивок (3 → 5 слотов, ступенчатые прогресс-бары, секретные, `%` редкости, выбор рамки/акцента/титула, значки прошлых сезонов) и история матчей с копируемым Match ID на `/profile` и `/u/$username`.
   - Тост-уведомления и **In-app «Колокольчик»** (`notifications`).

**DoD Фазы 3:** прохождение Daily попадает в дневной топ, начисляются XP, уровень и ачивки; все правила покрыты unit/integration-тестами.

---

## Фаза 4: 3 соло-игры ядра на Shared Rust Engine (WASM + Native)
**Цель:** `snake`, `2048` и `tetris` с единым Rust-движком в браузере (WASM) и на сервере (античит).

1. **`games/snake/` (`game.json`, `locales/`, `engine/`, `ui/`):**
   - Pure Rust движок в `games/snake/engine/` (`classic`, `wrap`, детерминированный `ChaCha8Rng`, реплей инпутов) + unit-тесты + WASM-биндинги.
   - Тонкий React UI (`games/snake/ui/`) + свайпы/тач + HUD + `ReplayView`.
   - Авторегистрируемый серверный `GameValidator` вызывает тот же `engine::replay(seed, inputs)` для 100% точной верификации.
2. **`games/2048/` (`game.json`, `locales/`, `engine/`, `ui/`):**
   - Pure Rust движок в `games/2048/engine/` (`classic` 4×4, `big` 5×5, детерминированный спавн плиток) + unit-тесты + WASM.
   - Тонкий React UI с плавной анимацией плиток и свайпами + `ReplayView`.
   - Авторегистрируемый серверный `GameValidator` через `engine::replay(seed, moves)`.
3. **`games/tetris/` (`game.json`, `locales/`, `engine/`, `ui/`):**
   - Pure Rust движок в `games/tetris/engine/` (SRS-вращения, 7-bag `ChaCha8Rng`, `marathon` `desc`, `sprint` 40 lines `asc`) + unit-тесты + WASM.
   - Тонкий React UI + адаптивные мобильные `onPointerDown` контролы + `ReplayView` (в Web Worker).
   - Авторегистрируемый серверный `GameValidator` (`deterministic_replay` по бинарному логу `(delta_tick, action_bits)` через `engine::replay`).
4. Подключить все 3 игры к Daily Challenge и игровым ачивкам.

**DoD Фазы 4:** все 3 игры работают на Desktop и Mobile, Rust unit-тесты и серверные античит-тесты (включая подделку скоров и рассинхрон сидов) проходят.

---

## Фаза 5: Универсальный Room Engine (Valkey), Social Layer, Glicko-2 и `tic-tac-toe` / Gomoku
**Цель:** высокопроизводительный кросс-воркерный мультиплеер с комнатами, публичными лобби, Quick Match, друзьями, presence, инвайтами, чатом и рейтингом.

1. **Backend (`modules/realtime`, `modules/social`, `modules/rating`):**
   - SQLx-миграция 0004: `friendships`, `pvp_matches`, `match_participants`, `pvp_ratings`, `pvp_rating_history`, `ai_brain_states`, `notification_channels`, `user_reports`.
   - **Единый мультиплексированный `/ws`** (версионированный конверт `v: 1` с `reload_required`, авторизация по атомарному `GETDEL` 15с `ws_ticket` или `guest_id` + HMAC `guest_seat_token`, проверка `Origin`, `max_message_size`, bounded send-queue, multi-tab safe `presence:user:{id}:conns`, мгновенный разрыв при бане).
   - Универсальный `RoomEngine` на `tokio` + Valkey (`RoomPhase`: Lobby/Active/RoundEnd/Finished, смена игры/режима прямо в комнате с переводом лишних в очередь зрителей, передача хоста, кик/бан, Ready Check, таймеры через `room:timers` ZSET, `room:*` state в `postcard` + fencing lock + `seq` + типизированный `project_state` Fog of War + реконнект 60с + рематч + rate-limited мини-чат с NFC/`aho-corasick` фильтром и эмодзи).
   - Публичные лобби (`lobby:public:*`) и очередь Quick Match (`matchmaking:*`), OG-карточки для `/join/$code`.
   - Друзья (`modules/social` + чёрный список + H2H-статистика из `match_participants` в `/profile` и `/u/$username`) и короткие ссылки `/join/{code}`.
   - Многоканальные уведомления: **Web Push (VAPID с SSRF allowlist)** + **Telegram-бот (Webhook + `X-Telegram-Bot-Api-Secret-Token`, 128-бит CSPRNG deep-link с подтверждением ника, дублирование инвайтов с кнопкой запуска нативно в Telegram Mini App `t.me/<bot>/<app>?startapp=j_CODE`)**.
   - Модульный движок рейтингов `trait RatingStrategy` (`crates/game-core` + `modules/rating`: `Glicko2Duel`, `Glicko2Ffa`, `SeasonalPoints`, задел под `OpenSkillTeam`) на базе `game.json` (`mode.rating.strategy` + `pvp_ratings.params_json`) — Ranked строго для Quick Match и публичных лобби (приватные комнаты = Casual + H2H).
2. **`games/tic-tac-toe/` (`game.json`, `locales/`, `engine/`, `ui/` — 3×3 и 15×15 Gomoku):**
   - Pure Rust движок правил + быстрый ИИ в `games/tic-tac-toe/engine/` (alpha-beta/эвристики): в Casual-режиме запускается в браузерном **WASM Web Worker** (0% нагрузки на сервер), в Ranked — нативно на сервере в ограниченном пуле `spawn_blocking` с персистентным `ai_brain_states` в PG.
   - Авторегистрируемые `RoomGameHandler` и `GameValidator` (`server_authoritative_only`).
   - Тонкий React UI (локально, против ИИ в Web Worker / Ranked, PvP онлайн, поддержка `/join/CODE`).
3. **Frontend:**
   - Страницы `/lobby`, `/join/$code`, `/friends`.
   - Живые тост-инвайты с кнопкой «Принять», мини-чат и эмодзи в лобби, ELO в профиле и лидербордах.

**DoD Фазы 5:** 2 игрока (гость в Casual, авторизованные в Ranked) играют через ссылку, публичное лобби, инвайт и Quick Match; реконнект сохраняет место; Glicko-2 и `GameRun` пишутся сервером; тесты на Fog of War и rate-limit чата зелёные.

---

## Фаза 6: Модульная админ-панель, GlitchTip, PWA-полировка и продакшен-релиз
**Цель:** готовность к выкладке в homelab через GHCR + Komodo + Infisical + `infra-ingress`.

1. **Модульная админ-панель (`/admin`, RBAC `Admin` + `Moderator` через `idwick` claims):**
   - SQLx-миграция 0005: `announcements`, `redeem_codes`, `redeem_code_claims`, `moderation_logs`.
   - Вкладки: `Overview` (Dashboard метрик, топ античит-причин, ошибки доставки Push/TG, Maintenance Mode, Feature Flags, `ads_config`, прогрев Valkey ZSET, сброс OG-кэша, пересинхронизация `game.json`, тест Telegram-бота), `Games & Seasons` (вкл/выкл игр и режимов, фичеринг, новый `season_id`), `Daily & Events` (расписание/перегенерация Daily, EN/RU анонсы и рассылка в колокольчик, «×2 XP» ивенты, промокоды `Redeem Codes`, ручная выдача XP/титулов/ачивок), `Anti-Cheat` (разбор флагов + изолированный WASM Replay Viewer в Web Worker + пересчёт ZSET), `Reports & Rooms` (жалобы с `evidence_snapshot_json`, монитор live-комнат с закрытием, редактор стоп-слов чата), `Users` (гранулярные санкции + `Purge user scores`, просмотр/сброс `game_saves`, восстановление стрика, kick из `/ws`, анонимизация аккаунта), `Audit Log`.
2. **Наблюдаемость и PWA:**
   - Подключение GlitchTip (`sentry` Rust + `@sentry/react`).
   - Проверка PWA-установки и мобильной адаптации (без `overflow-x`, корректные safe-area отступы).
3. **Финальная верификация и деплой:**
   - Полный прогон CI: `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`, `wasm-pack`, `pnpm typecheck/test/build`, `scripts/check-project`, smoke E2E на Playwright.
   - Сборка production-образа в GHCR, секреты в Infisical, деплой в Komodo за единым `infra-ingress` Caddy.

**DoD Фазы 6:** GameHub v2 работает в продакшене, авторизация через `id.nvclab.com` проверена, ошибки летят в GlitchTip, все 4 игры ядра, Daily, PvP, друзья, XP/ачивки и админка стабильно работают.
