# Правила разработки, Issues, PR и Git-workflow (`CONTRIBUTING.md`)

Единые правила для людей и всех ИИ-агентов в репозитории `NvcLab/gamehub-v2`.

---

## 1. Правила оформления GitHub Issues

### 1.1 Заголовок
- Для задач MVP (привязанных к Milestone `v2.0-m0` … `v2.0-m6`):
  `[M<n>] <Краткое действие на английском или русском>`  
  Пример: `[M2] Implement Valkey 9 ZSET leaderboards & Cloud Saves (409 Conflict)`
- Для багов и задач вне MVP:
  `<type>(<area>): <Краткое описание>`  
  Пример: `fix(tetris): prevent wall-kick out of bounds on right edge`

### 1.2 Обязательная структура тела Issue
1. **`## Цель`** — 1–2 предложения: какую продуктовую или техническую задачу закрывает Issue.
2. **`## Ссылки на спецификацию`** — конкретные разделы `docs/DESIGN.md`, `docs/DATABASE.md`, `docs/API_PROTOCOL.md`, `docs/GAME_AUTHORING.md`, `docs/UI_SYSTEM.md`, `docs/INFRA.md`.
3. **`## Задачи`** — чек-лист конкретных шагов (`- [ ] ...`).
4. **`## Критерии приёмки (DoD)`** — проверяемые условия, при которых Issue можно закрывать (тесты, метрики, лимиты, паритет i18n).

### 1.3 Обязательные метаданные
- **Milestone:** любая задача MVP обязана быть привязана к одному из 7 Milestones (`v2.0-m0` … `v2.0-m6`).
- **Лейблы (минимум 2):**
  - Область (`area:*`): `area:api`, `area:web`, `area:wasm`, `area:sdk`, `area:db`, `area:realtime`, `area:game`, `area:admin`, `area:infra`, `area:telegram`.
  - Приоритет (`priority:*`): `priority:p0` (блокер фазы), `priority:p1` (важно в рамках фазы).
  - При необходимости: `bug`, `documentation`, `enhancement`.

---

## 2. Именование веток (Branch Naming)

**Запрещено** пушить, создавать PR или оставлять в репозитории автогенерированные имена веток от worktree/IDE (например, `Nuncvc1v0/marakihau`, `agent-1`, `tmp`, `work`).

### Стандарт имени ветки
```text
<type>/<issue-id>-<short-kebab-slug>
```
Если задача не привязана к Issue:
```text
<type>/<short-kebab-slug>
```

| `<type>` | Когда использовать | Пример |
|---|---|---|
| `feat` | Новая функциональность или игра | `feat/21-snake-wasm-engine` |
| `fix` | Исправление бага | `fix/13-zset-sprint-asc-order` |
| `refactor` | Рефакторинг без изменения поведения | `refactor/room-engine-lock` |
| `docs` | Архитектура и документация | `docs/contributing-and-pr-rules` |
| `test` | Добавление или починка тестов | `test/anticheat-zstd-bomb` |
| `chore` | Зависимости, скрипты, конфиги | `chore/5-dockerfile-pg18-valkey9` |
| `perf` | Оптимизация производительности / WASM | `perf/wasm-opt-size` |
| `ci` | GitHub Actions / GHCR / Komodo | `ci/nextest-caching` |

Переименование текущей worktree-ветки перед пушем:
```bash
git branch -m <type>/<issue-id>-<short-kebab-slug>
```

---

## 3. Коммиты (Conventional Commits)

```text
<type>(<optional-scope>): <imperative lowercase summary>

<optional body explaining WHY, not WHAT>
```

- **Типы:** `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`.
- **Scopes:** `api`, `web`, `wasm`, `game-core`, `game-sdk`, `api-client`, `db`, `realtime`, `admin`, `infra`, `telegram`, `snake`, `2048`, `tetris`, `tic-tac-toe`.
- Длина первой строки ≤ 72 символов, без точки в конце.
- **Не добавлять** трейлер `Co-Authored-By`.

---

## 4. Правила оформления Pull Requests (PR)

### 4.1 Заголовок PR
Строго в формате Conventional Commits (при squash-мердже он становится заголовком коммита в `main`):
```text
feat(api): implement GETDEL ws_ticket and idwick-sdk auth (#7)
```

### 4.2 Описание PR (см. `.github/pull_request_template.md`)
- **`Closes #<id>`** — обязательная привязка к закрываемому Issue (автоматически закроет Issue при мердже в `main`).
- **`## Что сделано`** — 3–6 лаконичных буллетов по сути изменений.
- **`## Проверки`** — список выполненных команд верификации и их статус.
- **`## Скриншоты / UX`** — для UI-изменений (Desktop + Mobile/TMA, если применимо).
- Указать соответствующий **Milestone** и `area:*` лейблы (как у связанного Issue).

### 4.3 Обязательный чек-лист перед мерджем
- [ ] Ветка переименована в `<type>/<issue-id>-<slug>` и актуализирована поверх `origin/main` (`git fetch origin && git rebase origin/main`).
- [ ] Rust (если менялся): `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo nextest run` (или `cargo test --workspace`).
- [ ] Web/SDK (если менялись): `pnpm typecheck`, `biome check`, `pnpm test`, `pnpm build`.
- [ ] Контракты и переводы: `python3 scripts/check-project.py` (схема `game.json`, 100% EN/RU паритет, отсутствие OpenAPI / `ts-rs` дрифта).
- [ ] Нет `.unwrap()`/`.expect()` в рабочем Rust-коде, нет секретов и случайных временных файлов в `git diff`.

---

## 5. Протокол автономного слияния в `main` (для ИИ-агентов)

ИИ-агент сам доводит задачу до `main` сразу после прохождения всех проверок:

```bash
# 1. Привести имя ветки к стандарту (если ещё не приведено)
git branch -m feat/1-rust-workspace

# 2. Актуализировать поверх origin/main
git fetch origin
git rebase origin/main

# 3. Запушить ветку
git push -u origin HEAD

# 4. Создать PR с привязкой к Issue, Milestone и лейблам
gh pr create \
  --base main \
  --title "feat(core): initialize Rust workspace and game-core" \
  --body "Closes #1 ..." \
  --milestone "v2.0-m0: Phase 0 — Foundation & CI" \
  --label "area:wasm,area:api,priority:p0"

# 5. Дождаться зелёного CI (если настроен) и вмерджить в main с удалением удалённой ветки
gh pr checks --watch || true
gh pr merge --squash --delete-branch

# 6. Синхронизировать локальный main и удалить локальную ветку (в т.ч. в основном worktree)
git fetch origin main
git checkout --detach origin/main   # если main чекаутнут в другом worktree
git branch -D feat/1-rust-workspace
```

> **Правило чистоты веток:** после завершения задачи в `origin` и локально не должно оставаться смерженных или безымянных worktree-веток.
