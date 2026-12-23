-- Migration 0010: Cosmetic rewards for the 7 new PvP & Party games
-- (Battleship, Snake Duel, Spy, Bunker, Mafia, Crocodile, Durak).

INSERT INTO cosmetic_items
    (id, kind, rarity, name_ru, name_en, description_ru, description_en, style_json, is_default, sort_order)
VALUES
    -- Battleship
    (
        'badge:admiral_anchor',
        'badge',
        'rare',
        'Якорь адмирала',
        'Admiral Anchor',
        'За победу в Морском бое.',
        'Earned for winning a Battleship match.',
        '{"primaryColor":"#0ea5e9","secondaryColor":"#38bdf8","icon":"Shield","glow":true}'::jsonb,
        false,
        55
    ),
    (
        'frame:naval_radar',
        'frame',
        'epic',
        'Морской радар',
        'Naval Radar',
        'Сонарная рамка за серию точных попаданий в Морском бое.',
        'Sonar frame earned for precision Battleship streaks.',
        '{"primaryColor":"#0284c7","secondaryColor":"#22d3ee","shape":"circle","animation":"spin","glow":true}'::jsonb,
        false,
        55
    ),
    (
        'title:sea_wolf',
        'title',
        'legendary',
        'Морской волк',
        'Sea Wolf',
        'За безупречную победу в Морском бое.',
        'Awarded for a dominant victory in Battleship.',
        '{"primaryColor":"#0284c7","secondaryColor":"#38bdf8","icon":"Crown","glow":true}'::jsonb,
        false,
        55
    ),

    -- Snake Duel
    (
        'badge:twin_fangs',
        'badge',
        'rare',
        'Парные клыки',
        'Twin Fangs',
        'За победу в дуэли двух змеек.',
        'Earned for winning a Snake Duel match.',
        '{"primaryColor":"#10b981","secondaryColor":"#f43f5e","icon":"Swords","glow":true}'::jsonb,
        false,
        60
    ),
    (
        'frame:viper_duel',
        'frame',
        'epic',
        'Кольцо гадюки',
        'Viper Ring',
        'Изумрудно-рубиновая рамка чемпиона Snake Duel.',
        'Emerald-crimson frame for Snake Duel champions.',
        '{"primaryColor":"#10b981","secondaryColor":"#f43f5e","shape":"hex","animation":"shimmer","glow":true}'::jsonb,
        false,
        60
    ),

    -- Spy
    (
        'badge:master_spy',
        'badge',
        'rare',
        'Мастер маскировки',
        'Master of Disguise',
        'За успешную партию в Шпионе.',
        'Earned in the Spy party game.',
        '{"primaryColor":"#8b5cf6","secondaryColor":"#a855f7","icon":"Sparkles","glow":true}'::jsonb,
        false,
        65
    ),
    (
        'title:double_agent',
        'title',
        'epic',
        'Двойной агент',
        'Double Agent',
        'За победу в роли шпиона или разоблачение.',
        'Awarded for winning as the Spy or catching one.',
        '{"primaryColor":"#7c3aed","secondaryColor":"#ec4899","icon":"Moon","glow":true}'::jsonb,
        false,
        65
    ),

    -- Bunker
    (
        'badge:bunker_survivor',
        'badge',
        'rare',
        'Выживший',
        'Bunker Survivor',
        'За успешное прохождение катастрофы в Бункере.',
        'Earned for surviving a catastrophe in Bunker.',
        '{"primaryColor":"#f59e0b","secondaryColor":"#eab308","icon":"Shield","glow":true}'::jsonb,
        false,
        70
    ),
    (
        'bg:bunker_vault',
        'background',
        'epic',
        'Гермозатвор',
        'Blast Vault',
        'Индустриальный фон убежища для выживших в Бункере.',
        'Industrial shelter banner for Bunker survivors.',
        '{"primaryColor":"#78350f","secondaryColor":"#f59e0b","pattern":"blocks","animation":"pulse","glow":true}'::jsonb,
        false,
        70
    ),

    -- Mafia
    (
        'badge:mafia_don',
        'badge',
        'epic',
        'Перстень Дона',
        'Don Signet',
        'За победу в Мафии.',
        'Earned for winning a Mafia game.',
        '{"primaryColor":"#e11d48","secondaryColor":"#9f1239","icon":"Crown","glow":true}'::jsonb,
        false,
        75
    ),
    (
        'title:sheriff_star',
        'title',
        'epic',
        'Комиссар города',
        'City Sheriff',
        'За раскрытие мафии в игре Мафия.',
        'Awarded for exposing the Mafia.',
        '{"primaryColor":"#f43f5e","secondaryColor":"#f59e0b","icon":"Star","glow":true}'::jsonb,
        false,
        75
    ),

    -- Crocodile
    (
        'badge:artist_brush',
        'badge',
        'rare',
        'Мастер кисти',
        'Brush Master',
        'За успешные рисунки в Крокодиле.',
        'Earned for great drawings in Crocodile.',
        '{"primaryColor":"#f97316","secondaryColor":"#facc15","icon":"Sparkles","glow":true}'::jsonb,
        false,
        80
    ),
    (
        'title:mind_reader',
        'title',
        'epic',
        'Телепат',
        'Mind Reader',
        'За молниеносное отгадывание слов в Крокодиле.',
        'Awarded for lightning-fast word guesses in Crocodile.',
        '{"primaryColor":"#fb923c","secondaryColor":"#ec4899","icon":"Zap","glow":true}'::jsonb,
        false,
        80
    ),

    -- Durak
    (
        'badge:trump_ace',
        'badge',
        'rare',
        'Козырной туз',
        'Trump Ace',
        'За победу в Дураке.',
        'Earned for winning a game of Durak.',
        '{"primaryColor":"#dc2626","secondaryColor":"#f59e0b","icon":"Award","glow":true}'::jsonb,
        false,
        85
    ),
    (
        'frame:velvet_table',
        'frame',
        'epic',
        'Бархатный стол',
        'Velvet Table',
        'Карточная рамка с золотой каймой для мастеров Дурака.',
        'Gold-trimmed emerald frame for Durak masters.',
        '{"primaryColor":"#059669","secondaryColor":"#f59e0b","shape":"rounded","animation":"shimmer","glow":true}'::jsonb,
        false,
        85
    )
ON CONFLICT (id) DO NOTHING;
