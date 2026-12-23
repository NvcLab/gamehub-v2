-- Migration 0009: Expanded Steam-style cosmetics catalog (33 total items)
-- logically distributed across level progression milestones and game/platform achievements.

INSERT INTO cosmetic_items
    (id, kind, rarity, name_ru, name_en, description_ru, description_en, style_json, is_default, sort_order)
VALUES
    -- Additional Frames
    (
        'frame:cobalt_ring',
        'frame',
        'common',
        'Кобальтовое кольцо',
        'Cobalt Ring',
        'Чистая синяя рамка за достижение 2-го уровня.',
        'Clean blue ring unlocked at Level 2.',
        '{"primaryColor":"#3b82f6","secondaryColor":"#60a5fa","shape":"circle","animation":"none","glow":false}'::jsonb,
        false,
        5
    ),
    (
        'frame:crimson_pulse',
        'frame',
        'rare',
        'Алый импульс',
        'Crimson Pulse',
        'За 500 очков в классической Змейке со стенами.',
        'Unlocked for scoring 500 points in Classic Snake.',
        '{"primaryColor":"#ef4444","secondaryColor":"#f97316","shape":"rounded","animation":"pulse","glow":true}'::jsonb,
        false,
        15
    ),
    (
        'frame:frost_hex',
        'frame',
        'epic',
        'Ледяной кристалл',
        'Frost Hex',
        'Награда за достижение 20-го уровня.',
        'Unlocked upon reaching Level 20.',
        '{"primaryColor":"#38bdf8","secondaryColor":"#e0f2fe","shape":"hex","animation":"shimmer","glow":true}'::jsonb,
        false,
        25
    ),
    (
        'ach_veteran_frame',
        'frame',
        'epic',
        'Рамка ветерана',
        'Veteran Frame',
        'Награда за 100 сыгранных партий в любых играх.',
        'Unlocked after finishing 100 games across the hub.',
        '{"primaryColor":"#a855f7","secondaryColor":"#ec4899","shape":"hex","animation":"pulse","glow":true}'::jsonb,
        false,
        35
    ),
    (
        'frame:void_prism',
        'frame',
        'legendary',
        'Призма пустоты',
        'Void Prism',
        'Легендарная награда за 40-й уровень.',
        'Legendary frame awarded at Level 40.',
        '{"primaryColor":"#6366f1","secondaryColor":"#f43f5e","shape":"diamond","animation":"spin","glow":true}'::jsonb,
        false,
        45
    ),

    -- Additional Backgrounds
    (
        'bg:midnight_grid',
        'background',
        'common',
        'Ночная сетка',
        'Midnight Grid',
        'Сдержанный тёмный фон за достижение 3-го уровня.',
        'Sleek dark grid unlocked at Level 3.',
        '{"primaryColor":"#1e293b","secondaryColor":"#334155","pattern":"grid","animation":"none","glow":false}'::jsonb,
        false,
        12
    ),
    (
        'bg:emerald_matrix',
        'background',
        'rare',
        'Изумрудная матрица',
        'Emerald Matrix',
        'Неоновая зелёная сетка за достижение 7-го уровня.',
        'Glowing emerald grid unlocked at Level 7.',
        '{"primaryColor":"#064e3b","secondaryColor":"#10b981","pattern":"grid","animation":"pulse","glow":true}'::jsonb,
        false,
        18
    ),
    (
        'bg:cyber_blocks',
        'background',
        'epic',
        'Кибер-блоки',
        'Cyber Blocks',
        'Геометрический фон за 12-й уровень или 200 линий в Тетрисе.',
        'Geometric banner for Level 12 or clearing 200 Tetris lines.',
        '{"primaryColor":"#312e81","secondaryColor":"#a855f7","pattern":"blocks","animation":"shimmer","glow":true}'::jsonb,
        false,
        25
    ),
    (
        'bg:aurora_wave',
        'background',
        'epic',
        'Северное сияние',
        'Aurora Wave',
        'Переливающиеся волны за достижение 25-го уровня.',
        'Shimmering aurora waves unlocked at Level 25.',
        '{"primaryColor":"#0f766e","secondaryColor":"#38bdf8","pattern":"wave","animation":"shimmer","glow":true}'::jsonb,
        false,
        35
    ),
    (
        'bg:crimson_nebula',
        'background',
        'legendary',
        'Алая туманность',
        'Crimson Nebula',
        'Космический фон за достижение 50-го уровня.',
        'Cosmic nebula banner unlocked at Level 50.',
        '{"primaryColor":"#4c0519","secondaryColor":"#f59e0b","pattern":"stars","animation":"pulse","glow":true}'::jsonb,
        false,
        45
    ),

    -- Additional Titles
    (
        'ach_streak_master',
        'title',
        'rare',
        'Хранитель серии',
        'Streak Keeper',
        'За 7 дней подряд в ежедневных играх.',
        'Unlocked for a 7-day daily challenge streak.',
        '{"primaryColor":"#f97316","secondaryColor":"#facc15","icon":"Flame","glow":true}'::jsonb,
        false,
        22
    ),
    (
        'ach_night_owl',
        'title',
        'rare',
        'Ночная сова',
        'Night Owl',
        'За партию сразу после полуночи по UTC.',
        'Unlocked for playing right after UTC midnight.',
        '{"primaryColor":"#6366f1","secondaryColor":"#38bdf8","icon":"Moon","glow":true}'::jsonb,
        false,
        25
    ),
    (
        'title:speedrunner',
        'title',
        'epic',
        'Спидраннер',
        'Speedrunner',
        'За прохождение Спринта 40 в Тетрисе быстрее минуты.',
        'Unlocked for clearing Tetris Sprint 40 in under 60 seconds.',
        '{"primaryColor":"#06b6d4","secondaryColor":"#10b981","icon":"Zap","glow":true}'::jsonb,
        false,
        35
    ),
    (
        'title:legend_30',
        'title',
        'legendary',
        'Легенда арены',
        'Arena Legend',
        'Почётный титул за достижение 30-го уровня.',
        'Prestigious title unlocked at Level 30.',
        '{"primaryColor":"#f59e0b","secondaryColor":"#ec4899","icon":"Crown","glow":true}'::jsonb,
        false,
        45
    ),

    -- Additional Badges
    (
        'badge:snake_charmer',
        'badge',
        'rare',
        'Заклинатель змей',
        'Snake Charmer',
        'За достижение в Змейке (100+ очков за партию).',
        'Earned in Snake for scoring 100+ points in one game.',
        '{"primaryColor":"#10b981","secondaryColor":"#22c55e","icon":"Star","glow":false}'::jsonb,
        false,
        15
    ),
    (
        'badge:tetris_architect',
        'badge',
        'rare',
        'Архитектор блоков',
        'Block Architect',
        'За первый чистый тетрис (4 линии за раз).',
        'Earned for clearing 4 lines at once in Tetris.',
        '{"primaryColor":"#8b5cf6","secondaryColor":"#38bdf8","icon":"Award","glow":true}'::jsonb,
        false,
        20
    ),
    (
        'badge:tile_2048',
        'badge',
        'epic',
        'Мастер 2048',
        '2048 Master',
        'За собранную плитку 2048.',
        'Earned for forging the 2048 tile.',
        '{"primaryColor":"#f59e0b","secondaryColor":"#fbbf24","icon":"Gem","glow":true}'::jsonb,
        false,
        25
    ),
    (
        'badge:gomoku_strategist',
        'badge',
        'epic',
        'Стратег гомоку',
        'Gomoku Strategist',
        'За победу на большом поле 15×15.',
        'Earned for winning a 15×15 Gomoku match.',
        '{"primaryColor":"#3b82f6","secondaryColor":"#8b5cf6","icon":"Swords","glow":true}'::jsonb,
        false,
        30
    ),
    (
        'ach_xp_gold',
        'badge',
        'epic',
        'Золотой запас',
        'Golden Reserve',
        'За накопление 10 000 общего опыта.',
        'Earned upon reaching 10,000 total XP.',
        '{"primaryColor":"#eab308","secondaryColor":"#f97316","icon":"Sparkles","glow":true}'::jsonb,
        false,
        35
    ),
    (
        'badge:immortal_50',
        'badge',
        'legendary',
        'Бессмертный',
        'Immortal',
        'Высший значок за достижение 50-го уровня.',
        'Ultimate badge unlocked at Level 50.',
        '{"primaryColor":"#f43f5e","secondaryColor":"#f59e0b","icon":"Medal","glow":true}'::jsonb,
        false,
        50
    )
ON CONFLICT (id) DO NOTHING;
