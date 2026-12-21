# GameHub v2 — База данных (PostgreSQL 18) и Valkey 9 (`DATABASE.md`)

**СУБД:** PostgreSQL 18 (`postgres:18-alpine` / `postgres:18`)  
**In-Memory / Realtime:** Valkey 9 (`valkey/valkey:9-alpine`)  
**Миграции:** `sqlx::migrate!` в `apps/api/migrations/` (compile-time проверка через `.sqlx/` offline cache)

---

## 1. Принципы проектирования PostgreSQL 18

1. **Нативный `uuidv7()` для событийных таблиц:** PostgreSQL 18 включает встроенную функцию `uuidv7()`. Все растущие таблицы (`game_runs`, `pvp_matches`, `pvp_rating_history`, `notifications`, `user_reports`, `announcements`, `moderation_logs`) используют `DEFAULT uuidv7()` — монотонные ключи дают идеальную локальность B-tree индексов и минимальную фрагментацию страниц.
2. **PostgreSQL = Source of Truth, Valkey 9 = пересобираемый горячий слой:** при полной очистке Valkey 9 платформа автоматически прогревает `ZSET`-лидерборды из `best_scores` / `game_runs` / `seasonal_xp` / `pvp_ratings` без потери данных.
3. **Анонимизация вместо физического удаления:** строка `users` не удаляется `DELETE`, чтобы не разрушать `pvp_matches` и H2H-историю друзей; при удалении профиля выставляется `anonymized_at`, очищаются PII/каналы/сейвы, а `display_name` становится `Deleted Player`.
4. **Строгие ограничения на уровне БД:** `CHECK`, `UNIQUE`, внешние ключи и лимиты размеров (`octet_length`) защищают инварианты даже при баге в приложении.

---

## 2. Полная схема PostgreSQL 18 (миграции 0001–0005)

### Миграция 0001 — Пользователи, каталог игр и настройки платформы

```sql
CREATE TYPE user_role AS ENUM ('user', 'moderator', 'admin');

CREATE TABLE users (
    id                      UUID PRIMARY KEY DEFAULT uuidv7(),
    idwick_sub              TEXT NOT NULL UNIQUE,
    username                TEXT NOT NULL UNIQUE,
    display_name            TEXT NOT NULL,
    avatar_url              TEXT,
    role                    user_role NOT NULL DEFAULT 'user',

    -- Гранулярные санкции
    is_banned               BOOLEAN NOT NULL DEFAULT FALSE,
    banned_until            TIMESTAMPTZ,
    chat_muted_until        TIMESTAMPTZ,
    leaderboard_banned      BOOLEAN NOT NULL DEFAULT FALSE,

    -- Вечная прогрессия и Daily-стрик
    xp                      BIGINT NOT NULL DEFAULT 0 CHECK (xp >= 0),
    level                   INT NOT NULL DEFAULT 1 CHECK (level >= 1),
    daily_streak            INT NOT NULL DEFAULT 0 CHECK (daily_streak >= 0),
    daily_last_completed    DATE,
    streak_freezes_left     SMALLINT NOT NULL DEFAULT 2 CHECK (streak_freezes_left >= 0),
    streak_freeze_reset_at  DATE NOT NULL DEFAULT date_trunc('month', now() AT TIME ZONE 'UTC')::DATE,

    -- Витрина, приватность, избранные игры, управление, доступность, per-game настройки
    profile_json            JSONB NOT NULL DEFAULT '{}'::JSONB,

    anonymized_at           TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_users_username_lower ON users (lower(username));
CREATE INDEX idx_users_last_seen ON users (last_seen_at DESC);

CREATE TABLE games (
    slug                TEXT PRIMARY KEY,
    version             TEXT NOT NULL,
    engine_version      SMALLINT NOT NULL DEFAULT 1 CHECK (engine_version >= 1),
    current_season_id   INT NOT NULL DEFAULT 1 CHECK (current_season_id >= 1),
    category            TEXT NOT NULL,
    accent              TEXT NOT NULL,
    config_json         JSONB NOT NULL,          -- SSOT из games/<slug>/game.json
    admin_overrides_json JSONB NOT NULL DEFAULT '{}'::JSONB, -- disabledModes и др.
    is_enabled          BOOLEAN NOT NULL DEFAULT TRUE,
    is_featured         BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order          INT NOT NULL DEFAULT 100,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE platform_settings (
    key         TEXT PRIMARY KEY,                -- maintenance_mode, feature_flags, chat_stopwords, ads_config, xp_event_config, current_global_season
    value_json  JSONB NOT NULL,
    updated_by  UUID REFERENCES users(id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### Миграция 0002 — Заезды, лидерборды, статистика времени и облачные сейвы

```sql
CREATE TYPE device_type AS ENUM ('desktop', 'mobile');
CREATE TYPE anticheat_status AS ENUM ('verified', 'flagged', 'rejected');

