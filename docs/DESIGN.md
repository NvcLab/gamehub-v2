# GameHub v2 — Спецификация и архитектура (DESIGN.md)

**Статус:** Согласовано по итогам интервью  
**Репозиторий:** `NvcLab/gamehub-v2`  
**Референс v1 (только для переноса логики игр/ассетов):** `NvcLab/gamehub`  
**Дата:** 2026-12-21

---

## 1. Продуктовое видение и ключевые принципы

**GameHub v2** — универсальная модульная браузерная игровая платформа экосистемы NvcLab, ориентированная на быстрый вход, соревновательный прогресс и комфортную игру с друзьями и компаниями на любых устройствах.

### 1.1 Ключевые продуктовые опоры
1. **Мгновенный гостевой вход (Zero-friction Guest Play):**
   - Любой пользователь может открыть платформу и начать играть в 1 клик без регистрации, включая Casual PvP-комнаты по invite-ссылке.
   - Для гостей (`sdk.isGuest === true`) отключены: запись в лидерборды, облачные сохранения, XP/уровни, ачивки, Ranked ELO и добавление друзей. Интерфейс ненавязчиво предлагает войти через `idwick`, чтобы сохранить прогресс.
2. **Полная мета-прогрессия с первого дня MVP:**
   - **Лидерборды:** раздельные (`desktop` / `mobile`) и общие (`all`), по играм, режимам и периодам (`all_time`, `weekly`, `daily`).
   - **История матчей (`GameRun`):** каждый завершённый рейтинговый заезд/матч фиксируется с уникальным копируемым Match ID, метриками и вердиктом античита.
   - **Daily Challenge:** ежедневные вызовы с единым серверным детерминированным `seed` дня и дневным лидербордом (в MVP — для `snake`, `2048`, `tetris`).
   - **XP, уровни и ачивки:** сквозной игровой профиль (XP за завершённые матчи, Daily, победы в PvP, серии/стрики) + система достижений (общих и игровых).
   - **Облачная синхронизация прогресса:** единый API сохранений (JSONB + версионирование схемы) для игр с долгой прогрессией.
3. **PvP для дуэлей и компаний + удобные инвайты:**
   - Универсальный серверный Room Engine на базе Rust (`tokio` + `axum::extract::ws`) и Valkey, рассчитанный сразу на **2..N игроков**, **Fog of War** (персонализированная проекция состояния по месту игрока) и **наблюдателей (spectators)**.
   - Все сценарии входа: приватные комнаты по короткому коду/ссылке (`/join/CODE`), 1-клик приглашения друзей онлайн, публичный список открытых лобби и очередь **Quick Match**.
4. **Self-Contained Games + Shared Rust Engine (WASM + Native):**
   - **1 папка = вся игра целиком (`games/<slug>/`):** внутри лежат `game.json`, `locales/{en,ru}.json`, `engine/` (опциональный Rust-крейт с `Cargo.toml`, компилируемый в WASM для клиента и нативно в `apps/api`) и `ui/` (тонкий React/Canvas/Pixi слой).
   - **Zero-touch auto-discovery:** фронт находит игры через Vite `import.meta.glob`, бэкенд включает `"games/*/engine"` в Cargo workspace и авторегистрирует `GameValidator` / `RoomGameHandler` через `inventory` / `build.rs`. Один и тот же Rust-движок на клиенте и сервере гарантирует 100% математический паритет для античита и PvP.
5. **Dual-Launch: Mobile-first PWA + Telegram Mini App (без offline-sync):**
   - Одно и то же приложение (`apps/web`) и одни и те же игры (`games/<slug>/`) нативно работают и в обычном браузере / PWA (`manifest.webmanifest`, иконки, `viewport-fit=cover`), и внутри **Telegram Mini App** (`core.telegram.org/bots/webapps`, Bot API 8.0+).
   - В Telegram автоматически включаются `requestFullscreen()`, `disableVerticalSwipes()`, `safeAreaInset` / `contentSafeAreaInset`, синхронизация `BackButton` с `TanStack Router` и нативный `HapticFeedback`.
   - Единая система ссылок (Web URL ↔ `https://t.me/<bot>/<app>?startapp=...`) позволяет открывать любую игру, комнату или вызов и в браузере, и нативно в Telegram.
   - Осознанный отказ от сложного offline-sync (для честности античита и простоты кэш-инвалидации).
6. **Чистый старт (Zero Legacy Migration):**
   - БД GameHub v2 создаётся с нуля без миграции данных из v1 (новая система идентификаторов `idwick sub`, новая схема XP/ачивок/ELO).

### 1.2 Что переносим из v1, а что отбрасываем

| Забираем из v1 | Отбрасываем навсегда |
|---|---|
| Модульный формат игр `games/<slug>/game.json` + `GameSDK` | 1900-строчные монолитные `index.tsx` (смешение логики и UI) |
| Строгий 100% EN/RU паритет ключей и плейсхолдеров | Самописный роутинг и ручной `fetch` без типизированного клиента |
| Раздельные/общие лидерборды `desktop` / `mobile` | Самописную авторизацию, Google OAuth, профили и пароли |
| Чистое разделение `engine/` и тонкого React UI | Хардкод мультиплеера под одну игру и хранение комнат в RAM процесса |
| Привязку к `KeyboardEvent.code` (EN/RU/UK раскладки) | Монолитный 1200-строчный `anticheat.py`, дублирование логики JS/Python и 83-КБ `AdminPage.tsx` |

---

## 2. Визуальный стиль, UX и навигация

### 2.1 Дизайн-язык: Modern Arcade / Clean-Contrast
- **Темы:** Dark по умолчанию + полноценная Light + System (CSS-токены `shadcn/ui` + Tailwind CSS v4).
- **Акценты:** нейтральные высококонтрастные поверхности платформы; каждая игра задаёт собственный `accent`-цвет (из `game.json`), который подсвечивает её карточку, бейджи и HUD.
- **Иконки:** исключительно `lucide-react` (единый стандарт с `shadcn/ui`).
- **Типографика и плотность:** крупные читаемые цифры (`tabular-nums` для счёта, таймеров, ELO и XP), минимум визуального шума, плавные микро-анимации.

### 2.2 Адаптивный App Shell и навигация
- **Desktop (`>= 768px`):** компактный Topbar — логотип, разделы (`Игры`, `Daily`, `Лобби`, `Лидерборды`, `Друзья`), быстрый индикатор входящих инвайтов, переключатель языка/темы и компактный профиль (аватар из `idwick`, текущий уровень/XP, меню аккаунта/админки).
- **Mobile (`< 768px`):** минимальная верхняя шапка (лого + статус/профиль) и фиксированный **Bottom Tab Bar** (5 вкладок: `Игры`, `Daily`, `Лобби`, `Топ`, `Друзья`).
- **Игровой экран (`GamePlayerPage`):**
  - Chrome платформы сворачивается в ультра-тонкий верхний HUD (назад, название/режим, счёт/таймер, пауза/рестарт, звук, fullscreen `KeyF`, быстрый инвайт в PvP).
  - Максимум площади экрана отдаётся игровой канве.
  - Выдвижная панель (Drawer/Sheet) для быстрого просмотра лидерборда, правил, истории матчей и переключения режима без ухода со страницы игры.

### 2.3 Ключевые экраны MVP
1. **Главная (`/`):**
   - Hero-блок **Daily Challenge дня** (таймер до сброса, прогресс/место игрока, кнопка «Играть сейчас»).
   - Блок **«Продолжить играть»** (последние запущенные игры + незавершённый сейв) и **Открытые лобби / Друзья онлайн**.
   - Компактная полоса прогресса профиля (уровень, XP, ближайшая ачивка) или мягкий баннер входа для гостей.
   - Каталог игр с фильтрами по жанрам, тегам (`solo`, `pvp`, `daily`) и поиском.
