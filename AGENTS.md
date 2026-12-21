# AGENTS.md — GameHub v2

Инструкции для всех ИИ-агентов и контрибьюторов, работающих в репозитории `NvcLab/gamehub-v2`.

## 1. Архитектура и документация (Single Source of Truth)
Перед началом любой задачи сверяйся с актуальной спецификацией:
- [docs/DESIGN.md](docs/DESIGN.md) — продуктовое видение, стек (Rust Axum + WASM + React 19), `GameSDK v2`, Dual-Launch (Web/PWA + Telegram Mini App), `DomainEvent`, прогрессия, админка.
- [docs/DATABASE.md](docs/DATABASE.md) — PostgreSQL 18 (`uuidv7()`, миграции 0001–0005) и карта ключей/TTL Valkey 9 (`HEXPIRE`, `GETDEL`, fencing locks).
- [docs/API_PROTOCOL.md](docs/API_PROTOCOL.md) — REST `/api/v1/*`, `ErrorEnvelope`, мультиплексированный `/ws` (`v: 1`) и Dual-Launch Link Resolver.
- [docs/GAME_AUTHORING.md](docs/GAME_AUTHORING.md) — формат `games/<slug>/` (`game.json`, `locales/`, `engine/`, `ui/`).
- [docs/UI_SYSTEM.md](docs/UI_SYSTEM.md) — дизайн-система Modern Arcade / Clean-Contrast, App Shell, `<RoomShell />` и Telegram Mini App.
- [docs/INFRA.md](docs/INFRA.md) — Docker/GHCR, Komodo `compose.yaml`, `infra-ingress` Caddy, секреты Infisical, GlitchTip.
- [docs/MVP_PLAN.md](docs/MVP_PLAN.md) — пошаговый план MVP (Фазы 0–6).
- [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) — подробные правила оформления Issues, PR, веток, коммитов и авто-мерджа.

## 2. Инженерные инварианты (нарушать запрещено)
- **Rust (`apps/api`, `crates/game-core`, `games/*/engine`):**
  - Запрещены `.unwrap()`, `.expect()`, `panic!()` в рабочем коде (`clippy::unwrap_used = "deny"`, `clippy::expect_used = "deny"`). Используй `thiserror` / `anyhow`.
  - Профиль `[profile.wasm-release]` (`panic = "abort"`, `opt-level = "z"`) применяется **только к WASM**, сервер всегда собирается с `panic = "unwind"`.
  - Все SQL-запросы совместимы с `SQLX_OFFLINE=true` (`.sqlx/` обновляется при изменении запросов).
- **Frontend (`apps/web`, `packages/*`, `games/*`):**
  - Иконки: только `lucide-react` + компоненты `shadcn/ui`.
  - Ввод в играх: только `KeyboardEvent.code` / `sdk.input` (никогда `e.key`), `KeyF` зарезервирован за Fullscreen, ноль `overflow-x`.
  - 100% паритет ключей и `{{placeholder}}` между `en.json` и `ru.json` (хаб и каждая игра).
  - Никаких самописных велосипедов для auth/OAuth — только `idwick-sdk 0.6.0` и `@idwick/sdk 0.6.0`.
- **Self-Contained Games:** 1 папка `games/<slug>/` содержит всю игру (`game.json`, `locales/`, `engine/`, `ui/`) с zero-touch auto-discovery.
- **Безопасность:** атомарный `GETDEL` для `ws_ticket` и `run_token`, строгий `project_state(viewer_seat)` для Fog of War, `zstd` `max_decoded_size = 128 КБ`, SSRF allowlist для Web Push, секреты только через Infisical.

## 3. Обязательный Git / Branch / PR / Self-Merge протокол для ИИ-агентов

Каждый ИИ-агент **обязан довести свою задачу до чистого вливания в `main`** (не оставлять висящих веток и недоведённых PR):

1. **Нормальное имя ветки (ОБЯЗАТЕЛЬНО):**
   - Никогда не пушь и не открывай PR из случайных/служебных веток worktree (вроде `Nuncvc1v0/marakihau`, `agent/tmp`, `worktree-*`).
   - Перед первым коммитом или пушем переименуй ветку по формату:
     `<type>/<issue-number>-<short-kebab-slug>` (или `<type>/<short-kebab-slug>`, если задача без Issue).
     Примеры: `feat/1-rust-workspace`, `fix/23-tetris-srs-kick`, `docs/contributing-rules`, `chore/5-ghcr-ci`.
   - Допустимые `<type>`: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`.
2. **Conventional Commits:**
   - Формат: `<type>(<scope>): <краткое описание в повелительном наклонении>` (напр. `feat(api): add GETDEL ws_ticket endpoint`).
   - Без трейлеров `Co-Authored-By`.
3. **Проверка качества перед слиянием:**
   - Запусти все релевантные проверки (для кодовых изменений: `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test` / `cargo nextest run`, `pnpm typecheck`, `biome check`, `pnpm test`, `pnpm build`, `python3 scripts/check-project.py`).
   - Не мерджи красный код.
4. **Оформление PR и самостоятельный мердж в `main`:**
   - Запушь нормально названную ветку в `origin`.
   - Если работа идёт по GitHub Issue — создай PR через `gh pr create` с заголовком в стиле Conventional Commits, привязкой к Milestone, лейблами и строкой `Closes #<id>` в описании (по шаблону `.github/pull_request_template.md`).
   - После прохождения проверок (если CI настроен и зелёный, либо локальные проверки пройдены для docs/setup) **сам вмерджи PR прямо в `main`** командой:
     `gh pr merge --squash --delete-branch` (или `git push origin HEAD:main` + удаление временной ветки для мелких docs-правок без PR).
   - **Уборка после мерджа:** обнови локальный `main` (`pull --ff-only origin main`) и удали локальную и удалённую рабочую ветку — в репозитории не должно оставаться старых смерженных веток.
5. **Оформление новых Issues:**
   - Следуй правилам [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md): префикс фазы `[M0]`–`[M6]` для задач MVP, секции `Цель` / `Ссылки на спецификацию` / `Задачи` / `Критерии приёмки (DoD)`, обязательные лейблы `area:*` + `priority:*` и привязка к Milestone.
