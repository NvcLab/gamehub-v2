# GameHub v2 — Инфраструктура, Секреты и Деплой (`INFRA.md`)

**Целевая среда:** Homelab v2 (`infra-ingress` = единый Cloudflare Tunnel + Caddy, деплой через **Komodo** из **GHCR**, секреты через **Infisical**, ошибки в **GlitchTip**).  
**Хранилища:** **PostgreSQL 18** + **Valkey 9**.

---

## 1. Топология сети и единый контейнер

```text
Internet -> Cloudflare Edge (Immutable /assets/* + s-maxage GET cache)
         -> Cloudflare Tunnel -> infra-ingress Caddy (TLS + CF-Connecting-IP + ?ticket= redaction)
         -> gamehub-app:8080 (1 Rust binary: Axum API + /ws + pre-compressed .br/.gz Vite SPA)
              ├── postgres:18 (internal docker network, volume pg_data)
              └── valkey:9    (internal docker network, без persistence / или RDB snapshot)
```

- В `compose.yaml` **нет** собственного `cloudflared`, `nginx` или `caddy` — сервис подключается к внешней сети `infra-ingress` и проксируется единым Caddy.
- Все порты `postgres:18` и `valkey:9` **закрыты наружу** (доступны только внутри приватной сети стека).

---

## 2. Multi-Stage Docker-образ (GHCR)

Один итоговый образ `ghcr.io/nvclab/gamehub-v2:latest` (~50–70 МБ):
1. **`chef-planner` / `chef-builder` (Rust `1.89+`, `cargo-chef`):**
   - Кэширует зависимости для двух таргетов: native (`x86_64-unknown-linux-gnu`) и `wasm32-unknown-unknown`.
   - Собирает `apps/api` в `--release` (`panic = "unwind"`, `SQLX_OFFLINE=true`, встроенные миграции `sqlx::migrate!`).
   - Собирает все `games/*/engine` в `--profile wasm-release` (`wasm-pack` + `wasm-opt -Oz`, ~25–60 КБ/игра).
2. **`web-builder` (`node:22-slim` + `pnpm`):**
   - Копирует собранные `.wasm`-пакеты и собирает `apps/web` (`pnpm build`).
   - Предсжимает `dist/assets/*` и `dist/*.wasm` в `.br` (brotli quality 11) и `.gz` (gzip -9), чтобы `apps/api` отдавал файлы с 0% CPU на сжатие.
3. **`runtime` (`debian:bookworm-slim`):**
   - Ставит только `ca-certificates` + компактный кириллический шрифт (`fonts-dejavu-core` / `Inter` + `JetBrains Mono` в `/app/fonts` для `resvg` PNG OG-карточек).
   - Запускается от непривилегированного пользователя `appuser` (UID 10001).
   - Содержит `/app/gamehub-api`, `/app/static/` (SPA + `.br`/`.gz`) и `/app/games/*/game.json` (для синхронизации манифестов при старте).

---

## 3. Production `deploy/compose.prod.yml` (шаблон Stack для Komodo)

Файл `deploy/compose.prod.yml` хранится прямо в репозитории, чтобы **Komodo** мог подключить его как Git-linked Stack:

```yaml
services:
  gamehub:
    image: ghcr.io/nvclab/gamehub-v2:main
    container_name: gamehub-v2
    restart: unless-stopped
    env_file:
      - .env # инжектится через Infisical / Komodo
    environment:
      APP_HOST: 0.0.0.0
      APP_PORT: 8080
      STATIC_DIR: /app/static
      DATABASE_URL: postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}
      VALKEY_URL: redis://valkey:6379/0
    depends_on:
      postgres:
        condition: service_healthy
      valkey:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "/app/gamehub-api", "--healthcheck"]
      interval: 15s
      timeout: 5s
      retries: 3
    networks:
      - internal
      - infra-ingress
    deploy:
      resources:
        limits:
          memory: 512M

  postgres:
    image: postgres:18-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: ${POSTGRES_DB:-gamehub}
      POSTGRES_USER: ${POSTGRES_USER:-gamehub}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    command:
      - "postgres"
      - "-c"
      - "shared_buffers=256MB"
      - "-c"
      - "max_connections=50"
      - "-c"
      - "effective_cache_size=512MB"
    volumes:
      - pg_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-gamehub} -d ${POSTGRES_DB:-gamehub}"]
      interval: 10s
      timeout: 5s
      retries: 5
    networks:
      - internal

  valkey:
    image: valkey/valkey:9-alpine
    restart: unless-stopped
    command:
      - "valkey-server"
      - "--maxmemory"
      - "256mb"
      - "--maxmemory-policy"
      - "volatile-lru"
      - "--save"
      - ""
    healthcheck:
      test: ["CMD", "valkey-cli", "ping"]
      interval: 10s
      timeout: 3s
      retries: 5
    networks:
      - internal

volumes:
  pg_data:

networks:
  internal:
    internal: true
  infra-ingress:
    external: true
```