2. **Страница игры (`/games/$slug`):** тонкий HUD, lazy-loaded бандл игры (+ lazy-loaded `.wasm`), переключение режимов, inline-доступ к лидерборду и истории.
3. **Центр лобби и матчмейкинга (`/lobby` и `/join/$code`):** создание приватной/публичной комнаты, список открытых комнат, кнопка Quick Match, мгновенный вход по короткой ссылке `/join/CODE`.
4. **Daily Challenge (`/daily`):** серия дней (streak), сегодняшние испытания по играм, дневной топ.
5. **Лидерборды (`/leaderboards`):** единый фильтр по игре, режиму, платформе (`all` / `desktop` / `mobile`), периоду и рейтингу ELO.
6. **Друзья и инвайты (`/friends`):** список друзей с live-presence (`Онлайн`, `В лобби`, `Играет в Tetris`), входящие/исходящие заявки, 1-клик приглашение в игру.
7. **Профиль игрока (`/u/$username` и `/profile`):** аватар и имя из `idwick` (ссылка на настройки аккаунта/Passkeys/2FA в `id.nvclab.com`), уровень и XP, витрина ачивок, ELO по играм, история матчей (`GameRun`) с Match ID.
8. **Модульная админ-панель (`/admin`):** защищена RBAC через `idwick` claims (`gamehub:admin` и `gamehub:moderator`), разбита на 7 компактных вкладок:
   - **`Overview` (Dashboard & Ops):** онлайн сейчас, активные комнаты, матчи/24ч, DAU/WAU, счётчики открытых жалоб/флагов, топ причин срабатывания античита, статус PG/Valkey и ошибки доставки Web Push / Telegram-бота, глобальный баннер техработ (Maintenance Mode), **Feature Flags** без редеплоя (чат, гостевой PvP, Quick Match, Push/Telegram, запись рекордов) и рубильник **Rewarded Ads** (`ads_config`, по умолчанию выключен), сервисные кнопки (пересборка Valkey `ZSET` из PG, сброс кэша OG-карточек, пересинхронизация `game.json`, тест Telegram-бота).
   - **`Games & Seasons` (Admin):** вкл/выкл игр и отдельных режимов, фичеринг, порядок сортировки, старт нового `season_id` с архивацией прошлого сезона.
   - **`Daily & Events` (Admin):** расписание/сиды Daily Challenge, выбор игр дня, принудительная перегенерация, **Анонсы** (EN/RU баннеры с расписанием + рассылка в «Колокольчик»), временные **«×2 XP» ивенты** с таймером, **Промокоды (`Redeem Codes`)** на титулы/рамки/заморозки стрика (с лимитом активаций и сроком действия), ручная выдача кастомных титулов, ачивок или XP.
   - **`Anti-Cheat` (Admin/Mod):** очередь `flagged`-заездов со встроенным **WASM Replay Viewer**, подтверждение или аннулирование рекорда с автоматическим пересчётом Valkey `ZSET`.
   - **`Reports & Rooms` (Admin/Mod):** очередь жалоб (`user_reports`), монитор активных PvP-комнат в реальном времени (участники, статус, принудительное закрытие), редактор стоп-слов чата без редеплоя.
   - **`Users` (Admin/Mod):** поиск и гранулярные санкции с обязательной причиной (мут чата `chat_muted_until`, бан в лидербордах `leaderboard_banned`, полный бан `is_banned` / `banned_until`), плюс **инструменты поддержки (Admin):** `Purge user scores` в 1 клик с пересчётом Valkey `ZSET`, просмотр/экспорт/сброс сломанного `game_saves`, восстановление `daily_streak` / заморозок, принудительный kick из `/ws` и **анонимизация аккаунта** («Deleted Player»).
   - **`Audit Log` (Admin):** полный неизменяемый журнал `moderation_logs` всех действий админов и модераторов.

### 2.4 Пользовательские функции и продуктовые сценарии

1. **Профиль, витрина и приватность (`/u/$username`, `/settings`):**
   - **Витрина:** закрепление до 3–5 любимых ачивок, выбор титула/рамки (открываются по уровню/ачивкам), **счётчик наигранного времени (`playtime_sec`) и «Последний запуск»** по каждой игре + всего на платформе, блок **H2H-сравнения** при просмотре профиля другого игрока («Счёт 5:3 в Gomoku»).
   - **Тумблеры приватности:** скрыть онлайн-статус, принимать инвайты только от друзей, скрыть историю матчей от посторонних.
2. **Виральность и шаринг:**
   - **«Вызов на тот же сид» (Beat my score!):** кнопка после любого соло-заезда создаёт ссылку `/games/{slug}?challenge={runId}` — друг играет на том же `seed` в равных условиях и видит целевой счёт соперника прямо в HUD.
   - **Динамические OG-карточки:** серверный генератор OpenGraph-метатегов и PNG/SVG-карточек (ник, игра, счёт/ELO, код комнаты) для красивых превью в Telegram и Discord.
3. **Глобальные игровые настройки и доступность (хранятся локально + синхронизируются для авторизованных):**
   - Звук (Master / SFX громкость + быстрый mute) и тактильный отклик (**Haptics** / вибрация на мобильных).
   - Профиль управления: переназначение клавиш (WASD / Стрелки / кастом) и мобильная раскладка (свайпы vs экранные кнопки, левша/правша).
   - Доступность: `reduced-motion`, высокий контраст, **colorblind-friendly** палитры (в `tetris`, `2048` и т.д.).
   - **Избранные игры:** закрепление любимых игр вверху главной страницы.
4. **Многоканальные уведомления:**
   - **Live-тосты** в реальном времени (через `/ws`).
   - **In-app «Колокольчик»** (история инвайтов, заявок в друзья, открытых ачивок, ответов на вызовы).
   - **Web Push (VAPID)** в PWA (приглашения, ход соперника, сброс Daily).
   - **Telegram-бот:** привязка аккаунта через одноразовый deep-link `t.me/<bot>?start=<token>` → дублирование инвайтов (с inline-кнопкой «🎮 Присоединиться к комнате») и выбранных уведомлений в Telegram; пользователь гибко управляет каналами в `/settings`.
5. **Управление компанией в PvP-комнате:**
   - Смена игры и режима **прямо внутри комнаты** без пересоздания и повторного сбора друзей.
   - Права хоста: передача хоста, кик/бан из комнаты, настройка правил (таймер хода/раунда, Ranked/Casual, приватность).
   - **Ready Check** перед стартом, режим наблюдателя + кнопка **«Встать в очередь на следующий матч»**.
6. **Лидерборды, Соперники и Daily-удержание:**
   - Фильтры лидерборда: `Все`, **`Только друзья`**, **`Соседи вокруг меня`** (из Valkey `ZSET`).
   - Личная статистика **H2H** с друзьями по PvP-играм.
   - **Архив прошлых Daily Challenge** для тренировки (без записи в дневной рейтинг) и **«Заморозка стрика»** (1–2 бесплатные заморозки в месяц, автоматически спасают серию при пропуске 1 дня).
7. **Анти-токсичность и защита пользователя:**
   - **Чёрный список:** блокировка игрока скрывает его инвайты, заявки в друзья и сообщения в чате.
   - Локальный мут чата в комнате + серверный фильтр стоп-слов + кнопка **«Пожаловаться»** (на игрока / сообщение в чате / подозрительный рекорд → попадает в `/admin`).
8. **Конверсия гостя → `idwick` (100% Client-First без дыр в античите):**
   - Гости играют на **100% локально в браузере** (0 запросов на `startRun`/`submitRun`), без ретроактивной записи гостевых рекордов в лидерборд (полностью исключает офлайн-подбор `seed` и TAS-ботов).
   - При первом входе через `idwick` локальные настройки (звук, Haptics, ремап клавиш, доступность, избранные игры) автоматически синхронизируются в `users.profile_json` (`PATCH /api/v1/me/profile`).

---

## 3. Набор игр: MVP (Волна 1) и Волна 2

### 3.1 Волна 1 (MVP v2) — 4 эталонные игры-ядра
Каждая игра самодостаточна в `games/<slug>/` и содержит общий детерминированный Rust-движок (`games/<slug>/engine/`), компилируемый в WASM для клиента и подключаемый нативно в `apps/api`:

| Slug | Жанр | Режимы MVP (`sort_order`) | Античит | Daily | PvP / AI |
|---|---|---|---|---|---|
| `snake` | Arcade | `classic` (`desc`), `wrap` (`desc`) | `deterministic_replay` (1 Rust-движок) | Да | Нет |
| `2048` | Puzzle | `classic` 4×4 (`desc`), `big` 5×5 (`desc`) | `deterministic_replay` (1 Rust-движок) | Да | Нет |
| `tetris` | Puzzle | `marathon` (`desc`), `sprint` 40 lines (`asc` — меньше время лучше) | `deterministic_replay` (бинарный лог `(delta_tick, action_bits)`, 7-bag PRNG) | Да | Нет |
| `tic-tac-toe` | Board | `classic-3x3`, `gomoku-15x15` | `server_authoritative` | Нет | 1v1 PvP + Casual ИИ в WASM Web Worker / Ranked ИИ на сервере |

