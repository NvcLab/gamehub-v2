-- Migration 0011: Cosmetic rewards for the 9 new Solo games
-- (Minesweeper, Wordle, Sudoku, Nonogram, Pipes, Mahjong, Dungeon 3x3, Suika Merge, Solitaire).

INSERT INTO cosmetic_items
    (id, kind, rarity, name_ru, name_en, description_ru, description_en, style_json, is_default, sort_order)
VALUES
    -- Minesweeper
    (
        'badge:sapper_flag',
        'badge',
        'rare',
        'Флаг сапёра',
        'Sapper Flag',
        'За уверенное разминирование поля в Сапёре.',
        'Earned for cleanly clearing a Minesweeper board.',
        '{"primaryColor":"#f43f5e","secondaryColor":"#fb7185","icon":"Flag","glow":true}'::jsonb,
        false,
        90
    ),
    (
        'frame:radar_sweep',
        'frame',
        'epic',
        'Луч сонара',
        'Sonar Sweep',
        'Тактическая рамка для тех, кто не ошибается на минном поле.',
        'Tactical frame for players who never miss a mine.',
        '{"primaryColor":"#e11d48","secondaryColor":"#f97316","shape":"hex","animation":"pulse","glow":true}'::jsonb,
        false,
        90
    ),

    -- Wordle
    (
        'badge:lexicon_quill',
        'badge',
        'rare',
        'Перо эрудита',
        'Lexicon Quill',
        'За отгаданные слова в «5 букв».',
        'Earned for cracking words in 5 Letters.',
        '{"primaryColor":"#10b981","secondaryColor":"#34d399","icon":"Feather","glow":true}'::jsonb,
        false,
        92
    ),
    (
        'frame:wordsmith_gold',
        'frame',
        'epic',
        'Золотой словарь',
        'Wordsmith Gold',
        'Рамка мастера слов с мягким золотым сиянием.',
        'Golden-trimmed frame for dedicated wordsmiths.',
        '{"primaryColor":"#059669","secondaryColor":"#fbbf24","shape":"rounded","animation":"shimmer","glow":true}'::jsonb,
        false,
        92
    ),

    -- Sudoku
    (
        'badge:logic_matrix',
        'badge',
        'rare',
        'Матрица логики',
        'Logic Matrix',
        'За безупречное решение сетки Судоку.',
        'Earned for solving a Sudoku grid cleanly.',
        '{"primaryColor":"#6366f1","secondaryColor":"#818cf8","icon":"Grid3x3","glow":true}'::jsonb,
        false,
        94
    ),
    (
        'frame:sudoku_zen',
        'frame',
        'epic',
        'Дзен-сетка',
        'Sudoku Zen',
        'Спокойная индиго-рамка для мастеров Судоку.',
        'Calm indigo frame for Sudoku masters.',
        '{"primaryColor":"#4f46e5","secondaryColor":"#38bdf8","shape":"circle","animation":"shimmer","glow":true}'::jsonb,
        false,
        94
    ),

    -- Nonogram
    (
        'badge:pixel_mosaic',
        'badge',
        'rare',
        'Пиксельная мозаика',
        'Pixel Mosaic',
        'За собранные японские кроссворды.',
        'Earned for completing Nonogram pixel art.',
        '{"primaryColor":"#8b5cf6","secondaryColor":"#c084fc","icon":"Sparkles","glow":true}'::jsonb,
        false,
        96
    ),
    (
        'background:nonogram_blueprint',
        'background',
        'epic',
        'Чертёж мозаики',
        'Mosaic Blueprint',
        'Глубокий фиолетовый чертёжный фон профиля.',
        'Deep violet blueprint profile backdrop.',
        '{"primaryColor":"#2e1065","secondaryColor":"#6d28d9","pattern":"grid","glow":true}'::jsonb,
        false,
        96
    ),

    -- Pipes
    (
        'badge:hydro_valve',
        'badge',
        'rare',
        'Гидроклапан',
        'Hydro Valve',
        'За собранный водопровод без единой протечки.',
        'Earned for connecting a leak-free pipe network.',
        '{"primaryColor":"#06b6d4","secondaryColor":"#38bdf8","icon":"Droplets","glow":true}'::jsonb,
        false,
        98
    ),
    (
        'frame:aqua_flow',
        'frame',
        'epic',
        'Водный поток',
        'Aqua Flow',
        'Переливающаяся бирюзовая рамка инженера труб.',
        'Shimmering cyan frame for Pipes engineers.',
        '{"primaryColor":"#0891b2","secondaryColor":"#22d3ee","shape":"circle","animation":"pulse","glow":true}'::jsonb,
        false,
        98
    ),

    -- Mahjong
    (
        'badge:jade_tile',
        'badge',
        'rare',
        'Нефритовая кость',
        'Jade Tile',
        'За разобранный расклад Маджонга.',
        'Earned for clearing a Mahjong Solitaire layout.',
        '{"primaryColor":"#d97706","secondaryColor":"#10b981","icon":"Gem","glow":true}'::jsonb,
        false,
        100
    ),
    (
        'background:bamboo_garden',
        'background',
        'legendary',
        'Бамбуковый сад',
        'Bamboo Garden',
        'Тёплый янтарно-нефритовый фон для мастеров Маджонга.',
        'Warm amber-and-jade profile backdrop for Mahjong masters.',
        '{"primaryColor":"#064e3b","secondaryColor":"#b45309","pattern":"waves","glow":true}'::jsonb,
        false,
        100
    ),

    -- Dungeon 3x3
    (
        'badge:dungeon_torch',
        'badge',
        'rare',
        'Факел подземелья',
        'Dungeon Torch',
        'За покорение глубоких этажей Подземелья 3×3.',
        'Earned for surviving deep floors in Dungeon 3×3.',
        '{"primaryColor":"#f97316","secondaryColor":"#facc15","icon":"Flame","glow":true}'::jsonb,
        false,
        102
    ),
    (
        'frame:obsidian_blade',
        'frame',
        'legendary',
        'Обсидиановый клинок',
        'Obsidian Blade',
        'Огненно-обсидиановая рамка победителя боссов.',
        'Fiery obsidian frame for Dungeon boss slayers.',
        '{"primaryColor":"#ea580c","secondaryColor":"#dc2626","shape":"diamond","animation":"pulse","glow":true}'::jsonb,
        false,
        102
    ),

    -- Suika Merge
    (
        'badge:watermelon_crown',
        'badge',
        'epic',
        'Корона арбуза',
        'Watermelon Crown',
        'За слияние гигантского арбуза в Слиянии фруктов.',
        'Earned for merging a giant Watermelon in Fruit Merge.',
        '{"primaryColor":"#22c55e","secondaryColor":"#f43f5e","icon":"Crown","glow":true}'::jsonb,
        false,
        104
    ),
    (
        'background:orchard_sunset',
        'background',
        'epic',
        'Закат в саду',
        'Orchard Sunset',
        'Сочный тёплый градиент фруктового сада.',
        'Vibrant warm orchard sunset profile backdrop.',
        '{"primaryColor":"#9a3412","secondaryColor":"#be123c","pattern":"dots","glow":true}'::jsonb,
        false,
        104
    ),

    -- Solitaire
    (
        'badge:royal_klondike',
        'badge',
        'rare',
        'Королевская косынка',
        'Royal Klondike',
        'За собранный пасьянс Косынка.',
        'Earned for completing a game of Klondike Solitaire.',
        '{"primaryColor":"#059669","secondaryColor":"#fbbf24","icon":"Spade","glow":true}'::jsonb,
        false,
        106
    ),
    (
        'frame:velvet_ace',
        'frame',
        'epic',
        'Бархатный туз',
        'Velvet Ace',
        'Изумрудная карточная рамка с золотым переливом.',
        'Emerald card-table frame with golden shimmer.',
        '{"primaryColor":"#047857","secondaryColor":"#f59e0b","shape":"rounded","animation":"shimmer","glow":true}'::jsonb,
        false,
        106
    )
ON CONFLICT (id) DO NOTHING;
