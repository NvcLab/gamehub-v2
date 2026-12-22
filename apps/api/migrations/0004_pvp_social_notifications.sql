-- Migration 0004: Realtime PvP matches & participants, modular PvP ratings & history,
-- symmetric friendships, server AI brain states, push notification channels, and user reports.

CREATE TYPE friendship_status AS ENUM ('pending', 'accepted', 'blocked');
CREATE TYPE rating_strategy AS ENUM ('glicko2_1v1', 'glicko2_ffa', 'openskill_team', 'seasonal_points');
CREATE TYPE report_target_type AS ENUM ('user', 'chat_message', 'game_run');
CREATE TYPE report_status AS ENUM ('open', 'resolved', 'dismissed');

CREATE TABLE pvp_matches (
    id           UUID PRIMARY KEY DEFAULT uuidv7(),
    room_code    TEXT NOT NULL,
    game_slug    TEXT NOT NULL REFERENCES games(slug),
    mode_id      TEXT NOT NULL,
    season_id    INT NOT NULL CHECK (season_id >= 1),
    is_ranked    BOOLEAN NOT NULL DEFAULT FALSE,
    winner_seat  SMALLINT CHECK (winner_seat IS NULL OR winner_seat >= 0),
    started_at   TIMESTAMPTZ NOT NULL,
    finished_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_pvp_matches_time_order CHECK (finished_at >= started_at)
);

CREATE INDEX idx_pvp_matches_game_mode_finished
    ON pvp_matches (game_slug, mode_id, season_id, finished_at DESC);

ALTER TABLE game_runs
    ADD CONSTRAINT fk_game_runs_match
    FOREIGN KEY (match_id) REFERENCES pvp_matches(id);

CREATE TABLE match_participants (
    match_id       UUID NOT NULL REFERENCES pvp_matches(id) ON DELETE CASCADE,
    seat           SMALLINT NOT NULL CHECK (seat >= 0),
    user_id        UUID REFERENCES users(id),
    guest_label    TEXT,
    team_id        SMALLINT CHECK (team_id IS NULL OR team_id >= 0),
    placement      SMALLINT NOT NULL CHECK (placement >= 1),
    score          BIGINT NOT NULL DEFAULT 0,
    rating_before  DOUBLE PRECISION,
    rating_delta   DOUBLE PRECISION,
    disconnected   BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (match_id, seat),
    CONSTRAINT chk_match_participant_identity CHECK (
        user_id IS NOT NULL OR guest_label IS NOT NULL
    )
);

-- Fast H2H calculations and player PvP match history lookups.
CREATE INDEX idx_match_participants_user
    ON match_participants (user_id, match_id DESC)
    WHERE user_id IS NOT NULL;

CREATE TABLE pvp_ratings (
    user_id         UUID NOT NULL REFERENCES users(id),
    game_slug       TEXT NOT NULL REFERENCES games(slug),
    mode_id         TEXT NOT NULL,
    season_id       INT NOT NULL CHECK (season_id >= 1),
    strategy        rating_strategy NOT NULL,
    rating          DOUBLE PRECISION NOT NULL DEFAULT 1500.0,
    params_json     JSONB NOT NULL DEFAULT '{}'::JSONB,
    matches_played  INT NOT NULL DEFAULT 0 CHECK (matches_played >= 0),
    wins            INT NOT NULL DEFAULT 0 CHECK (wins >= 0),
    losses          INT NOT NULL DEFAULT 0 CHECK (losses >= 0),
    draws           INT NOT NULL DEFAULT 0 CHECK (draws >= 0),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, game_slug, mode_id, season_id),
    CONSTRAINT chk_pvp_ratings_match_totals CHECK (wins + losses + draws <= matches_played)
);

CREATE INDEX idx_pvp_ratings_warmup
    ON pvp_ratings (game_slug, mode_id, season_id, rating DESC);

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

CREATE INDEX idx_pvp_rating_history_user
    ON pvp_rating_history (user_id, game_slug, mode_id, created_at DESC);

CREATE TABLE friendships (
    user_a_id     UUID NOT NULL REFERENCES users(id),
    user_b_id     UUID NOT NULL REFERENCES users(id),
    status        friendship_status NOT NULL,
    requester_id  UUID NOT NULL REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_a_id, user_b_id),
    CONSTRAINT chk_user_order CHECK (user_a_id < user_b_id),
    CONSTRAINT chk_requester_is_participant CHECK (
        requester_id = user_a_id OR requester_id = user_b_id
    )
);

CREATE INDEX idx_friendships_a
    ON friendships (user_a_id, status);

CREATE INDEX idx_friendships_b
    ON friendships (user_b_id, status);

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
        CHECK (
            jsonb_typeof(web_push_subscriptions) = 'array'
            AND jsonb_array_length(web_push_subscriptions) <= 5
        ),
    telegram_chat_id        BIGINT UNIQUE,
    preferences_json        JSONB NOT NULL DEFAULT '{}'::JSONB,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_notification_channels_active_web_push
    ON notification_channels (user_id)
    WHERE jsonb_array_length(web_push_subscriptions) > 0;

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
    resolved_at             TIMESTAMPTZ,
    CONSTRAINT chk_user_reports_resolution CHECK (
        (status = 'open' AND resolved_at IS NULL)
        OR (status <> 'open' AND resolved_at IS NOT NULL)
    )
);

CREATE INDEX idx_user_reports_open
    ON user_reports (created_at DESC)
    WHERE status = 'open';

CREATE INDEX idx_user_reports_target
    ON user_reports (target_type, target_id, created_at DESC);