### 3.2 Волна 2 (после стабилизации ядра, без переделки архитектуры)
- Перенос тяжёлых игр с облачными сохранениями из v1: `alchemy`, `tower-defense`, `flower-shop` (платформа поддерживает как Rust/WASM, так и чистые TS-движки, если это целесообразнее для UI-тяжёлой игры).
- Новые мультиплеерные игры поверх уже готового Room Engine:
  - **Морской бой (Battleship 1v1)** — эталон Fog of War.
  - **Party-игры для компаний (3–8+ игроков):** словесная party-игра (Шпион / Alias с EN/RU словарями) и/или викторина (Trivia).

### 3.3 Стандарт библиотек для создания игр (1 библиотека на роль, без зоопарка)
Все тяжёлые игровые библиотеки подключаются строго **lazy-чанком внутри `games/<slug>/`**, не утяжеляя основной бандл хаба:

| Задача | Стандарт GameHub v2 | Когда использовать |
|---|---|---|
| **Игровая логика и PRNG** | **Rust `games/<slug>/engine/`** (`rand_chacha`, `glam`, опц. `rapier2d` для 2D-физики) → WASM + Native | Все аркады, пазлы, настолки, PvP и всё, где нужен точный античит или быстрый ИИ |
| **Простой 2D-рендер / Пазлы / Настолки** | **HTML5 Canvas 2D** (`snake`, `tetris`) или **React + `motion`** (`2048`, `tic-tac-toe`, Party-игры) | Нулевой оверхед, мгновенный старт, чёткий HiDPI |
| **Сложный 2D / 2.5D (спрайты, камера, частицы)** | **`PixiJS v8`** (+ `pixi-viewport` для камеры/зума) | `tower-defense`, `flower-shop`, платформеры, симуляторы (единый 2D-стандарт без Phaser/Konva) |
| **3D (при необходимости)** | **`Three.js`** (lazy только внутри 3D-игры) | 3D-игры Волны 2+ |
| **Звук и музыка** | **Нативный Web Audio API в `packages/game-sdk`** (~150 строк, 0 внешних зависимостей: аркадный синтезатор + декодирование/кэш `.ogg`/`.mp3` + iOS AudioContext unlock) | Через единый `sdk.audio` (уважает Master/SFX громкость и mute платформы) |
| **Жесты, свайпы, Drag & Drop** | **`@use-gesture/react`** (свайпы, pan, pinch-zoom) + **`@dnd-kit/core`** (перетаскивание элементов/карт) | Мобильные свайпы (`2048`, `snake`), крафт (`alchemy`), карты |
| **Общие хелперы (`packages/game-sdk`)** | `useGameLoop` (fixed timestep + автопауза при скрытии вкладки), `HiDpiCanvas`, ремап `KeyboardEvent.code`, `sdk.haptics`, готовые мобильные D-Pad / Arcade-кнопки | Пишутся один раз в SDK и переиспользуются во всех играх |

---

## 4. Технический стек и структура монорепы

### 4.1 Стек
- **Backend & Shared Engines (Rust Workspace, Edition 2024):**
  - `axum` 0.8 + `tokio` + `tower-http` (HTTP API, WebSockets, раздача pre-compressed `.br`/`.gz` SPA статики с SPA fallback).
  - `sqlx` (async **PostgreSQL 18** с нативным `uuidv7()`, compile-time checked queries + **offline mode `.sqlx/`** для сборки Docker/CI без БД, встроенные миграции `sqlx::migrate!`).
  - `fred` (async **Valkey 9** клиент с авто-реконнектом, Pub/Sub, `HEXPIRE` и Lua-скриптами).
  - `utoipa` + `utoipa-axum` (генерация OpenAPI 3.1 для REST через `apps/api --export-openapi` без подключения к БД) + **`ts-rs`** (автогенерация TS-типов для WS и WASM через отдельный шаг `just codegen`, не из параллельного `nextest`).
  - `postcard` + `zstd` (бинарная сериализация реплеев и состояния комнат в Valkey; жёсткий `max_decoded_size = 128 КБ` против decompression bomb).
  - `idwick-sdk` **0.6.0** (`features = ["axum"]` на crates.io — валидация OIDC JWT/JWKS `id.nvclab.com`, per-client RBAC roles, Telegram Mini App exchange и Axum-экстрактор без самописного auth-кода).
  - `resvg` + встроенные кириллические шрифты в Docker-образе (генерация PNG OG-карточек + серверная инъекция `<meta property="og:*">` в `index.html` для `/join/:code`, `/games/:slug`, `/u/:username`).
  - `reqwest` (Telegram Bot Webhook с `X-Telegram-Bot-Api-Secret-Token`) + `web-push` (VAPID с SSRF allowlist) + `aho-corasick` (безопасный фильтр стоп-слов без ReDoS).
  - `serde`, `serde_json`, `thiserror`, `anyhow`, `tracing`, `tracing-subscriber`, `sentry` (телеметрия в GlitchTip).
  - `wasm-bindgen` + `wasm-pack` + `wasm-opt -Oz` + `rand_chacha` + `getrandom` (`wasm_js`): профиль **`[profile.wasm-release]`** (`lto = true`, `opt-level = "z"`, `panic = "abort"`) применяется **только к WASM-крейтам** (нативный `apps/api` собирается с `panic = "unwind"`). Отдельный lazy-loaded `.wasm` на каждую игру (~25–60 КБ).
- **Frontend (`pnpm` workspaces):**
  - React 19, TypeScript 5, Vite (+ `vite-plugin-wasm` / `vite-plugin-top-level-await`), TanStack Router, TanStack Query, `shadcn/ui` + Tailwind CSS v4, `lucide-react`, `zustand`, `zod`, `@idwick/sdk` (`0.6.0`), PWA-манифест.
  - **`Biome`** (единый быстрый линтер и форматтер для всего JS/TS вместо ESLint + Prettier).
- **Контракт API и DX:**
  - `apps/api --export-openapi` → `@hey-api/openapi-ts` в `packages/api-client`; `ts-rs` → `packages/game-sdk/src/generated/` (WS + WASM типы).
  - Единый **`justfile`** (`just dev`, `just wasm`, `just codegen`, `just check`, `just test`) для локальной разработки и CI.
- **Качество кода:**
  - Rust: **нулевые `.unwrap()`/`.expect()` в рабочем коде** (`#![deny(clippy::unwrap_used, clippy::expect_used)]`), `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo nextest run` / `cargo test --workspace`.
  - TS/React: `tsc --noEmit`, `biome check`, `vitest`, Playwright (базовый smoke E2E).
- **Инфраструктура и деплой:**
  - **1 multi-stage Docker-образ** (`cargo-chef` + `wasm-pack` + `pnpm build` → финальный `debian:bookworm-slim` образ ~40–60 МБ с одним бинарником `gamehub-api` и папкой `static/`).
  - **Compose (prod):** `gamehub` (из GHCR) + `postgres:18` + `valkey:9`. Без собственных прокси/туннелей — трафик приходит из единого `infra-ingress` (Cloudflare Tunnel + Caddy).
  - **Деплой:** Komodo (GitHub Actions собирает образ и пушит в GHCR).
  - **Секреты:** Infisical (репо уже привязано через `.infisical.json`).
  - **Мониторинг ошибок:** GlitchTip (`sentry` Rust crate + `@sentry/react`).

### 4.2 Структура монорепозитория