> **Почему `--maxmemory-policy volatile-lru` и `--save ""` для Valkey 9:**
> - Лидерборды (`lb:*` без TTL) не вытесняются при давлении памяти (вытесняются только кэши/эфемерные ключи с TTL).
> - После рестарта контейнера Valkey 9 `apps/api` автоматически прогревает все `ZSET` из PostgreSQL 18.

### 3.1 Автоматический деплой в Komodo (Zero-Touch CD)

Каждый зелёный мердж в `main` автоматически доставляется на homelab без ручных действий:

```text
PR merge -> main
  -> GitHub Actions (.github/workflows/release.yml)
     1. Прогон полного ci.yml (Rust + WASM + Web + check-project + Gitleaks)
     2. Docker Buildx -> push ghcr.io/nvclab/gamehub-v2:main + :sha-<sha> (SBOM + SLSA)
     3. HTTP POST на Komodo Stack Deploy Webhook (KOMODO_DEPLOY_WEBHOOK_URL + KOMODO_WEBHOOK_SECRET)
        -> Komodo синхронизирует deploy/compose.prod.yml, делает docker compose pull && up -d
        -> apps/api при старте применяет sqlx::migrate!() и прогревает Valkey 9 ZSET
     4. Post-deploy smoke-проверка GET https://gamehub.nvclab.com/api/v1/health (retry 10×5s)
```

- **Настройка Stack в Komodo (один раз):**
  - Git Repo: `NvcLab/gamehub-v2`, branch `main`, file path `deploy/compose.prod.yml`.
  - Включить `auto_pull = true` и **Deploy Webhook**; URL и secret сохранить в GitHub Actions Secrets (`KOMODO_DEPLOY_WEBHOOK_URL`, `KOMODO_WEBHOOK_SECRET`).
  - Включить `webhook_enabled` в Komodo также для автоматического подхватывания правок в `deploy/compose.prod.yml` и инъекции секретов из Infisical.
  - Откат в 1 клик: переключение тега на предыдущий `ghcr.io/nvclab/gamehub-v2:sha-<prev>` в Komodo.

### 3.2 Порядок выкатки зависимостей (`idwick` → `gamehub-v2`) и Dependabot

Так как GameHub v2 зависит от OIDC IdP **`idwick`** (`id.nvclab.com`), при минорных/мажорных обновлениях `idwick` (напр. `0.6 → 0.7`) сервер `idwick` должен обновляться **до** деплоя новой версии SDK в GameHub v2:

1. **Авто-PR обновлений через `.github/dependabot.yml` (создаётся в Фазе 0):**
   - Отслеживает `cargo`, `npm` (`pnpm`), `docker` и `github-actions`.
   - `idwick-sdk` (Rust) и `@idwick/sdk` (TS) выделены в отдельную группу PR — CI сразу проверяет сборку и тесты на совместимость, но PR **не мерджится автоматически** до выкатки `idwick` на проде.
2. **Порядок выкатки в Komodo (`Procedure`):**
   - В Komodo создаётся **Procedure `deploy-idwick-then-gamehub`** из 2 последовательных стадий:
     - **Stage 1:** `DeployStack(idwick)` (pull нового тега `ghcr.io/nvclab/idwick:vX.Y.Z` + ожидание `healthy` на `id.nvclab.com`).
     - **Stage 2:** `DeployStack(gamehub-v2)` (pull `ghcr.io/nvclab/gamehub-v2:main` + `sqlx::migrate!()` + прогрев Valkey 9 `ZSET`).
   - При обычных релизах GameHub v2 (без смены минорной версии `idwick`) работает быстрый одиночный Deploy Webhook `gamehub-v2`.
   - При обновлении `idwick` + SDK: 1) запускается Stage 1 / деплой `idwick` (или общая Procedure) → 2) мерджится зелёный PR Dependabot в `gamehub-v2` → `release.yml` проверяет `GET https://id.nvclab.com/.well-known/openid-configuration` (pre-deploy gate) и автоматически обновляет `gamehub-v2` в Komodo.

---

## 4. Конфигурация `infra-ingress` Caddy

