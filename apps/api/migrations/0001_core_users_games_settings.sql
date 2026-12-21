-- Migration 0001: Core tables — users (RBAC, sanctions, streaks, profile_json),
-- games catalog, and platform_settings with default seed rows.

CREATE TYPE user_role AS ENUM ('user', 'moderator', 'admin');

CREATE TABLE users (
    id                      UUID PRIMARY KEY DEFAULT uuidv7(),
    idwick_sub              TEXT NOT NULL UNIQUE,
    username                TEXT NOT NULL UNIQUE,
    display_name            TEXT NOT NULL,
    avatar_url              TEXT,
    role                    user_role NOT NULL DEFAULT 'user',

    -- Granular sanctions
    is_banned               BOOLEAN NOT NULL DEFAULT FALSE,
    banned_until            TIMESTAMPTZ,
    chat_muted_until        TIMESTAMPTZ,
    leaderboard_banned      BOOLEAN NOT NULL DEFAULT FALSE,

    -- Permanent progression and daily streak
    xp                      BIGINT NOT NULL DEFAULT 0 CHECK (xp >= 0),
    level                   INT NOT NULL DEFAULT 1 CHECK (level >= 1),
    daily_streak            INT NOT NULL DEFAULT 0 CHECK (daily_streak >= 0),
    daily_last_completed    DATE,
    streak_freezes_left     SMALLINT NOT NULL DEFAULT 2 CHECK (streak_freezes_left >= 0),
    streak_freeze_reset_at  DATE NOT NULL DEFAULT date_trunc('month', now() AT TIME ZONE 'UTC')::DATE,

    -- Showcase, privacy, favorites, controls, accessibility, per-game settings
    profile_json            JSONB NOT NULL DEFAULT '{}'::JSONB,

    anonymized_at           TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_users_username_lower ON users (lower(username));
CREATE INDEX idx_users_last_seen ON users (last_seen_at DESC);

CREATE TABLE games (
    slug                    TEXT PRIMARY KEY,
    version                 TEXT NOT NULL,
    engine_version          SMALLINT NOT NULL DEFAULT 1 CHECK (engine_version >= 1),
    current_season_id       INT NOT NULL DEFAULT 1 CHECK (current_season_id >= 1),
    category                TEXT NOT NULL,
    accent                  TEXT NOT NULL,
    config_json             JSONB NOT NULL,
    admin_overrides_json    JSONB NOT NULL DEFAULT '{}'::JSONB,
    is_enabled              BOOLEAN NOT NULL DEFAULT TRUE,
    is_featured             BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order              INT NOT NULL DEFAULT 100,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE platform_settings (
    key         TEXT PRIMARY KEY,
    value_json  JSONB NOT NULL,
    updated_by  UUID REFERENCES users(id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO platform_settings (key, value_json)
VALUES
    (
        'maintenance_mode',
        '{"enabled": false, "message_en": "", "message_ru": ""}'::JSONB
    ),
    (
        'feature_flags',
        '{"daily_enabled": true, "pvp_enabled": true, "guest_play_enabled": true, "social_enabled": true}'::JSONB
    ),
    (
        'ads_config',
        '{"provider": "disabled", "rewarded_enabled": false}'::JSONB
    ),
    (
        'current_global_season',
        '{"id": 1, "name": "Season 1", "started_at": "2026-01-01T00:00:00Z"}'::JSONB
    ),
    (
        'chat_stopwords',
        '{"words": []}'::JSONB
    ),
    (
        'xp_event_config',
        '{"multiplier": 1.0, "active": false, "ends_at": null}'::JSONB
    )
ON CONFLICT (key) DO NOTHING;