```text
gamehub-v2/
├── Cargo.toml                        # Rust workspace (apps/api + crates/game-core + games/*/engine)
├── pnpm-workspace.yaml               # JS/TS workspace (apps/web + packages/* + games/*)
├── apps/
│   ├── api/                          # Axum backend + embedded SQLx migrations + OpenAPI exporter
│   │   ├── migrations/               # SQLx migrations (PostgreSQL 18)
│   │   └── src/
│   │       ├── core/                 # config, db, valkey, auth (idwick SDK), tracing, sentry, error
│   │       ├── modules/
│   │       │   ├── auth/             # JWT/ws_ticket/guest extractors, local users upsert, RBAC guards
│   │       │   ├── catalog/          # Sync games/*/game.json -> PG, public catalog API
│   │       │   ├── runs/             # Run tokens, GameRun history, leaderboards, cloud saves
│   │       │   ├── anticheat/        # Trait GameValidator + auto-registry (inventory/build.rs)
│   │       │   ├── progression/      # XP, levels, achievements engine & rules
│   │       │   ├── daily/            # Deterministic daily seed generator & daily leaderboards
│   │       │   ├── realtime/         # Universal Room Engine (Valkey), Quick Match, User WS (presence/invites/chat)
│   │       │   ├── social/           # Friends, requests, invite links
│   │       │   ├── rating/           # RatingStrategy registry (Glicko-2, FFA, SeasonalPoints)
│   │       │   └── admin/            # Modular admin endpoints (games, flags, daily, moderation)
│   │       └── games/                # Тонкий автореестр плагинов из games/*/engine
│   └── web/                          # React 19 + Vite + TanStack Router/Query + shadcn/ui
│       ├── public/                   # PWA manifest, icons
│       └── src/
│           ├── app/                  # Providers, router, i18n, theme, idwick auth
│           ├── components/           # App Shell, HUD, Lobby UI, shadcn/ui
│           ├── features/             # home, game-player, lobby, daily, leaderboards, friends, profile, admin
│           ├── games/                # Zero-touch Vite glob discovery + GameSDK runtime adapter
│           └── locales/              # en.json, ru.json (100% key/placeholder parity)
├── crates/
│   └── game-core/                    # Общие типы: DeterministicRng (ChaCha8), ReplayLog, Glicko-2, RoomGameHandler traits
├── packages/
│   ├── game-sdk/                     # TS-контракт GameSDK v2, Web Audio, haptics, WS-хелперы, keyboard/touch utils
│   └── api-client/                   # Автогенерируемый из OpenAPI TS-клиент
├── games/                            # 1 папка = вся игра целиком (SSOT + engine + ui + locales)
│   ├── snake/
│   │   ├── game.json                 # Манифест (режимы, sort_order, рейтинг, ачивки, теги)
│   │   ├── locales/{en,ru}.json
│   │   ├── engine/                   # Pure Rust crate -> WASM (client) + native validator (server)
│   │   └── ui/                       # Game.tsx + ReplayView.tsx (тонкий React/Canvas слой)
│   ├── 2048/                         # game.json, locales/, engine/, ui/
│   ├── tetris/                       # game.json, locales/, engine/, ui/
│   └── tic-tac-toe/                  # game.json, locales/, engine/ (rules + alpha-beta AI + RoomHandler), ui/
├── scripts/                          # check-project (i18n parity, game.json, OpenAPI/ts-rs drift), build-wasm, new-game
├── docs/
│   ├── DESIGN.md
│   └── MVP_PLAN.md
├── justfile                          # just dev | wasm | codegen | sqlx-prepare | new-game | check | test
├── Dockerfile                        # Multi-stage (cargo-chef + wasm-pack + pnpm + debian-slim)
└── compose.yaml                      # Dev / prod-шаблон (app + postgres:18 + valkey:9)
```

---

## 5. Авторизация (`idwick`) и Dual-Launch (Браузер + Telegram Mini App)

- **Никаких локальных паролей, OAuth-провайдеров, сброса паролей или кастомного 2FA.**
- **Frontend (`AuthAdapter` с авто-детектом среды):**
  - **В браузере / PWA:** `@idwick/sdk` (OIDC Authorization Code + PKCE → Bearer JWT). Управление профилем, Passkeys и 2FA полностью делегировано на `id.nvclab.com`.
  - **В Telegram Mini App (`window.Telegram?.WebApp?.initData`):** автоматический бесшовный вход через `POST /api/v1/auth/telegram-miniapp` — бэкенд проверяет подписанную `initData` через **`idwick-sdk::exchange_telegram_miniapp(bot_id, init_data)`** и привязывает сессию к тому же аккаунту `users` (100% общие сейвы, XP, ачивки, друзья и ELO между вебом и Telegram).
- **Единый Dual-Launch Link Resolver (Web URL ↔ Telegram Direct Link):**
  - Любая ссылка имеет канонический веб-URL и компактный `startapp`-код (`[A-Za-z0-9_-]`, ≤ 64 символа по спеке Telegram):
    - `/join/<CODE>` ↔ `t.me/<bot>/<app>?startapp=j_<CODE>`
    - `/games/<slug>` ↔ `t.me/<bot>/<app>?startapp=g_<slug>` (или `g_<slug>__<mode>`)
    - `/games/<slug>?challenge=<runId>` ↔ `t.me/<bot>/<app>?startapp=c_<slug>__<shortRunId>`
    - `/daily` ↔ `t.me/<bot>/<app>?startapp=d`
    - `/u/<username>` ↔ `t.me/<bot>/<app>?startapp=u_<username>`
  - При старте в Telegram `apps/web` читает `initDataUnsafe.start_param` и через `TanStack Router` сразу открывает нужный экран.
  - **Умный шаринг:** в браузере кнопка «Поделиться» выдаёт веб-ссылку с OG-карточкой (+ опциональную кнопку «Открыть в Telegram» на страницах комнат/игр); внутри TMA и в уведомлениях Telegram-бота отправляется `t.me/<bot>/<app>?startapp=...`, открывающаяся нативно внутри Telegram без выхода в браузер.
- **Backend (`apps/api/src/core/auth.rs`):**
  - Валидация Bearer JWT (и сессии после `exchange_telegram_miniapp`) через **`idwick-sdk` (`0.6.0`, `features = ["axum"]`)** (`id.nvclab.com`).
  - Локальная проекция `users`: при первом валидном токене upsert по `idwick_sub` (`username`, `display_name`, `avatar_url`).
  - Права доступа (RBAC): SSOT — per-client RBAC roles `idwick v0.6.0` (`user_client_roles`: `admin` → `Admin`, `moderator` → `Moderator`) с опциональным fallback `ADMIN_SUBS` из Infisical; синхронизируются в `users.role` при каждом обновлении сессии. Опциональный приём OIDC Back-Channel Logout / webhook от `idwick` мгновенно разрывает активные `/ws` сессии.
  - Профиль и настройки: `PATCH /api/v1/me/profile` обновляет `profile_json` (витрина, приватность, управление, избранные игры).
- **Безопасная авторизация WebSocket (`/ws`):**
  - Клиент вызывает `POST /api/v1/ws/ticket` с Bearer JWT → получает одноразовый `ws_ticket` (TTL 15 сек в Valkey, потребляется атомарно через **`GETDEL`**) → подключается к `/ws?ticket=...`.
  - При протухании токена/реконнекте: `@idwick/sdk` silent refresh → новый `POST /api/v1/ws/ticket` с exponential backoff + jitter. В Caddy/логах query-параметр `ticket` редактируется (redaction).
  - Проверка заголовка `Origin` на WS upgrade обязательна; при бане пользователя сервер мгновенно разрывает его активный `/ws`.
- **Гости:** анонимный `guest_id` (UUID в `localStorage`) + опциональный временный ник для Casual PvP-комнат; при посадке за стол сервер выдаёт подписанный HMAC **`guest_seat_token`** (защита от перехвата чужого места при реконнекте). Сервер явно разделяет `AuthPrincipal::User(User)` и `AuthPrincipal::Guest(Guest)`.

---

## 6. Архитектура данных (PostgreSQL + Valkey)

