-- Migration 0005: Admin audit logs & platform announcements (PostgreSQL 18 uuidv7)

CREATE TABLE audit_logs (
    id           UUID PRIMARY KEY DEFAULT uuidv7(),
    actor_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action       TEXT NOT NULL CHECK (char_length(trim(action)) > 0),
    target_type  TEXT NOT NULL CHECK (char_length(trim(target_type)) > 0),
    target_id    TEXT NOT NULL CHECK (char_length(trim(target_id)) > 0),
    details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_created_at
    ON audit_logs (created_at DESC);

CREATE INDEX idx_audit_logs_actor
    ON audit_logs (actor_id, created_at DESC);

CREATE TABLE platform_announcements (
    id          UUID PRIMARY KEY DEFAULT uuidv7(),
    title       TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 160),
    body        TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 2000),
    kind        TEXT NOT NULL DEFAULT 'info' CHECK (kind IN ('info', 'warning', 'event', 'maintenance')),
    is_active   BOOLEAN NOT NULL DEFAULT true,
    starts_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    ends_at     TIMESTAMPTZ,
    created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_platform_announcements_window CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE INDEX idx_platform_announcements_active
    ON platform_announcements (is_active, starts_at DESC);