CREATE TABLE game_runs (
    id                UUID PRIMARY KEY DEFAULT uuidv7(), -- публичный Match ID
    user_id           UUID NOT NULL REFERENCES users(id),
    game_slug         TEXT NOT NULL REFERENCES games(slug),
    mode_id           TEXT NOT NULL,
    engine_version    SMALLINT NOT NULL,
    season_id         INT NOT NULL,
    device_type       device_type NOT NULL,
    score             BIGINT NOT NULL,
    duration_ms       INT NOT NULL CHECK (duration_ms >= 0),
    is_daily          BOOLEAN NOT NULL DEFAULT FALSE,
    daily_date        DATE,
    seed              TEXT NOT NULL,
    metadata_json     JSONB NOT NULL DEFAULT '{}'::JSONB,
    replay_sha256     BYTEA,
    replay_blob       BYTEA CHECK (replay_blob IS NULL OR octet_length(replay_blob) <= 65536),
    anticheat_status  anticheat_status NOT NULL,
    anticheat_reason  TEXT,
    match_id          UUID,                      -- FK на pvp_matches добавляется в 0004
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_daily_date CHECK ((is_daily = FALSE AND daily_date IS NULL) OR (is_daily = TRUE AND daily_date IS NOT NULL))
);

-- Покрывающие индексы под прогрев weekly/daily Valkey ZSET, историю игрока и админ-очередь
CREATE INDEX idx_runs_period_warmup
    ON game_runs (game_slug, mode_id, season_id, device_type, created_at DESC)
    INCLUDE (user_id, score)
    WHERE anticheat_status = 'verified';

CREATE INDEX idx_runs_daily_warmup
    ON game_runs (game_slug, mode_id, daily_date, device_type)
    INCLUDE (user_id, score)
    WHERE is_daily = TRUE AND anticheat_status = 'verified';

CREATE INDEX idx_runs_user_history
    ON game_runs (user_id, created_at DESC);

CREATE INDEX idx_runs_flagged_queue
    ON game_runs (created_at DESC)
    WHERE anticheat_status = 'flagged';

CREATE UNIQUE INDEX idx_runs_replay_dedup
    ON game_runs (user_id, game_slug, mode_id, replay_sha256)
    WHERE replay_sha256 IS NOT NULL;

CREATE TABLE best_scores (
    user_id      UUID NOT NULL REFERENCES users(id),
    game_slug    TEXT NOT NULL REFERENCES games(slug),
    mode_id      TEXT NOT NULL,
    season_id    INT NOT NULL,
    device_type  device_type NOT NULL,
    best_score   BIGINT NOT NULL,
    best_run_id  UUID NOT NULL REFERENCES game_runs(id),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, game_slug, mode_id, season_id, device_type)
);

CREATE INDEX idx_best_scores_warmup
    ON best_scores (game_slug, mode_id, season_id, device_type, best_score DESC);