### 6.1 PostgreSQL 18 (ключевые таблицы, `uuidv7()` для time-ordered PK)
- `users`: `id` (UUID), `idwick_sub` (unique), `username` (unique), `display_name`, `avatar_url`, `role` (`user` | `moderator` | `admin`), `is_banned`, `banned_until`, `chat_muted_until`, `leaderboard_banned`, `xp` (int), `level` (int), `profile_json` (JSONB: закреплённые ачивки, титул/рамка, приватность, избранные игры, настройки управления/доступности), `daily_streak`, `streak_freezes_left` (`smallint`, default 2), `streak_freeze_reset_at` (сброс до 2 заморозок 1-го числа каждого месяца UTC), `created_at`, `last_seen_at`.
- `games`: `slug` (PK), `version`, `engine_version` (`smallint`), `current_season_id` (`int`), `category`, `accent`, `config_json` (из `game.json`, включая `modes[].sort_order`: `asc` | `desc`), `is_enabled` (admin override), `is_featured`, `sort_order`.
- `game_runs`: `id` (UUID, публичный Match ID), `user_id`, `game_slug`, `mode_id`, `engine_version` (`smallint`), `season_id` (`int`), `device_type` (`desktop` | `mobile`), `score`, `duration_ms`, `is_daily`, `daily_date`, `seed`, `metadata_json`, `replay_sha256` (`BYTEA` nullable, защита от дубликатов), `replay_blob` (`BYTEA` nullable — `postcard` + `zstd`, хранится выборочно только для личных рекордов, топ-100, Daily и `flagged`-заездов), `anticheat_status` (`verified` | `flagged` | `rejected`), `anticheat_reason`, `match_id` (UUID nullable FK → `pvp_matches`), `created_at`. Покрывающий индекс `(game_slug, mode_id, season_id, device_type, created_at DESC, score)` для быстрого прогрева `weekly`/`daily` Valkey `ZSET`.
- `best_scores`: `(user_id, game_slug, mode_id, season_id, device_type)` PK, `best_score`, `best_run_id`, `updated_at` (durable source of truth для авто-прогрева `all_time` Valkey `ZSET`).
- `user_game_stats`: `(user_id, game_slug)` PK, `playtime_sec` (`bigint`), `sessions_count` (`int`), `last_played_at` (обновляется редкой дельтой активного времени с серверной проверкой `delta <= wall_clock_elapsed`, 0 запросов для гостей).
- `game_saves`: `(user_id, game_slug)` PK, `schema_version`, `revision` (`bigint` — Optimistic Locking, при несовпадении возвращается `409 Conflict` с метаданными обеих версий/устройств для выбора в UI), `device_label`, `payload_json` (JSONB, лимит 256 КБ), `updated_at`.
- `daily_challenges`: `(date, game_slug, mode_id)` PK, `seed` (text), `config_json`.
- `achievements`: `id` (slug PK), `game_slug` (nullable для платформенных), `kind` (`one_shot` | `tiered` | `secret`), `tiers_json` (ступеньки I/II/III для `tiered`), `xp_reward`, `icon`, `rule_json` (декларативное правило из `game.json`), `locales_json`.
- `user_achievements`: `(user_id, achievement_id)` PK, `tier_unlocked` (`smallint`), `progress_value` (`bigint`), `unlocked_at`.
- `seasonal_xp`: `(user_id, season_id)` PK, `xp` (int), `level` (int), `updated_at` (питает сезонный лидерборд по уровню/XP в Valkey `ZSET` и сохраняет значки прошлых сезонов в профиле).
- `user_unlocks`: `(user_id, kind, item_id)` PK, `source` (`level` | `achievement` | `redeem_code` | `tournament` | `admin` | `rewarded_ad`), `metadata_json`, `unlocked_at` — единый инвентарь косметики и наград (рамки аватара, титулы, акценты карточки, памятные кубки и значки сезонов).
- `pvp_matches`: `id` (UUID PK, уникальный на каждую партию ≠ `room_code`), `room_code`, `game_slug`, `mode_id`, `is_ranked` (bool — `true` только для Quick Match и публичных лобби), `winner_seat` (`smallint` nullable), `started_at`, `finished_at`.
- `match_participants`: `(match_id, seat)` PK, `user_id` (UUID nullable для гостей), `guest_label`, `placement` (`smallint`), `score`, `rating_before`, `rating_delta` (основа для честного H2H и матчей 3..8 игроков).
- `pvp_ratings`: `(user_id, game_slug, mode_id, season_id)` PK, `strategy` (`glicko2_1v1` | `glicko2_ffa` | `openskill_team` | `seasonal_points`), `rating` (`double precision`, единая числовая шкала для Valkey `ZSET` и Quick Match), `params_json` (JSONB: `{rd, volatility}` для Glicko-2, `{mu, sigma}` для OpenSkill, `{}` для `seasonal_points`), `matches_played`, `wins`, `losses`, `draws`, `updated_at`.
- `pvp_rating_history`: `id`, `user_id`, `match_id`, `game_slug`, `mode_id`, `rating_after`, `delta`, `params_after_json`, `created_at`.
- `friendships`: `user_a_id`, `user_b_id`, `status` (`pending` | `accepted` | `blocked`), `requester_id`, `created_at`.
- `ai_brain_states`: `(game_slug, mode_id, variant)` PK, `state_json` (JSONB), `updated_at`.
- `notifications`: `id` (UUID), `user_id`, `kind` (`invite` | `friend_request` | `achievement` | `challenge`), `payload_json`, `read_at`, `created_at`.
- `notification_channels`: `user_id` PK, `web_push_subscriptions` (JSONB array, макс. 5 подписок, endpoint проверен по SSRF allowlist), `telegram_chat_id` (`bigint` `UNIQUE` nullable), `preferences_json` (вкл/выкл каналов и типов событий).
- `user_reports`: `id` (UUID), `reporter_id`, `target_type` (`user` | `chat_message` | `game_run`), `target_id`, `reason`, `details`, `evidence_snapshot_json` (immutable-снимок текста сообщения/метаданных на момент жалобы), `status` (`open` | `resolved` | `dismissed`), `created_at`.
- `platform_settings`: `key` (PK — `maintenance_mode`, `feature_flags`, `chat_stopwords`, `ads_config`, `xp_event_config`, etc.), `value_json` (JSONB), `updated_by`, `updated_at`.
- `announcements`: `id` (UUID), `locales_json` (`en`/`ru` title + body + link), `kind` (`banner` | `inbox` | `both`), `starts_at`, `ends_at`, `created_by`, `created_at`.
- `redeem_codes`: `id` (UUID), `code` (`text` `UNIQUE`, case-insensitive), `reward_json` (титул / рамка / заморозки стрика / косметический XP), `max_uses` (`int`), `used_count` (`int`, атомарный инкремент), `expires_at`, `created_by`, `created_at`.
- `redeem_code_claims`: `(code_id, user_id)` PK, `claimed_at`.
- `moderation_logs`: `id`, `admin_id`, `action`, `target_type`, `target_id`, `reason`, `created_at`.

### 6.2 Valkey 9 (Realtime, Room Engine, Rank Index, Presence, Queues)
Никакого состояния комнат исключительно в RAM процесса:
- **Единый мультиплексированный WebSocket (`/ws`):**
  - Один сокет на клиента (авторизованный через 15с `ws_ticket` в `ws_ticket:{id}` или гость только на время комнаты).
  - Версионированный конверт протокола (`{ v: 1, type, seq?, payload }`) — при несовместимом релизе клиент получает `reload_required`, а новые каналы (турнирная сетка, spectate, ивенты) добавляются обратно совместимо.
  - Внутри одного соединения мультиплексируются каналы: персональный `ws:user:{user_id}` (presence, инвайты, друзья, ачивки) + динамическая подписка `subscribe`/`unsubscribe` на комнату `ws:room:{code}`.
- **Primary Rank Index лидербордов (`ZSET`):**
  - Ключи `lb:{slug}:{mode}:{season}:{device}:{all_time|weekly:YYYY-Www|daily:YYYY-MM-DD}` — хранят `(score, user_id)` с учётом `sort_order` (`ZREVRANK` для `desc`, `ZRANK` для `asc`, напр. `tetris sprint`).
  - Обеспечивают `O(log N)` (~0.1 мс) расчёт точного места игрока (`#47 из 320`), выборку топ-100 и «соседей рядом». При холодном старте `all_time` прогревается из `best_scores`, а `weekly`/`daily` — из индексированного `game_runs`.
- **Состояние комнаты и атомарность:**
  - `room:{code}:meta` (Hash, включает монотонный `seq` для порядка событий), `room:{code}:state` (`postcard` binary), `room:{code}:seats` (Hash seat → player + HMAC `guest_seat_token`), `room:{code}:chat` (List, 50 сообщений). TTL 30 мин.
  - Распределённый lock `lock:room:{code}` с **fencing token + Lua-освобождением**; таймеры `on_timeout` и 60с grace-периода планируются через общий Valkey `ZSET` `room:timers` (исключает двойное срабатывание при >1 воркере).
- **Pub/Sub комнат:** канал `ws:room:{code}` — рассылка событий всем сокетам комнаты; каждый WS-хендлер применяет `handler.project_state(&state, viewer_seat)` (**Fog of War**).
- **Публичные лобби и Quick Match:** Sorted Sets `lobby:public:{game_slug}` и `matchmaking:{game_slug}:{mode_id}:{ranked|casual}`.
- **Presence & Инвайты (multi-tab safe):**
  - `presence:user:{user_id}:conns` (`SET` активных `connection_id`, TTL 90s, heartbeat 30–45s) + `presence:user:{user_id}:status` — закрытие одной вкладки из двух не переводит пользователя в offline.
  - Канал `ws:user:{user_id}` — мгновенные тост-инвайты, заявки в друзья, уведомления об ачивках.
