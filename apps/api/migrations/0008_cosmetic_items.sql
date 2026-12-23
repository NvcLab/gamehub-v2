-- Migration 0008: Steam-style cosmetic items catalog (frames, backgrounds, titles, badges)

CREATE TABLE IF NOT EXISTS cosmetic_items (
    id             TEXT PRIMARY KEY,
    kind           TEXT NOT NULL CHECK (kind IN ('frame', 'background', 'title', 'badge')),
    rarity         TEXT NOT NULL DEFAULT 'common' CHECK (rarity IN ('common', 'rare', 'epic', 'legendary')),
    name_ru        TEXT NOT NULL,
    name_en        TEXT NOT NULL,
    description_ru TEXT NOT NULL DEFAULT '',
    description_en TEXT NOT NULL DEFAULT '',
    style_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_default     BOOLEAN NOT NULL DEFAULT false,
    sort_order     INT NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cosmetic_items_kind_sort
    ON cosmetic_items (kind, sort_order, id);

INSERT INTO cosmetic_items
    (id, kind, rarity, name_ru, name_en, description_ru, description_en, style_json, is_default, sort_order)
VALUES
    -- Frames
    (
        'frame:level_5',
        'frame',
        'rare',
        'Изумрудная рамка',
        'Emerald Glow',
        'Награда за достижение 5-го уровня.',
        'Unlocked upon reaching Level 5.',
        '{"primaryColor":"#10b981","secondaryColor":"#34d399","shape":"rounded","animation":"pulse","glow":true}'::jsonb,
        false,
        10
    ),
    (
        'frame:level_15',
        'frame',
        'epic',
        'Золотой шестиугольник',
        'Golden Hex',
        'Награда за достижение 15-го уровня.',
        'Unlocked upon reaching Level 15.',
        '{"primaryColor":"#f59e0b","secondaryColor":"#fde047","shape":"hex","animation":"spin","glow":true}'::jsonb,
        false,
        20
    ),
    (
        'frame:neon_cyber',
        'frame',
        'epic',
        'Неон-кибер',
        'Neon Cyber',
        'Киберпанковая неоновая рамка с переливом.',
        'Cyberpunk neon gradient frame with shimmer.',
        '{"primaryColor":"#06b6d4","secondaryColor":"#8b5cf6","shape":"rounded","animation":"shimmer","glow":true}'::jsonb,
        false,
        30
    ),
    (
        'frame:royal_crown',
        'frame',
        'legendary',
        'Королевский кристалл',
        'Royal Crown',
        'Легендарная ромбовидная рамка с золотым вращением.',
        'Legendary diamond frame with rotating gold-rose ring.',
        '{"primaryColor":"#f59e0b","secondaryColor":"#f43f5e","shape":"diamond","animation":"spin","glow":true}'::jsonb,
        false,
        40
    ),

    -- Backgrounds
    (
        'bg:arcade_grid',
        'background',
        'common',
        'Аркадная сетка',
        'Arcade Grid',
        'Классический фон-сетка аркадного зала.',
        'Classic arcade grid profile banner.',
        '{"primaryColor":"#4f46e5","secondaryColor":"#1e293b","pattern":"grid","animation":"none","glow":false}'::jsonb,
        true,
        10
    ),
    (
        'bg:neon_sunset',
        'background',
        'rare',
        'Неоновый закат',
        'Neon Sunset',
        'Фиолетово-розовые неоновые волны.',
        'Violet and rose synthwave banner.',
        '{"primaryColor":"#7c3aed","secondaryColor":"#f43f5e","pattern":"wave","animation":"pulse","glow":true}'::jsonb,
        false,
        20
    ),
    (
        'bg:starfield',
        'background',
        'epic',
        'Звёздное поле',
        'Starfield',
        'Глубокий космос с мерцающими звёздами.',
        'Deep navy cosmos with shimmering stars.',
        '{"primaryColor":"#0f172a","secondaryColor":"#06b6d4","pattern":"stars","animation":"shimmer","glow":true}'::jsonb,
        false,
        30
    ),
    (
        'bg:golden_vault',
        'background',
        'legendary',
        'Золотое хранилище',
        'Golden Vault',
        'Легендарные золотые блоки с сиянием.',
        'Legendary shimmering amber-orange blocks.',
        '{"primaryColor":"#d97706","secondaryColor":"#ea580c","pattern":"blocks","animation":"shimmer","glow":true}'::jsonb,
        false,
        40
    ),

    -- Titles
    (
        'ach_arcade_rookie',
        'title',
        'common',
        'Новичок аркады',
        'Arcade Rookie',
        'Первый шаг на пути к вершине таблицы лидеров.',
        'First step on the road to the leaderboard.',
        '{"primaryColor":"#64748b","secondaryColor":"#94a3b8","icon":"Gamepad2","glow":false}'::jsonb,
        false,
        10
    ),
    (
        'badge:veteran_10',
        'title',
        'rare',
        'Ветеран арены',
        'Arena Veteran',
        'Награда за достижение 10-го уровня.',
        'Awarded for reaching Level 10.',
        '{"primaryColor":"#3b82f6","secondaryColor":"#06b6d4","icon":"Shield","glow":true}'::jsonb,
        false,
        20
    ),
    (
        'title:night_hunter',
        'title',
        'epic',
        'Ночной охотник',
        'Night Hunter',
        'Для тех, кто ставит рекорды после полуночи.',
        'For players setting high scores past midnight.',
        '{"primaryColor":"#8b5cf6","secondaryColor":"#ec4899","icon":"Sparkles","glow":true}'::jsonb,
        false,
        30
    ),
    (
        'title:grandmaster',
        'title',
        'legendary',
        'Гроссмейстер',
        'Grandmaster',
        'Высший титул мастерства аркады.',
        'Highest title of arcade mastery.',
        '{"primaryColor":"#f59e0b","secondaryColor":"#f43f5e","icon":"Trophy","glow":true}'::jsonb,
        false,
        40
    ),

    -- Badges
    (
        'badge:founder',
        'badge',
        'legendary',
        'Основатель',
        'Founder',
        'Эксклюзивный значок первопроходцев GameHub.',
        'Exclusive badge for early GameHub pioneers.',
        '{"primaryColor":"#f59e0b","secondaryColor":"#fde047","icon":"Crown","glow":true}'::jsonb,
        false,
        10
    )
ON CONFLICT (id) DO NOTHING;