CREATE TABLE user_game_stats (
    user_id         UUID NOT NULL REFERENCES users(id),
    game_slug       TEXT NOT NULL REFERENCES games(slug),
    playtime_sec    BIGINT NOT NULL DEFAULT 0 CHECK (playtime_sec >= 0),
    sessions_count  INT NOT NULL DEFAULT 0 CHECK (sessions_count >= 0),
    last_played_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, game_slug)
);

CREATE INDEX idx_user_game_stats_recent ON user_game_stats (user_id, last_played_at DESC);

CREATE TABLE game_saves (
    user_id         UUID NOT NULL REFERENCES users(id),
    game_slug       TEXT NOT NULL REFERENCES games(slug),
    schema_version  INT NOT NULL CHECK (schema_version >= 1),
    revision        BIGINT NOT NULL DEFAULT 1 CHECK (revision >= 1), -- Optimistic Locking
    device_label    TEXT NOT NULL DEFAULT '',
    payload_json    JSONB NOT NULL CHECK (octet_length(payload_json::TEXT) <= 262144), -- 256 KiB
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, game_slug)
);
```

### Миграция 0003 — Daily Challenge, Ачивки, Сезонный XP, Инвентарь наград и Уведомления

```sql
CREATE TYPE achievement_kind AS ENUM ('one_shot', 'tiered', 'secret');
CREATE TYPE unlock_source AS ENUM ('level', 'achievement', 'redeem_code', 'tournament', 'admin', 'rewarded_ad');
CREATE TYPE notification_kind AS ENUM ('invite', 'friend_request', 'achievement', 'challenge', 'announcement');

CREATE TABLE daily_challenges (
    daily_date   DATE NOT NULL,
    game_slug    TEXT NOT NULL REFERENCES games(slug),
    mode_id      TEXT NOT NULL,
    seed         TEXT NOT NULL,
    config_json  JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (daily_date, game_slug, mode_id)
);

CREATE TABLE achievements (
    id            TEXT PRIMARY KEY,
    game_slug     TEXT REFERENCES games(slug), -- NULL = платформенная ачивка
    kind          achievement_kind NOT NULL,
    tiers_json    JSONB NOT NULL DEFAULT '[]'::JSONB,
    xp_reward     INT NOT NULL DEFAULT 50 CHECK (xp_reward >= 0),
    icon          TEXT NOT NULL,
    rule_json     JSONB NOT NULL,
    locales_json  JSONB NOT NULL,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_achievements (
    user_id         UUID NOT NULL REFERENCES users(id),
    achievement_id  TEXT NOT NULL REFERENCES achievements(id),
    tier_unlocked   SMALLINT NOT NULL DEFAULT 0 CHECK (tier_unlocked >= 0),
    progress_value  BIGINT NOT NULL DEFAULT 0 CHECK (progress_value >= 0),
    unlocked_at     TIMESTAMPTZ,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, achievement_id)
);

CREATE INDEX idx_user_achievements_rarity
    ON user_achievements (achievement_id)
    WHERE unlocked_at IS NOT NULL;

CREATE TABLE seasonal_xp (
    user_id     UUID NOT NULL REFERENCES users(id),
    season_id   INT NOT NULL CHECK (season_id >= 1),
    xp          BIGINT NOT NULL DEFAULT 0 CHECK (xp >= 0),
    level       INT NOT NULL DEFAULT 1 CHECK (level >= 1),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, season_id)
);

CREATE INDEX idx_seasonal_xp_lb ON seasonal_xp (season_id, xp DESC);

CREATE TABLE user_unlocks (
    user_id        UUID NOT NULL REFERENCES users(id),
    kind           TEXT NOT NULL, -- avatar_frame | title | card_accent | season_badge | tournament_trophy
    item_id        TEXT NOT NULL,
    source         unlock_source NOT NULL,
    metadata_json  JSONB NOT NULL DEFAULT '{}'::JSONB,
    unlocked_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, kind, item_id)
);