- **Run Tokens (античит):** `run_token:{token_id}` (TTL 4h, потребляется атомарно через **`GETDEL`**) — `{user_id, game_slug, mode_id, engine_version, season_id, seed, is_daily, started_at, device_type}`.
- **Rate Limits:** sliding window в Valkey по `user_id` и доверенному **`CF-Connecting-IP`** (из `infra-ingress`) для чата, эмодзи, создания/подбора кода комнат, `ws_ticket` и сабмитов.

---

## 7. Универсальный Room Engine, GameSDK v2 и Античит

### 7.1 Универсальный Room Engine (Rust trait `RoomGameHandler`)
Любая мультиплеерная игра реализует единый типизированный Rust trait с фазами (`Lobby` → `Active` → `RoundEnd` → `Finished`), поддержкой таймеров (хода и раунда) и асинхронных событий. **Правила безопасности Fog of War:** типизированный `ProjectedState` (без сырого `Value`), `viewer_seat == None` никогда не получает скрытые поля, `seed` матча не отправляется клиентам до `RoomPhase::Finished`, все `project_state` покрываются unit-тестами на утечку. При смене игры в комнате, если текущих игроков больше нового `max_players`, лишние автоматически переводятся в очередь зрителей.
```rust
pub enum RoomPhase { Lobby, Active, RoundEnd, Finished }

pub trait RoomGameHandler: Send + Sync {
    type State: Serialize + DeserializeOwned;
    type Action: DeserializeOwned;
    type ProjectedState: Serialize;

    fn slug(&self) -> &'static str;
    fn min_players(&self) -> usize;
    fn max_players(&self) -> usize;
    fn supports_spectators(&self) -> bool;
    fn supports_ai(&self) -> bool;
    fn turn_timeout_sec(&self) -> Option<u64>;
    fn round_timeout_sec(&self) -> Option<u64>;

    fn init_state(&self, config: &Value, seats: &[SeatInfo]) -> Result<Self::State, GameError>;
    fn apply_action(&self, state: &mut Self::State, seat: usize, action: Self::Action) -> Result<ActionOutcome, GameError>;
    fn on_timeout(&self, state: &mut Self::State, phase: RoomPhase) -> Result<ActionOutcome, GameError>;
    fn project_state(&self, state: &Self::State, viewer_seat: Option<usize>) -> Self::ProjectedState; // Fog of War
    fn evaluate_outcome(&self, state: &Self::State) -> Option<MatchOutcome>;
}
```
**Модульная система рейтингов (`modules/rating/`, без хардкода по `slug`):**
- Каждый режим в `games/<slug>/game.json` декларативно задаёт `rating.strategy` (`none` | `glicko2_1v1` | `glicko2_ffa` | `openskill_team` | `seasonal_points`), `provisionalMatches`, `tiers` и `scoreUnit` (`points` | `time_ms` | `coins` | `elements`). Например: `gomoku-15x15` → `glicko2_1v1`, `classic-3x3` → `seasonal_points`, `uno`/`trivia` → `glicko2_ffa`, соло-аркады → `none`.
- Игра не знает о формулах: `RoomGameHandler::evaluate_outcome()` возвращает нейтральный список `ParticipantOutcome { seat, team_id, placement, score, disconnected }`, а сервер применяет выбранную реализацию `trait RatingStrategy`.
- **Ranked:** начисляется **только в Quick Match и публичных лобби** (приватные комнаты с друзьями — Casual + живой H2H-счёт в HUD без перелива ELO). Пересчёт мгновенный после матча, дисконнект сверх 60с grace period = поражение.
- **Авто-рендер на фронтенде:** универсальный UI лидерборда и профиля читает `mode.rating.strategy` / `scoreUnit` из `game.json`: для `glicko2_*`/`openskill_*` главная колонка — **Рейтинг + Лига** (или бейдж `Калибровка`) + `W/L/D (Winrate %)`; для `seasonal_points` — **Очки сезона** + `Победы/Матчи`; для `none` — **Лучший результат** + `Replay`.

### 7.2 Контракт `GameSDK v2` (`packages/game-sdk`)

**Структура пакета `packages/game-sdk`:**
```text
packages/game-sdk/src/
├── types.ts             # GameSDK, GameManifest, GameModule, GameComponentProps
├── generated/           # Автогенерируемые ts-rs типы (WS-события, ReplayLog, Outcome)
├── audio/               # Нативный Web Audio движок (synth beep + .ogg/.mp3 cache + iOS unlock)
├── input/               # Абстрактные Actions + авто-ремап KeyboardEvent.code + защита KeyF
├── saves/               # SaveManager (IndexedDB + 30s debounce cloud sync + 409 Conflict + server elapsedSec)
├── wasm/                # loadGameWasm (singleton cache) + createEngineWorker (typed Web Worker RPC)
├── replay/              # ReplayRecorder ((delta_tick, action_bits) -> Uint8Array с лимитом шагов)
├── hooks/               # useGameLoop (fixed timestep + автопауза при hidden), useSdkAction
└── components/          # <HiDpiCanvas />, <TouchDPad />, <ArcadeButtons />, <RoomShell /> (лобби, чат, эмодзи, таймер, рематч)
```

Каждая игра экспортирует `default function Game({ sdk }: GameComponentProps)` и опционально `ReplayView` (воспроизведение `replay_blob` в изолированном Web Worker с таймаутом). API разделено на чистые namespaces:

```ts
export interface GameSDK {
  readonly slug: string;
  readonly modeId: string;

  /** Окружение и доступность */
  readonly env: {
    platform: 'web' | 'pwa' | 'tg_miniapp';
    locale: 'en' | 'ru';
    theme: 'dark' | 'light';
    device: 'desktop' | 'mobile';
    isFullscreen: boolean;
    reducedMotion: boolean;
    colorblindPalette: 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia';
    daily: { date: string; seed: string; isArchive: boolean } | null;
    challenge: { runId: string; targetScore: number; seed: string; challengerName: string } | null;
    initialRoomCode: string | null;
  };

  /** Авторизация и гостевой статус */
  readonly auth: {
    isGuest: boolean;
    user: { id: string; username: string; displayName: string; avatarUrl?: string; level: number } | null;
    promptSignIn: (reason?: string) => void;
  };

  /** Локализация и форматирование (100% EN/RU паритет) */
  t: (key: string, params?: Record<string, string | number>) => string;
  readonly format: {
    time: (ms: number) => string;           // "01:23.45"
    number: (n: number) => string;          // "12 450" / "12,450"
    compact: (n: number) => string;         // "12.4K", "3.8M" (для Tycoon/Idle)
  };

  /** Тонкий HUD, жизненный цикл и системные оверлеи Паузы / Game Over */
  readonly hud: {
    setScore: (score: number, formatted?: string) => void;
    setMetrics: (items: Array<{ label: string; value: string | number }>) => void;
    /** Управляет точным подсчётом playtime_sec, защитой beforeunload и автопаузой при скрытии вкладки */
    setPlaying: (active: boolean) => void;
    toast: (message: string, kind?: 'info' | 'success' | 'warning') => void;
    onPauseChange: (cb: (paused: boolean) => void) => () => void;
    onRestart: (cb: () => void) => () => void;
    /** Показывает стандартный системный оверлей (счёт, место #N, +XP, ачивки, «Вызов на сид», «Ещё раз») */
    showSummary: (summary: GameSummaryPayload) => void;
  };

  /** Per-game настройки из game.json (локально + синк в users.profile_json) */
  readonly settings: {
    get: <T extends Record<string, unknown>>() => T;
    update: <T extends Record<string, unknown>>(patch: Partial<T>) => void;
  };

  /** Резолвер ассетов игры (/assets/games/<slug>/... — готов к выносу на Cloudflare R2/CDN) */
  readonly assets: {
    url: (relativePath: string) => string;
  };

  /** Соло-заезды, запись реплея и античит (для гостей — 100% локально с рандомным seed, 0 запросов) */
  readonly runs: {
    start: (modeId?: string) => Promise<{ runToken: string | null; seed: string }>;
    finish: (payload: RunFinishPayload) => Promise<RunResult | null>;
  };
  readonly replay: {
    reset: () => void;
    record: (tick: number, actionBits: number) => void;
    encode: () => Uint8Array;
  };

  /** Умный SaveManager (IndexedDB мгновенно + ~30с debounce в облако + 409 Conflict UI + server elapsedSec для Idle/Tycoon) */
  readonly saves: {
    load: <T>(schemaVersion: number) => Promise<{ data: T; elapsedSec: number } | null>;
    save: <T>(data: T, schemaVersion: number) => void;
    flushNow: () => Promise<void>;
    reset: () => Promise<void>;
  };

  /** Универсальный PvP-клиент (мультиплексированный /ws) */
  readonly room: {
    connect: (code: string) => Promise<void>;
    leave: () => void;
    sendAction: <A>(action: A) => void;
    sendEmoji: (emojiId: string) => void;
    sendChat: (text: string) => void;
    voteRematch: () => void;
    onState: <S>(cb: (projectedState: S) => void) => () => void;
  };

  /** Нативный Web Audio (уважает Master/SFX громкость и mute платформы) */
  readonly audio: {
    playBeep: (freq: number, durationMs?: number, wave?: OscillatorType) => void;
    playSfx: (url: string, volume?: number) => void;
    playMusic: (url: string, opts?: { loop?: boolean; volume?: number }) => void;
    stopMusic: () => void;
  };

  /** Тактильный отклик (уважает настройку Haptics) */
  readonly haptics: {
    vibrate: (pattern: 'tap' | 'success' | 'error' | number | number[]) => void;
  };

  /** Абстрактный ввод с авто-ремапом клавиш из настроек игрока */
  readonly input: {
    onAction: (cb: (action: GameAction, pressed: boolean) => void) => () => void;
  };

  /** Опциональные Rewarded Ads (абстракция над AdProvider: disabled | google_h5 | yandex | house; в MVP — disabled по умолчанию) */
  readonly ads: {
    isRewardedAvailable: (placement: string) => boolean;
    showRewarded: (placement: string) => Promise<{
      rewarded: boolean;
      claimToken?: string;
      reason?: 'disabled' | 'adblock' | 'dismissed' | 'cooldown';
    }>;
  };
}
```

