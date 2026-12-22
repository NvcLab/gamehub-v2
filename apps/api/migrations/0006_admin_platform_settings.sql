-- Migration 0006: Admin v2 platform settings seed & per-game XP/mode config

CREATE TABLE IF NOT EXISTS platform_settings (
    key         TEXT PRIMARY KEY,
    value_json  JSONB NOT NULL,
    updated_by  UUID REFERENCES users(id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO platform_settings (key, value_json)
VALUES (
    'global',
    '{
        "maintenance_mode": false,
        "maintenance_message": "",
        "feature_flags": {
            "guest_play": true,
            "pvp_rooms": true,
            "quick_match": true,
            "room_chat": true,
            "daily_challenges": true,
            "replays": true
        },
        "limits": {
            "max_active_rooms_per_user": 3,
            "chat_cooldown_ms": 1500,
            "max_chat_length": 240
        }
    }'::jsonb
)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE games
    ADD COLUMN IF NOT EXISTS xp_multiplier REAL NOT NULL DEFAULT 1.0;

ALTER TABLE games
    ADD COLUMN IF NOT EXISTS disabled_modes TEXT[] NOT NULL DEFAULT '{}';
