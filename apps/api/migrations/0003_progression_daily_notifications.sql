-- Migration 0003: Daily challenges, achievements (one_shot/tiered/secret),
-- user_achievements, seasonal_xp, user_unlocks inventory, and notifications (uuidv7).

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
    game_slug     TEXT REFERENCES games(slug),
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

CREATE INDEX idx_seasonal_xp_lb
    ON seasonal_xp (season_id, xp DESC);

CREATE TABLE user_unlocks (
    user_id        UUID NOT NULL REFERENCES users(id),
    kind           TEXT NOT NULL,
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