Фрагмент для `Caddyfile` в `infra-ingress`:
```caddyfile
gamehub.nvclab.com {
    log {
        output stdout
        format filter {
            wrap json
            fields {
                request>uri query {
                    replace ticket REDACTED
                    replace seat_token REDACTED
                }
            }
        }
    }

    reverse_proxy gamehub-v2:8080 {
        header_up X-Real-IP {header.CF-Connecting-IP}
        header_up CF-Connecting-IP {header.CF-Connecting-IP}
        flush_interval -1
    }
}
```
- **Обязательно:** `replace ticket REDACTED` и `replace seat_token REDACTED` гарантируют, что одноразовые WS-тикеты никогда не оседают в access-логах.
- `flush_interval -1` обеспечивает нулевую буферизацию для WebSocket `/ws`.

### Правила Cloudflare Cache (Edge)
- `gamehub.nvclab.com/assets/*` → Respect Origin (`public, max-age=31536000, immutable`) — 95%+ трафика JS/CSS/WASM/шрифтов вообще не доходит до homelab.
- `gamehub.nvclab.com/og/*` → Respect Origin (`s-maxage=900`).
- `gamehub.nvclab.com/api/v1/games*`, `/api/v1/leaderboards/*`, `/api/v1/bootstrap` → Respect Origin (`s-maxage=15, stale-while-revalidate=30`, только при отсутствии заголовка `Authorization`).
- `gamehub.nvclab.com/ws` → Bypass Cache (WebSockets enabled).

---

## 5. Матрица секретов и переменных (Infisical)

Репозиторий уже привязан к Infisical через `.infisical.json` (`dev` / `prod`):

| Переменная | Обязательна | Описание |
|---|---|---|
| `APP_ENV` | Да | `development` \| `production` |
| `PUBLIC_ORIGIN` | Да | `https://gamehub.nvclab.com` (для CORS, Origin check WS, OG URL) |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Да | Доступ к PostgreSQL 18 |
| `IDWICK_ISSUER` | Да | `https://id.nvclab.com` |
| `IDWICK_AUDIENCE` / `IDWICK_CLIENT_ID` | Да | OIDC client/audience приложения GameHub |
| `IDWICK_INTERNAL_API_KEY` | Да (для TMA) | Ключ для `idwick-sdk::exchange_telegram_miniapp` |
| `ADMIN_SUBS` | Опц. | CSV fallback `idwick_sub` суперадминов |
| `DAILY_SECRET` | Да | 32+ байт CSPRNG для `HMAC-SHA256` сидов Daily Challenge |
| `SEAT_TOKEN_SECRET` | Да | 32+ байт CSPRNG для HMAC `guest_seat_token` и TMA API-токенов |
| `GLITCHTIP_DSN` / `VITE_GLITCHTIP_DSN` | Опц. | DSN для `sentry` Rust и `@sentry/react` (GlitchTip) |
| `TELEGRAM_BOT_ID` / `TELEGRAM_BOT_USERNAME` / `TELEGRAM_APP_SHORT_NAME` | Опц. | Для Dual-Launch `t.me/<bot>/<app>?startapp=...` и TMA auth |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` | Опц. | Bot API токен и secret header `X-Telegram-Bot-Api-Secret-Token` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Опц. | Ключи Web Push для PWA |

---

## 6. CI/CD, Наблюдаемость и Runbook восстановления

### 6.1 GitHub Actions Pipeline
1. **Rust Job:** `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `SQLX_OFFLINE=true cargo nextest run --workspace`.
2. **WASM + Web Job:** сборка всех `games/*/engine` через `wasm-pack --profile wasm-release` + `wasm-opt -Oz` → `pnpm typecheck` → `biome check` → `pnpm test` → `pnpm build`.
3. **Contract & Parity Job (`scripts/check-project`):**
   - Валидация всех `games/*/game.json` по JSON Schema + проверка имён иконок `lucide-react`;
   - 100% паритет ключей и `{{placeholder}}` между `en.json` и `ru.json`;
   - OpenAPI drift (`apps/api --export-openapi` vs `packages/api-client`) и `ts-rs` drift (`packages/game-sdk/src/generated/`).
4. **Release Job (на push в `main`):** multi-stage Docker build + push `ghcr.io/nvclab/gamehub-v2:latest` и `:<sha>` → webhook/auto-pull в **Komodo**.

### 6.2 Бэкапы и восстановление
- **PostgreSQL 18:** ежедневный `pg_dump --format=custom` с ротацией (7 дневных + 4 недельных) на внешнее хранилище homelab.
- **Миграции:** применяются автоматически при старте `apps/api` (`sqlx::migrate!`), перед выкаткой breaking-миграции делается snapshot `pg_dump`.
- **Потеря / рестарт Valkey 9:** zero-panic — `apps/api` сам пересоберёт все лидерборды из PG 18 при запуске (или вручную кнопкой `Rebuild ZSETs` в `/admin/overview`).
- **Аварийное отключение подсистем:** через `/admin/overview` (`Maintenance Mode` или `Feature Flags` — без редеплоя и SSH).
