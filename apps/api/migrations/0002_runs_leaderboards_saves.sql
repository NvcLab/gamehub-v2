-- Migration 0002: Game runs (uuidv7, replay_blob, covering indexes),
-- best_scores, user_game_stats (playtime tracking), and cloud game_saves.

CREATE TYPE device_type AS ENUM ('desktop', 'mobile');
CREATE TYPE anticheat_status AS ENUM ('verified', 'flagged', 'rejected');

CREATE TABLE game_runs (
    id                UUID PRIMARY KEY DEFAULT uuidv7(),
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
    match_id          UUID,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_daily_date CHECK (
        (is_daily = FALSE AND daily_date IS NULL)
        OR (is_daily = TRUE AND daily_date IS NOT NULL)
    )
);

-- Covering & partial indexes for weekly/daily Valkey ZSET warm-up, player history,
-- moderation queue, and replay deduplication.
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

CREATE INDEX idx_user_game_stats_recent
    ON user_game_stats (user_id, last_played_at DESC);

CREATE TABLE game_saves (
    user_id         UUID NOT NULL REFERENCES users(id),
    game_slug       TEXT NOT NULL REFERENCES games(slug),
    schema_version  INT NOT NULL CHECK (schema_version >= 1),
    revision        BIGINT NOT NULL DEFAULT 1 CHECK (revision >= 1),
    device_label    TEXT NOT NULL DEFAULT '',
    payload_json    JSONB NOT NULL CHECK (octet_length(payload_json::TEXT) <= 262144),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, game_slug)
);