CREATE TABLE notifications (
    id            UUID PRIMARY KEY DEFAULT uuidv7(),
    user_id       UUID NOT NULL REFERENCES users(id),
    kind          notification_kind NOT NULL,
    payload_json  JSONB NOT NULL,
    read_at       TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_notifications_unread
    ON notifications (user_id, created_at DESC)
    WHERE read_at IS NULL;
```

### Миграция 0004 — Мультиплеер, Модульный рейтинг, Друзья, Каналы уведомлений и Жалобы

```sql
CREATE TYPE friendship_status AS ENUM ('pending', 'accepted', 'blocked');
CREATE TYPE rating_strategy AS ENUM ('glicko2_1v1', 'glicko2_ffa', 'openskill_team', 'seasonal_points');
CREATE TYPE report_target_type AS ENUM ('user', 'chat_message', 'game_run');
CREATE TYPE report_status AS ENUM ('open', 'resolved', 'dismissed');

CREATE TABLE pvp_matches (
    id           UUID PRIMARY KEY DEFAULT uuidv7(),
    room_code    TEXT NOT NULL,
    game_slug    TEXT NOT NULL REFERENCES games(slug),
    mode_id      TEXT NOT NULL,
    season_id    INT NOT NULL,
    is_ranked    BOOLEAN NOT NULL DEFAULT FALSE,
    winner_seat  SMALLINT,
    started_at   TIMESTAMPTZ NOT NULL,
    finished_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE game_runs
    ADD CONSTRAINT fk_game_runs_match FOREIGN KEY (match_id) REFERENCES pvp_matches(id);

CREATE TABLE match_participants (
    match_id       UUID NOT NULL REFERENCES pvp_matches(id) ON DELETE CASCADE,
    seat           SMALLINT NOT NULL,
    user_id        UUID REFERENCES users(id),     -- NULL для гостей в Casual
    guest_label    TEXT,
    team_id        SMALLINT,
    placement      SMALLINT NOT NULL CHECK (placement >= 1),
    score          BIGINT NOT NULL DEFAULT 0,
    rating_before  DOUBLE PRECISION,
    rating_delta   DOUBLE PRECISION,
    disconnected   BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (match_id, seat)
);

-- Быстрый расчёт H2H и истории PvP-матчей игрока
CREATE INDEX idx_match_participants_user ON match_participants (user_id, match_id DESC) WHERE user_id IS NOT NULL;

CREATE TABLE pvp_ratings (
    user_id         UUID NOT NULL REFERENCES users(id),
    game_slug       TEXT NOT NULL REFERENCES games(slug),
    mode_id         TEXT NOT NULL,
    season_id       INT NOT NULL,
    strategy        rating_strategy NOT NULL,
    rating          DOUBLE PRECISION NOT NULL DEFAULT 1500.0,
    params_json     JSONB NOT NULL DEFAULT '{}'::JSONB,
    matches_played  INT NOT NULL DEFAULT 0 CHECK (matches_played >= 0),
    wins            INT NOT NULL DEFAULT 0 CHECK (wins >= 0),
    losses          INT NOT NULL DEFAULT 0 CHECK (losses >= 0),
    draws           INT NOT NULL DEFAULT 0 CHECK (draws >= 0),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, game_slug, mode_id, season_id)
);

CREATE INDEX idx_pvp_ratings_warmup ON pvp_ratings (game_slug, mode_id, season_id, rating DESC);

CREATE TABLE pvp_rating_history (
    id                 UUID PRIMARY KEY DEFAULT uuidv7(),
    user_id            UUID NOT NULL REFERENCES users(id),
    match_id           UUID NOT NULL REFERENCES pvp_matches(id),
    game_slug          TEXT NOT NULL REFERENCES games(slug),
    mode_id            TEXT NOT NULL,
    rating_after       DOUBLE PRECISION NOT NULL,
    delta              DOUBLE PRECISION NOT NULL,
    params_after_json  JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_pvp_rating_history_user ON pvp_rating_history (user_id, game_slug, mode_id, created_at DESC);

CREATE TABLE friendships (
    user_a_id     UUID NOT NULL REFERENCES users(id),
    user_b_id     UUID NOT NULL REFERENCES users(id),
    status        friendship_status NOT NULL,
    requester_id  UUID NOT NULL REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_a_id, user_b_id),
    CONSTRAINT chk_user_order CHECK (user_a_id < user_b_id)
);

CREATE INDEX idx_friendships_b ON friendships (user_b_id, status);

CREATE TABLE ai_brain_states (
    game_slug   TEXT NOT NULL REFERENCES games(slug),
    mode_id     TEXT NOT NULL,
    variant     TEXT NOT NULL,
    state_json  JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (game_slug, mode_id, variant)
);

CREATE TABLE notification_channels (
    user_id                 UUID PRIMARY KEY REFERENCES users(id),
    web_push_subscriptions  JSONB NOT NULL DEFAULT '[]'::JSONB
        CHECK (jsonb_typeof(web_push_subscriptions) = 'array' AND jsonb_array_length(web_push_subscriptions) <= 5),
    telegram_chat_id        BIGINT UNIQUE,
    preferences_json        JSONB NOT NULL DEFAULT '{}'::JSONB,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_reports (
    id                      UUID PRIMARY KEY DEFAULT uuidv7(),
    reporter_id             UUID NOT NULL REFERENCES users(id),
    target_type             report_target_type NOT NULL,
    target_id               TEXT NOT NULL,
    reason                  TEXT NOT NULL,
    details                 TEXT NOT NULL DEFAULT '',
    evidence_snapshot_json  JSONB NOT NULL DEFAULT '{}'::JSONB,
    status                  report_status NOT NULL DEFAULT 'open',
    resolved_by             UUID REFERENCES users(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at             TIMESTAMPTZ
);

CREATE INDEX idx_user_reports_open ON user_reports (created_at DESC) WHERE status = 'open';
```

### Миграция 0005 — Анонсы, Промокоды и Аудит админки

```sql
CREATE TYPE announcement_kind AS ENUM ('banner', 'inbox', 'both');

CREATE TABLE announcements (
    id            UUID PRIMARY KEY DEFAULT uuidv7(),
    locales_json  JSONB NOT NULL,
    kind          announcement_kind NOT NULL,
    starts_at     TIMESTAMPTZ NOT NULL,
    ends_at       TIMESTAMPTZ NOT NULL,
    created_by    UUID NOT NULL REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_announcement_window CHECK (ends_at > starts_at)
);

CREATE TABLE redeem_codes (
    id           UUID PRIMARY KEY DEFAULT uuidv7(),
    code         TEXT NOT NULL,
    reward_json  JSONB NOT NULL,
    max_uses     INT NOT NULL CHECK (max_uses >= 1),
    used_count   INT NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
    expires_at   TIMESTAMPTZ,
    created_by   UUID NOT NULL REFERENCES users(id),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_redeem_codes_upper ON redeem_codes (upper(code));

CREATE TABLE redeem_code_claims (
    code_id     UUID NOT NULL REFERENCES redeem_codes(id),
    user_id     UUID NOT NULL REFERENCES users(id),
    claimed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (code_id, user_id)
);

CREATE TABLE moderation_logs (
    id           UUID PRIMARY KEY DEFAULT uuidv7(),
    admin_id     UUID NOT NULL REFERENCES users(id),
    action       TEXT NOT NULL,
    target_type  TEXT NOT NULL,
    target_id    TEXT NOT NULL,
    reason       TEXT NOT NULL DEFAULT '',
    diff_json    JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_moderation_logs_recent ON moderation_logs (created_at DESC);
```

---

## 3. Карта ключей и операций Valkey 9

| Ключ / Паттерн | Тип | TTL | Назначение и атомарность |
|---|---|---|---|
| `ws_ticket:{token}` | String (JSON) | 15s | Одноразовый тикет входа в `/ws`. Потребляется строго через **`GETDEL`**. |
| `run_token:{token}` | String (JSON) | 4h | Токен соло/Daily заезда (`user_id`, `slug`, `mode`, `engine_version`, `season`, `seed`, `started_at`, `device`). Строго **`GETDEL`**. |
| `tg_link:{token}` | String (JSON) | 10m | 128-бит CSPRNG deep-link привязки Telegram-бота (`user_id`, `username`). Строго **`GETDEL`** после подтверждения. |
| `lb:{slug}:{mode}:{season}:{device}:{period}` | Sorted Set | none / 14d | Rank-index лидербордов (`period` = `all_time`, `weekly:YYYY-Www`, `daily:YYYY-MM-DD`). `ZREVRANK` (`desc`) или `ZRANK` (`asc`). |
| `lb:pvp:{slug}:{mode}:{season}` | Sorted Set | none | Rank-index PvP-рейтингов (`rating`, `user_id`). |
| `lb:platform:season:{season}:xp` | Sorted Set | none | Сезонный лидерборд по уровню/XP. |
| `presence:user:{user_id}:conns` | Hash (`conn_id -> status_json`) | **Valkey 9 `HEXPIRE` 90s** | Мульти-вкладочный presence! Каждое соединение имеет свой field-TTL 90s (heartbeat 35s). Пользователь offline только когда Hash пуст. |
| `room:{code}:meta` | Hash | 30m | `slug`, `mode_id`, `phase`, `host_id`, `is_public`, `is_ranked`, `seq` (монотонный счётчик), `turn_deadline_ms`. |
| `room:{code}:state` | String (binary) | 30m | Сериализованный `postcard` state комнаты. |
| `room:{code}:seats` | Hash (`seat -> json`) | 30m | Участники (в т.ч. `guest_id`, HMAC-хэш `guest_seat_token`, `ready`, `disconnected_at`). |
| `room:{code}:chat` | List | 30m | Последние 50 сообщений (`LTRIM 0 49`). |
| `lock:room:{code}` | String (fencing UUID) | 5s | Распределённый lock с Lua-освобождением (`if GET == token then DEL`). |
| `room:timers` | Sorted Set | none | Общая очередь дедлайнов (`score = unix_ms`, member = `turn:{code}:{seq}` / `grace:{code}:{seat}` / `round:{code}:{seq}`). |
| `lobby:public:{slug}` | Sorted Set | none | Открытые публичные лобби (`score = created_unix_ms`, member = `code`). |
| `mm:{slug}:{mode}:{ranked\|casual}` | Sorted Set | none | Очередь Quick Match (`score = rating` или `joined_ms`). |
| `rl:{scope}:{id}` | String / ZSET | window | Sliding-window rate limits (чат, эмодзи, `ws_ticket`, `CF-Connecting-IP`, инвайты, rewarded ads). |
| `cache:ach:rarity` | Hash | 10m | Кэш `%` редкости ачивок (`achievement_id -> float`). |
| `cache:og:{hash}` | String (PNG) | 15m | Кэш сгенерированных `resvg` PNG OG-карточек. |
| `ws:user:{user_id}` | Pub/Sub | — | Персональный канал доставки инвайтов, заявок, ачивок и принудительного `kick` при бане. |
| `ws:room:{code}` | Pub/Sub | — | Шина событий комнаты (каждый WS-воркер применяет `project_state(viewer_seat)` перед отправкой в сокет). |

### Холодный старт и прогрев Valkey 9
- При старте `apps/api` (или по кнопке `Rebuild ZSETs` в `/admin/overview`) запускается фоновая идемпотентная задача `warmup_leaderboards`:
  1. `all_time` загружается батчами из `best_scores`;
  2. Текущие `weekly:YYYY-Www` и `daily:YYYY-MM-DD` — из `game_runs` по `idx_runs_period_warmup` и `idx_runs_daily_warmup`;
  3. `lb:pvp:*` — из `pvp_ratings`; `lb:platform:season:*:xp` — из `seasonal_xp`.
- Пока ключ `lb:*` помечен флагом `warming`, чтение безопасно деградирует на прямой запрос в PostgreSQL 18.