### 7.3 Модульный античит (Rust trait `GameValidator`)
Каждый плагин реализует одну из 3 стратегий:
1. **`deterministic_replay`** (`snake`, `2048`, `tetris`, Daily): клиент присылает компактный `postcard`-лог инпутов + `run_token` (атомарный `GETDEL`); сервер проверяет `max_decoded_size <= 128 КБ`, лимит тиков/шагов, `replay_sha256` и прогоняет **тот же Rust-крейт `games/<slug>/engine`** в `spawn_blocking` под `Semaphore`. `replay_blob` текущего Daily скрыт от других игроков до 00:00 UTC следующего дня.
2. **`invariants`** (для будущих длинных/симуляционных игр вроде `alchemy`/`tower-defense`): проверка `run_token` + математические инварианты и лимиты.
3. **`server_authoritative`** (`tic-tac-toe` и все PvP/AI-игры): клиентский `POST /runs/submit` всегда отклоняется (`403 server_authoritative_only`); `GameRun`, лидерборд и Glicko-2 пишутся сервером.

Подозрительные/отклонённые заезды пишутся в `game_runs` с `anticheat_status` + `anticheat_reason`, не попадают в лидерборд и отправляются в очередь `/admin/anticheat`.

### 7.4 Внутренняя шина доменных событий (`core/events.rs`)
Чтобы будущие модули (Турниры, Weekly Quests, Клубы, Лента активности) подключались без правки кода `runs` и `realtime`, ключевые действия публикуют типизированный `DomainEvent`:
- `RunVerified { user_id, run_id, game_slug, mode_id, score, is_daily, metadata }`
- `MatchFinished { match_id, game_slug, mode_id, is_ranked, outcome }`
- `LevelUp { user_id, new_level, is_seasonal }`
- `AchievementUnlocked { user_id, achievement_id, tier }`
- `FriendAccepted { user_a_id, user_b_id }`

Обработчики прогрессии (XP, ачивки, `user_unlocks`, уведомления, а в v2.1 — турниры и квесты) подписываются на эти события независимо друг от друга.

---

## 8. Мета-прогрессия: XP, Вечный и Сезонный уровни, Ачивки и Daily Challenge

### 8.1 Вечный и Сезонный XP / Уровни
- **Двойная прогрессия:** каждое начисление XP одновременно увеличивает:
  1. **Вечный уровень профиля (`users.xp` / `users.level`)** — никогда не сбрасывается;
  2. **Сезонный уровень (`seasonal_xp`)** — сбрасывается при старте нового глобального сезона (с сохранением памятного значка прошлого сезона в профиле) и формирует **сезонный лидерборд по уровню/XP** (`lb:platform:season:{id}:xp` в Valkey `ZSET`).
- **Источники XP и анти-фарм:**
  - Верифицированный соло-заезд: `15–50 XP` (минимальный порог `duration_ms >= 15_000` или `min_score`, плюс дневной soft-cap на один режим против накрутки).
  - PvP-матч: `+40 XP` за участие + `+40 XP` за победу.
  - Первый Daily Challenge дня: `+100 XP × множитель стрика` (до `2.0×`).
  - Разблокировка ачивок: `+50..500 XP` (в зависимости от редкости/ступени).
- **Формула кривой:** быстрые первые 10 уровней, далее плавный квадратичный рост `xp_for_level(L) = 100 * L * (L + 1) / 2`.
- **Косметические награды (0 pay-to-win):** каждые 5–10 уровней открываются CSS/SVG-рамки аватара, цветовые акценты карточки профиля, дополнительные слоты в витрине ачивок (`3 → 5`) и титулы; плюс редкие бейджи за топ-10 сезона и сложные ачивки.

### 8.2 Модульный движок ачивок (Steam-style)
- **4 типа достижений:**
  1. **Разовые** (`one_shot` — «Собери плитку 2048»);
  2. **Ступенчатые с прогресс-баром** (`tiered` I/II/III — «Сыграй 10 / 50 / 250 матчей»);
  3. **Секретные** (`secret` — описание скрыто до получения, для пасхалок);
  4. **Редкость (% игроков):** процент активных игроков, открывших ачивку (кэшируется в Valkey на 10 мин).
- **Модульность без правки ядра:** игры описывают свои ачивки декларативно в `games/<slug>/game.json` (`achievements[]` с правилом `{ metric, op, target }` по `score`/`duration`/`metadata_json`), а платформенные ачивки живут в конфиге бэкенда; для особо хитрых условий предусмотрен опциональный Rust-хук в плагине игры. Проверка запускается после каждого верифицированного `GameRun` / `MatchOutcome`, результат пушится в `/ws` (тост + колокольчик).

### 8.3 Daily Challenge
- Детерминированный `seed = HMAC-SHA256(DAILY_SECRET, "{date}:{slug}:{mode}")`, неограниченные попытки в течение UTC-суток, в дневной топ идёт лучший верифицированный результат.
- В зачёт серии (`daily_streak`) идёт минимум 1 завершённый Daily в день; 2 бесплатные **«Заморозки стрика»** в месяц (`streak_freezes_left`, сброс 1-го числа UTC) автоматически спасают серию при пропуске 1 дня. Прошлые дни доступны в архиве для тренировки без рейтинга.

### 8.4 Опциональные Rewarded Ads (абстракция в v2.0, провайдеры в v2.1)
- **Архитектура:** в `GameSDK v2` заложен `sdk.ads`, а на платформе — адаптер `AdProvider` (`disabled` | `google_h5` | `yandex` | `house`) с рубильником `platform_settings.ads_config` в `/admin` (по умолчанию выключен). Скрипты сетей грузятся строго lazy и мягко деградируют при AdBlock (кнопка скрывается, игра никогда не блокируется).
- **Строгие правила баланса (0 pay-to-win / watch-to-win):**
  - **Запрещено:** любые возрождения, бусты и бонусы в рейтинговых аркадах, Daily-рекордах и Ranked PvP / Glicko-2.
  - **Допустимо в Casual-симуляторах** (`flower-shop`, `alchemy`, `tower-defense`): подсказка рецепта, временный буст дохода (`×2` на 15 мин), бесплатный reroll.
  - **Допустимо в мете платформы:** дополнительная «Заморозка стрика» Daily (если 2 бесплатные за месяц кончились) или косметический XP-буст / билеты на рамки и титулы.
- **Защита от накрутки:** жёсткий дневной лимит и кулдаун на выдачу наград в Valkey (напр., 3–5/день) + SSV (Server-Side Verification) для провайдеров, которые его поддерживают.

---

## 9. Разгрузка сервера (Client-First Compute + Cloudflare Edge)

**Главный принцип:** всё, что не завязано на доверенный рейтинг, античит, облачную синхронизацию или онлайн-мультиплеер, исполняется **100% локально на устройстве игрока** (WASM + Web Worker + `localStorage`/`IndexedDB`) с нулевой нагрузкой на сервер.

