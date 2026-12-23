-- Migration 0007: Admin v3 promo codes, chat mute, user reports moderation fields, and system notifications

ALTER TYPE notification_kind ADD VALUE IF NOT EXISTS 'system';

CREATE TABLE IF NOT EXISTS redeem_codes (
    id           UUID PRIMARY KEY DEFAULT uuidv7(),
    code         TEXT UNIQUE NOT NULL,
    reward_kind  TEXT NOT NULL CHECK (reward_kind IN ('xp', 'streak_freeze', 'unlock')),
    reward_value TEXT NOT NULL,
    unlock_kind  TEXT,
    max_uses     INT NOT NULL DEFAULT 1 CHECK (max_uses > 0),
    used_count   INT NOT NULL DEFAULT 0 CHECK (used_count >= 0),
    expires_at   TIMESTAMPTZ,
    is_active    BOOLEAN NOT NULL DEFAULT true,
    note         TEXT,
    created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_redeem_codes_code
    ON redeem_codes (code);

CREATE TABLE IF NOT EXISTS redeem_code_uses (
    code_id     UUID NOT NULL REFERENCES redeem_codes(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (code_id, user_id)
);

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS chat_muted_until TIMESTAMPTZ;

ALTER TABLE user_reports
    ADD COLUMN IF NOT EXISTS room_code TEXT;

ALTER TABLE user_reports
    ADD COLUMN IF NOT EXISTS review_note TEXT;

CREATE INDEX IF NOT EXISTS idx_user_reports_status_created
    ON user_reports (status, created_at DESC);