| Выполняется 100% локально у клиента (0% нагрузки на сервер) | Выполняется на сервере (только доверие и онлайн) |
|---|---|
| Вся гостевая игра (соло, локальный hot-seat, игра против ИИ) | Выдача `run_token`/`seed` и финальная верификация при записи в лидерборд / Daily / XP / ачивки (2 запроса на заезд) |
| Игровой цикл, физика, PRNG, рендер, звук (WASM в браузере) | Онлайн PvP-комнаты, Fog of War, Quick Match, чат, presence, инвайты |
| Весь Casual / тренировочный ИИ (Gomoku/Tic-Tac-Toe в WASM Web Worker) | Ranked Glicko-2 (и Ranked ИИ, если включён, в ограниченном `spawn_blocking` пуле) |
| Фильтрация, поиск и сортировка каталога игр в памяти браузера | Редкая синхронизация облачных сейвов (debounce / чекпоинт / выход, не каждый тик) |
| Настройки управления, звук, тема, язык, локальные автосейвы | Админ-операции, модерация, выдача метаданных (кэшируемых в Valkey/CF) |

1. **Pre-compressed статика (`.br` / `.gz`) + Immutable Cloudflare Edge Cache:**
   - Vite-бандлы, шрифты и `.wasm` предсжимаются в `.br` и `.gz` прямо на этапе Docker-сборки.
   - `tower-http` (`ServeDir::precompressed_br().precompressed_gzip()`) отдаёт хэшированные `/assets/*` с `Cache-Control: public, max-age=31536000, immutable` — сервер не тратит CPU на сжатие, а ~95% статического трафика отдаётся с edge-нод Cloudflare.
   - Тяжёлые ассеты Волны 2 (`flower-shop`, `tower-defense`) изначально планируются под кэшируемый префикс `/assets/games/*` (с возможностью выноса в Cloudflare R2 без изменения кода игр).
2. **Клиентский WASM Web Worker для Casual ИИ:**
   - Одиночная игра против ИИ (`tic-tac-toe` / Gomoku в Casual-режиме) исполняется в браузерном **Web Worker** через `games/tic-tac-toe/engine` (WASM) — **0% нагрузки на CPU сервера**.
   - Серверный ИИ используется только для Ranked-матчей (или обновления персистентных весов) и выполняется в ограниченном пуле `spawn_blocking`.
3. **Кэш горячих чтений в Valkey + Cloudflare `s-maxage`:**
   - Топ-100 лидербордов, каталог игр и Daily Challenge кэшируются в Valkey (TTL 15–30с / `ZSET`), а публичные GET-ручки отдают `Cache-Control: public, s-maxage=15, stale-while-revalidate=30`, разгружая PostgreSQL.
4. **Изоляция CPU-тяжёлых задач (Античит Replay):**
   - Верификация реплеев (`snake`, `2048`, `tetris`) запускается через `tokio::task::spawn_blocking` под глобальным `Semaphore` (например, `<= 2` параллельных реплея) и с жёстким лимитом размера тела запроса (64 КБ) + компактным бинарным форматом `postcard`.
   - Гости не отправляют запросы `startRun`/`submitRun` — вся логика идёт локально в WASM.
5. **Экономия фонового трафика и соединений:**
   - Heartbeat presence — раз в 30–45 сек (TTL 90с в Valkey); при `document.visibilityState === 'hidden'` TanStack Query приостанавливает фоновый polling.
   - Ограниченный `sqlx` пул соединений (`max_connections = 10..20`) и покрывающие индексы на `leaderboards` / `game_runs`.

---

## 10. Нефункциональные требования и CI/CD

- **Локализация:** 100% паритет ключей и `{{placeholder}}` между `en.json` и `ru.json` для хаба и каждой игры.
- **Доступность и ввод:** `KeyboardEvent.code`, `KeyF` зарезервирован за Fullscreen, нативные свайпы/тач-контролы, проверка контраста в Dark/Light.
- **Безопасность периметра, чата и уведомлений:**
  - HTTP-заголовки: строгий `Content-Security-Policy` (`script-src 'self' 'wasm-unsafe-eval' https://telegram.org`; домены рекламных сетей разрешаются только при активном `ads_config`), `frame-ancestors 'self' https://web.telegram.org https://*.telegram.org` (разрешает запуск в Telegram Web Mini App, блокируя clickjacking на сторонних сайтах), `Referrer-Policy: no-referrer` (защита `ticket`/`code`/`challenge`), строгий CORS.
  - WS-защита: проверка `Origin`, `max_message_size`, bounded send-queue на каждого клиента, доверенный `CF-Connecting-IP`, запрет подписки на приватную комнату без прав/при кике/чёрном списке.
  - Мини-чат: Unicode NFC + удаление BiDi/zero-width символов, запрет URL/HTML, `aho-corasick` (без regex/ReDoS) для `chat_stopwords`, проверка `chat_muted_until` и чёрного списка на сервере, immutable `evidence_snapshot_json` в `user_reports`.
  - Web Push & Telegram: SSRF allowlist HTTPS-хостов push-провайдеров (запрет приватных IP), 128-бит CSPRNG deep-link токен с шагом подтверждения ника в Telegram-боте, webhook с constant-time проверкой `X-Telegram-Bot-Api-Secret-Token`, чужой текст чата не попадает в пуши/Telegram.
  - `challenge={runId}`: только `anticheat_status == 'verified'`, проверка `profile_json.privacy` и совпадения `slug`/`mode_id`.
  - Секреты только через Infisical, запрет `.unwrap()`/`.expect()` в рабочем Rust-коде.
- **Телеметрия:** `tracing` JSON-логи, `/api/v1/health` (проверяет PG + Valkey), отправка паник/ошибок в GlitchTip.
- **CI (GitHub Actions):**
  1. `cargo fmt --check` + `cargo clippy --workspace --all-targets -- -D warnings` + `cargo nextest run` (с `.sqlx/` offline).
  2. Сборка WASM (`wasm-pack` + `wasm-opt -Oz`) + `pnpm typecheck` + `biome check` + `pnpm test` + `pnpm build`.
  3. `scripts/check-project` (валидация `game.json`, EN/RU паритет, OpenAPI и `ts-rs` drift).
  4. Multi-stage Docker build (`cargo-chef` + pre-compression `.br`/`.gz`) и публикация в GHCR на `main` → деплой в Komodo.

---

## 11. Roadmap v2.1+ (после запуска MVP v2.0)

Все фичи ниже ложатся поверх ядра v2.0 без переделки архитектуры:

1. **Турниры по сетке с умным посевом (`modules/tournaments`):**
   - **Smart Seeding:** сортировка участников по Glicko-2 (PvP) или сезонному лучшему результату (соло) с классическим посевом (`1 vs 16`, `8 vs 9`, `4 vs 13`, `5 vs 12`...) — `#1` и `#2` гарантированно не встречаются раньше финала; автоматические `BYE` для топ-посева при неполной сетке.
   - **Форматы:** `Single Elimination`, `Double Elimination` и `Swiss + Top-8 Playoff` (для 16+ участников), серии Bo1 / Bo3.
   - **Универсальность:** для PvP-игр сервер сам создаёт комнаты и шлёт уведомление (тост + Web Push + Telegram-бот с кнопкой входа); для соло-аркад (`snake`, `2048`, `tetris`) оба соперника в паре играют на одном турнирном `seed` с дедлайном, победителя автоматически определяет WASM/Native `deterministic_replay`.
   - **Защита живой сетки:** Check-in за 10–15 мин до старта, No-Show таймер (3–5 мин → техвин), памятные кубки/титулы в витрине профиля и управление сеткой в `/admin`.
2. **Еженедельные квесты (Weekly Quests):** 3 ротируемых задания на неделю поверх декларативного движка ачивок за бонусный сезонный XP.
3. **Клубы / Сквады (`[TAG]`):** мини-команды друзей с общим сезонным зачётом XP и закрытым лидербордом клуба.
4. **Реальные провайдеры Rewarded Ads** (Google H5 / РСЯ / House Ads) поверх уже заложенного `sdk.ads` и `platform_settings.ads_config`.
5. **Волна 2 игр + расширенные Steam-фичи:** перенос `alchemy`, `tower-defense`, `flower-shop`, новые **Морской бой (Fog of War)** и **Party-игры (Шпион / Trivia)**, плюс лента активности друзей, оценки игр и `Shift+Tab` Overlay.
