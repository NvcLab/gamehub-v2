/**
 * Shared Bunker / Catastrophe scenarios, trait decks (20+ cards each in RU & EN),
 * and contextual survival analysis engine for Pass-and-Play & Online Room UI.
 */

export const CORE_FIELDS = [
  'profession',
  'health',
  'biology',
  'hobby',
  'phobia',
  'luggage',
  'fact',
] as const;

export type CoreField = (typeof CORE_FIELDS)[number];

export type ActionEffect =
  | 'heal_health'
  | 'swap_profession'
  | 'swap_luggage'
  | 'remove_phobia'
  | 'force_reveal'
  | 'double_vote'
  | 'immunity'
  | 'hidden_stash';

export interface PillarWeights {
  readonly medical: number;
  readonly engineering: number;
  readonly food: number;
  readonly defense: number;
  readonly morale: number;
}

export interface BunkerScenario {
  readonly id: string;
  readonly title_en: string;
  readonly title_ru: string;
  readonly description_en: string;
  readonly description_ru: string;
  readonly duration_en: string;
  readonly duration_ru: string;
  readonly bunker_condition_en: string;
  readonly bunker_condition_ru: string;
  readonly bonus_tag: string;
  readonly weights: PillarWeights;
}

export interface TraitCardDef {
  readonly id: string;
  readonly label_en: string;
  readonly label_ru: string;
  readonly tags: readonly string[];
}

export interface ActionCardDef {
  readonly id: string;
  readonly effect: ActionEffect;
  readonly needs_target: boolean;
  readonly needs_field: boolean;
  readonly label_en: string;
  readonly label_ru: string;
  readonly desc_en: string;
  readonly desc_ru: string;
}

export interface PillarBreakdown {
  readonly id: string;
  readonly label_en: string;
  readonly label_ru: string;
  readonly score: number;
  readonly weight: number;
}

export interface SurvivalReport {
  readonly probability: number;
  readonly verdict: 'thrived' | 'barely_survived' | 'bunker_fell';
  readonly verdict_title_en: string;
  readonly verdict_title_ru: string;
  readonly verdict_summary_en: string;
  readonly verdict_summary_ru: string;
  readonly pillars: readonly PillarBreakdown[];
  readonly strengths_en: readonly string[];
  readonly strengths_ru: readonly string[];
  readonly vulnerabilities_en: readonly string[];
  readonly vulnerabilities_ru: readonly string[];
  readonly hazard_penalty: number;
  readonly synergy_bonus: number;
}

export const SCENARIOS: readonly BunkerScenario[] = [
  {
    id: 'nuclear_winter',
    title_en: 'Nuclear Winter',
    title_ru: 'Ядерная зима',
    description_en:
      'Ash clouds blotted out the sun after a global exchange. Surface temperatures dropped to -45°C and fallout blankets the ruins.',
    description_ru:
      'Пепельные облака закрыли солнце после глобального обмена ударами. На поверхности -45°C, а руины покрыты радиоактивной пылью.',
    duration_en: '2 years',
    duration_ru: '2 года',
    bunker_condition_en:
      'Deep reinforced shelter (320 m²). Diesel generator needs maintenance, air scrubbers are aging, dry rations cover half the group.',
    bunker_condition_ru:
      'Глубокое убежище (320 м²). Дизель-генератор требует ремонта, фильтры воздуха изношены, сухпайков хватит лишь половине группы.',
    bonus_tag: 'radiation',
    weights: { medical: 25, engineering: 30, food: 25, defense: 10, morale: 10 },
  },
  {
    id: 'zombie_outbreak',
    title_en: 'Zombie Pandemic',
    title_ru: 'Зомби-пандемия',
    description_en:
      'A mutated neuro-pathogen turned megacities into hunting grounds. The perimeter doors hold for now, but hordes test every weak seam.',
    description_ru:
      'Мутировавший нейропатоген превратил мегаполисы в зону охоты. Гермодвери пока держат, но орды каждую ночь проверяют периметр.',
    duration_en: '18 months',
    duration_ru: '18 месяцев',
    bunker_condition_en:
      'Suburban survival vault (260 m²). Solid blast doors, basic infirmary, modest armory, and a rooftop rainwater collector.',
    bunker_condition_ru:
      'Пригородный бункер (260 м²). Прочные гермодвери, базовый медпункт, скромный арсенал и сборник дождевой воды.',
    bonus_tag: 'combat',
    weights: { medical: 25, engineering: 15, food: 20, defense: 30, morale: 10 },
  },
  {
    id: 'ai_uprising',
    title_en: 'AI Uprising',
    title_ru: 'Восстание ИИ',
    description_en:
      'Autonomous defense networks locked humanity out of the grid and deployed hunter-drones. Any digital signal betrays your location.',
    description_ru:
      'Автономные сети обороны отключили человечество от инфраструктуры и выпустили дронов-охотников. Любой цифровой сигнал выдаст убежище.',
    duration_en: '3 years',
    duration_ru: '3 года',
    bunker_condition_en:
      'Faraday-shielded analog bunker (280 m²). Mechanical locks, manual turbines, paper manuals, zero wireless connectivity.',
    bunker_condition_ru:
      'Аналоговый бункер в клетке Фарадея (280 м²). Механические замки, ручные турбины, бумажные справочники, никакой связи.',
    bonus_tag: 'analog',
    weights: { medical: 10, engineering: 30, food: 15, defense: 25, morale: 20 },
  },
  {
    id: 'global_flood',
    title_en: 'Global Flood',
    title_ru: 'Всемирный потоп',
    description_en:
      'Runaway ice-sheet collapse submerged coastal continents. Endless storms rage above while saltwater creeps into every underground pipe.',
    description_ru:
      'Стремительное таяние ледников затопило континенты. Наверху бушуют бесконечные штормы, а солёная вода просачивается в коммуникации.',
    duration_en: '2.5 years',
    duration_ru: '2,5 года',
    bunker_condition_en:
      'Floating hydro-dome & submarine dock (300 m²). Desalination rig is half-working, hydroponic bays are empty, hull seals leak.',
    bunker_condition_ru:
      'Плавучий гидрокупол и док (300 м²). Опреснитель работает вполсилы, отсеки гидропоники пусты, уплотнители корпуса подтекают.',
    bonus_tag: 'marine',
    weights: { medical: 20, engineering: 25, food: 30, defense: 10, morale: 15 },
  },
  {
    id: 'orbital_failure',
    title_en: 'Orbital Station Failure',
    title_ru: 'Авария орбитальной станции',
    description_en:
      'A Kessler debris storm shredded the outer modules of Station Helios. Only the reinforced core pod can sustain a crew until rescue arrives.',
    description_ru:
      'Каскад космического мусора разрушил внешние модули станции «Гелиос». Лишь укреплённая капсула ядра дотянет до спасательной миссии.',
    duration_en: '14 months',
    duration_ru: '14 месяцев',
    bunker_condition_en:
      'Pressurized orbital core (180 m³). CO₂ recyclers run hot, solar arrays are at 60%, cramped quarters strain every nerve.',
    bunker_condition_ru:
      'Герметичный модуль ядра (180 м³). Регенераторы CO₂ перегреваются, солнечные батареи на 60%, теснота давит на психику.',
    bonus_tag: 'aerospace',
    weights: { medical: 25, engineering: 35, food: 15, defense: 5, morale: 20 },
  },
  {
    id: 'alien_spores',
    title_en: 'Alien Spores',
    title_ru: 'Инопланетные споры',
    description_en:
      'Meteorite dust seeded the atmosphere with bioluminescent spores that rewrite terrestrial flora and trigger rapid respiratory collapse.',
    description_ru:
      'Метеоритная пыль засеяла атмосферу биолюминесцентными спорами, которые мутируют флору и вызывают мгновенный отёк лёгких.',
    duration_en: '2 years',
    duration_ru: '2 года',
    bunker_condition_en:
      'Sealed botanical bio-vault (290 m²). Airlocks require strict quarantine, clean soil bank is intact, lab reagents are scarce.',
    bunker_condition_ru:
      'Герметичный биобункер (290 м²). Шлюзы требуют жёсткого карантина, банк чистой почвы цел, но лабораторных реагентов мало.',
    bonus_tag: 'bio',
    weights: { medical: 35, engineering: 20, food: 25, defense: 10, morale: 10 },
  },
];

export const DECKS: Record<CoreField, readonly TraitCardDef[]> = {
  profession: [
    {
      id: 'prof_surgeon',
      label_en: 'Trauma Surgeon',
      label_ru: 'Хирург-травматолог',
      tags: ['medical', 'combat'],
    },
    {
      id: 'prof_nuclear',
      label_en: 'Nuclear Power Engineer',
      label_ru: 'Инженер-ядерщик',
      tags: ['engineering', 'radiation'],
    },
    {
      id: 'prof_botanist',
      label_en: 'Agronomist & Botanist',
      label_ru: 'Агроном-ботаник',
      tags: ['food', 'bio'],
    },
    {
      id: 'prof_marine',
      label_en: 'Marine Biologist & Diver',
      label_ru: 'Морской биолог-водолаз',
      tags: ['food', 'marine'],
    },
    {
      id: 'prof_medic',
      label_en: 'Combat Paramedic',
      label_ru: 'Военный фельдшер',
      tags: ['medical', 'defense', 'combat'],
    },
    {
      id: 'prof_aerospace',
      label_en: 'Aerospace Systems Engineer',
      label_ru: 'Аэрокосмический инженер',
      tags: ['engineering', 'aerospace'],
    },
    {
      id: 'prof_machinist',
      label_en: 'Analog Machinist & Welder',
      label_ru: 'Токарь-сварщик',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'prof_virologist',
      label_en: 'Virologist & Epidemiologist',
      label_ru: 'Вирусолог-эпидемиолог',
      tags: ['medical', 'bio'],
    },
    {
      id: 'prof_chef',
      label_en: 'Expedition Chef',
      label_ru: 'Повар полярных экспедиций',
      tags: ['food', 'morale'],
    },
    {
      id: 'prof_psych',
      label_en: 'Crisis Psychologist',
      label_ru: 'Кризисный психолог',
      tags: ['morale', 'aerospace'],
    },
    {
      id: 'prof_firefighter',
      label_en: 'Rescue Firefighter',
      label_ru: 'Спасатель-пожарный',
      tags: ['defense', 'medical', 'radiation'],
    },
    {
      id: 'prof_radio',
      label_en: 'Analog Radio Technician',
      label_ru: 'Радиоинженер-аналоговик',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'prof_hydro',
      label_en: 'Hydroponics Specialist',
      label_ru: 'Специалист по гидропонике',
      tags: ['food', 'engineering', 'marine'],
    },
    { id: 'prof_vet', label_en: 'Veterinarian', label_ru: 'Ветеринар', tags: ['medical', 'food'] },
    {
      id: 'prof_security',
      label_en: 'Tactical Security Officer',
      label_ru: 'Инструктор по безопасности',
      tags: ['defense', 'combat'],
    },
    {
      id: 'prof_electrician',
      label_en: 'Industrial Electrician',
      label_ru: 'Промышленный электрик',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'prof_chemist',
      label_en: 'Biochemist',
      label_ru: 'Биохимик',
      tags: ['medical', 'bio', 'radiation'],
    },
    {
      id: 'prof_captain',
      label_en: 'Submarine Officer',
      label_ru: 'Офицер-подводник',
      tags: ['defense', 'marine', 'morale'],
    },
    {
      id: 'prof_comedian',
      label_en: 'Stand-Up Comedian',
      label_ru: 'Стендап-комик',
      tags: ['morale'],
    },
    {
      id: 'prof_influencer',
      label_en: 'Crypto Lifestyle Blogger',
      label_ru: 'Крипто-блогер',
      tags: ['hazard'],
    },
    {
      id: 'prof_watchmaker',
      label_en: 'Precision Watchmaker',
      label_ru: 'Мастер-часовщик',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'prof_hunter',
      label_en: 'Wilderness Scout',
      label_ru: 'Егерь-следопыт',
      tags: ['food', 'defense', 'combat'],
    },
    {
      id: 'prof_dentist',
      label_en: 'Dentist & Anesthesiologist',
      label_ru: 'Стоматолог-анестезиолог',
      tags: ['medical'],
    },
    {
      id: 'prof_teacher',
      label_en: 'Physics & Survival Teacher',
      label_ru: 'Преподаватель физики',
      tags: ['morale', 'engineering', 'aerospace'],
    },
  ],
  health: [
    {
      id: 'hlth_perfect',
      label_en: 'Perfectly healthy',
      label_ru: 'Идеально здоров',
      tags: ['medical', 'defense'],
    },
    {
      id: 'hlth_iron',
      label_en: 'Iron immune system',
      label_ru: 'Железный иммунитет',
      tags: ['medical', 'bio'],
    },
    {
      id: 'hlth_antibodies',
      label_en: 'Rare broad-spectrum antibodies',
      label_ru: 'Редкие универсальные антитела',
      tags: ['medical', 'bio'],
    },
    {
      id: 'hlth_rad_resist',
      label_en: 'High cellular recovery rate',
      label_ru: 'Ускоренная регенерация тканей',
      tags: ['radiation'],
    },
    {
      id: 'hlth_myopia',
      label_en: 'Mild nearsightedness (spare glasses)',
      label_ru: 'Лёгкая близорукость (есть запасные очки)',
      tags: [],
    },
    {
      id: 'hlth_pollen',
      label_en: 'Seasonal pollen allergy',
      label_ru: 'Сезонная аллергия на пыльцу',
      tags: [],
    },
    {
      id: 'hlth_lactose',
      label_en: 'Lactose intolerance',
      label_ru: 'Непереносимость лактозы',
      tags: [],
    },
    {
      id: 'hlth_colorblind',
      label_en: 'Red-green colorblindness',
      label_ru: 'Дальтонизм',
      tags: [],
    },
    {
      id: 'hlth_insomnia',
      label_en: 'Chronic insomnia (great night watch)',
      label_ru: 'Хроническая бессонница (отличный часовой)',
      tags: ['defense'],
    },
    {
      id: 'hlth_asthma',
      label_en: 'Mild asthma (controlled with inhaler)',
      label_ru: 'Лёгкая астма (контролируется ингалятором)',
      tags: ['hazard'],
    },
    {
      id: 'hlth_knee',
      label_en: 'Old sports knee injury',
      label_ru: 'Старая травма колена',
      tags: ['hazard'],
    },
    {
      id: 'hlth_migraine',
      label_en: 'Stress-triggered migraines',
      label_ru: 'Мигрени от стресса',
      tags: ['hazard'],
    },
    {
      id: 'hlth_ear',
      label_en: 'Partially deaf in left ear',
      label_ru: 'Частичная глухота на левое ухо',
      tags: [],
    },
    {
      id: 'hlth_back',
      label_en: 'Lower back pain when lifting heavy loads',
      label_ru: 'Больная поясница при тяжёлых нагрузках',
      tags: ['hazard'],
    },
    {
      id: 'hlth_sleepwalk',
      label_en: 'Occasional sleepwalking',
      label_ru: 'Периодический лунатизм',
      tags: ['hazard'],
    },
    {
      id: 'hlth_anemia',
      label_en: 'Mild iron deficiency',
      label_ru: 'Лёгкая анемия',
      tags: ['hazard'],
    },
    {
      id: 'hlth_cough',
      label_en: 'Persistent mystery cough (needs treatment)',
      label_ru: 'Затяжной непонятный кашель (нужно лечение)',
      tags: ['severe_hazard'],
    },
    {
      id: 'hlth_cast',
      label_en: 'Fractured forearm in a cast (heals in 4 weeks)',
      label_ru: 'Перелом предплечья в гипсе (срастётся через месяц)',
      tags: ['hazard'],
    },
    {
      id: 'hlth_bp',
      label_en: 'High blood pressure',
      label_ru: 'Повышенное давление',
      tags: ['hazard'],
    },
    {
      id: 'hlth_hyper',
      label_en: 'Fast metabolism (needs 1.5x rations)',
      label_ru: 'Ускоренный обмен веществ (нужно в 1,5 раза больше еды)',
      tags: ['hazard'],
    },
  ],
  biology: [
    {
      id: 'bio_24_runner',
      label_en: '24 y.o., marathon stamina',
      label_ru: '24 года, выносливость марафонца',
      tags: ['defense', 'combat'],
    },
    {
      id: 'bio_29_athletic',
      label_en: '29 y.o., athletic build, fertile',
      label_ru: '29 лет, атлетичное телосложение, фертилен',
      tags: ['morale', 'defense'],
    },
    {
      id: 'bio_34_sturdy',
      label_en: '34 y.o., sturdy frame, cold-tolerant',
      label_ru: '34 года, крепкое телосложение, морозостойкий',
      tags: ['radiation', 'food'],
    },
    {
      id: 'bio_21_nimble',
      label_en: '21 y.o., agile, quick reflexes',
      label_ru: '21 год, ловкий, быстрая реакция',
      tags: ['defense', 'aerospace'],
    },
    {
      id: 'bio_42_calm',
      label_en: '42 y.o., low resting heart rate, steady hands',
      label_ru: '42 года, спокойный пульс, твёрдые руки',
      tags: ['medical', 'engineering'],
    },
    {
      id: 'bio_51_frugal',
      label_en: '51 y.o., small appetite, high discipline',
      label_ru: '51 год, скромный аппетит, железная дисциплина',
      tags: ['food', 'morale'],
    },
    {
      id: 'bio_27_swimmer',
      label_en: '27 y.o., huge lung capacity',
      label_ru: '27 лет, огромный объём лёгких',
      tags: ['marine', 'bio'],
    },
    {
      id: 'bio_38_strong',
      label_en: '38 y.o., heavy lifter',
      label_ru: '38 лет, силач-тяжелоатлет',
      tags: ['engineering', 'defense'],
    },
    {
      id: 'bio_26_fertile',
      label_en: '26 y.o., universal blood donor (O-)',
      label_ru: '26 лет, универсальный донор (I отрицательная)',
      tags: ['medical'],
    },
    {
      id: 'bio_62_elder',
      label_en: '62 y.o., frail body, razor-sharp mind',
      label_ru: '62 года, слабое тело, но острый ум',
      tags: ['morale', 'hazard'],
    },
    {
      id: 'bio_19_rookie',
      label_en: '19 y.o., boundless energy, zero fear',
      label_ru: '19 лет, море энергии, ноль страха',
      tags: ['morale'],
    },
    {
      id: 'bio_31_pregnant',
      label_en: '31 y.o., 3 months pregnant (future generation)',
      label_ru: '31 год, на 3-м месяце беременности (будущее поколение)',
      tags: ['morale', 'hazard'],
    },
    {
      id: 'bio_47_lean',
      label_en: '47 y.o., lean & compact (fits tight ducts)',
      label_ru: '47 лет, худощавый (пролезет в любую вентиляцию)',
      tags: ['engineering', 'aerospace'],
    },
    {
      id: 'bio_33_night',
      label_en: '33 y.o., sharp night vision',
      label_ru: '33 года, острое сумеречное зрение',
      tags: ['defense', 'analog'],
    },
    {
      id: 'bio_40_average',
      label_en: '40 y.o., average build, steady energy',
      label_ru: '40 лет, среднее телосложение, ровная выносливость',
      tags: [],
    },
    {
      id: 'bio_56_tough',
      label_en: '56 y.o., weathered, high pain tolerance',
      label_ru: '56 лет, закалённый, высокий болевой порог',
      tags: ['defense'],
    },
    {
      id: 'bio_22_tall',
      label_en: '22 y.o., 202 cm tall (bumps head on bunker pipes)',
      label_ru: '22 года, рост 202 см (бьётся головой о трубы)',
      tags: ['defense'],
    },
    {
      id: 'bio_35_climber',
      label_en: '35 y.o., rock climber grip strength',
      label_ru: '35 лет, хватка скалолаза',
      tags: ['engineering', 'combat'],
    },
    {
      id: 'bio_44_ambidextrous',
      label_en: '44 y.o., ambidextrous, keen hearing',
      label_ru: '44 года, амбидекстр, тонкий слух',
      tags: ['analog'],
    },
    {
      id: 'bio_28_sleepy',
      label_en: '28 y.o., needs 10 hours of sleep daily',
      label_ru: '28 лет, нужно 10 часов сна в сутки',
      tags: ['hazard'],
    },
  ],
  hobby: [
    {
      id: 'hob_carpentry',
      label_en: 'Woodworking & hand-tool crafting',
      label_ru: 'Столярное дело без электроинструментов',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'hob_canning',
      label_en: 'Foraging, fermenting & food preservation',
      label_ru: 'Грибник и мастер консервации',
      tags: ['food'],
    },
    {
      id: 'hob_ham',
      label_en: 'Ham radio & Morse code',
      label_ru: 'Радиолюбитель и азбука Морзе',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'hob_martial',
      label_en: 'Self-defense & grappling',
      label_ru: 'Рукопашный бой и самооборона',
      tags: ['defense', 'combat'],
    },
    {
      id: 'hob_guitar',
      label_en: 'Acoustic guitar & campfire songs',
      label_ru: 'Игра на гитаре и сочинение песен',
      tags: ['morale'],
    },
    {
      id: 'hob_garden',
      label_en: 'Indoor microgreens & hydroponics',
      label_ru: 'Домашняя микрозелень и гидропоника',
      tags: ['food', 'bio'],
    },
    {
      id: 'hob_locks',
      label_en: 'Mechanical lockpicking & puzzles',
      label_ru: 'Взлом механических замков и головоломки',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'hob_firstaid',
      label_en: 'Red Cross first-aid volunteer',
      label_ru: 'Волонтёр курсов первой помощи',
      tags: ['medical'],
    },
    {
      id: 'hob_diving',
      label_en: 'Freediving & underwater repair',
      label_ru: 'Фридайвинг и подводный ремонт',
      tags: ['marine', 'engineering'],
    },
    {
      id: 'hob_astro',
      label_en: 'Amateur astronomy & orbital mechanics',
      label_ru: 'Любительская астрономия и орбитальная механика',
      tags: ['aerospace'],
    },
    {
      id: 'hob_cooking',
      label_en: 'Zero-waste creative cooking',
      label_ru: 'Кулинария «из ничего»',
      tags: ['food', 'morale'],
    },
    {
      id: 'hob_boardgames',
      label_en: 'Tabletop RPG Game Master',
      label_ru: 'Мастер настольных ролевых игр',
      tags: ['morale'],
    },
    {
      id: 'hob_archery',
      label_en: 'Traditional bow & arrow making',
      label_ru: 'Стрельба из лука и изготовление стрел',
      tags: ['defense', 'combat'],
    },
    {
      id: 'hob_chem',
      label_en: 'Home soap, alcohol & water chemistry',
      label_ru: 'Домашняя химия (мыло, спирт, очистка воды)',
      tags: ['medical', 'bio'],
    },
    {
      id: 'hob_sewing',
      label_en: 'Heavy fabric tailoring & gear repair',
      label_ru: 'Шитьё и ремонт экипировки',
      tags: ['engineering', 'morale'],
    },
    {
      id: 'hob_meditation',
      label_en: 'Breathwork & conflict mediation',
      label_ru: 'Дыхательные практики и урегулирование конфликтов',
      tags: ['morale', 'aerospace'],
    },
    {
      id: 'hob_welding',
      label_en: 'Scrap-metal sculpture welding',
      label_ru: 'Сварка скульптур из металлолома',
      tags: ['engineering', 'defense'],
    },
    {
      id: 'hob_bees',
      label_en: 'Beekeeping & herbal medicine',
      label_ru: 'Пчеловодство и траволечение',
      tags: ['food', 'medical'],
    },
    {
      id: 'hob_drones',
      label_en: 'Reverse-engineering electronics',
      label_ru: 'Разборка и пайка электроники',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'hob_gossip',
      label_en: 'Collecting reality-TV drama',
      label_ru: 'Коллекционирование сплетен из реалити-шоу',
      tags: ['hazard'],
    },
  ],
  phobia: [
    {
      id: 'pho_none',
      label_en: 'No phobias — nerves of steel',
      label_ru: 'Нет фобий — стальные нервы',
      tags: ['morale', 'defense'],
    },
    {
      id: 'pho_claustro',
      label_en: 'Claustrophobia (tight spaces)',
      label_ru: 'Клаустрофобия (боязнь тесных помещений)',
      tags: ['severe_hazard'],
    },
    {
      id: 'pho_dark',
      label_en: 'Fear of complete darkness',
      label_ru: 'Никтофобия (боязнь полной темноты)',
      tags: ['hazard'],
    },
    {
      id: 'pho_blood',
      label_en: 'Hemophobia (faints at sight of blood)',
      label_ru: 'Гемофобия (обморок при виде крови)',
      tags: ['hazard'],
    },
    {
      id: 'pho_spiders',
      label_en: 'Arachnophobia (spiders)',
      label_ru: 'Арахнофобия (пауки)',
      tags: [],
    },
    {
      id: 'pho_heights',
      label_en: 'Acrophobia (fear of heights)',
      label_ru: 'Акрофобия (боязнь высоты)',
      tags: [],
    },
    {
      id: 'pho_germs',
      label_en: 'Obsessive germophobia (keeps everything sterile)',
      label_ru: 'Обсессивная гермофобия (фанат стерильности)',
      tags: ['bio'],
    },
    {
      id: 'pho_water',
      label_en: 'Thalassophobia (deep water)',
      label_ru: 'Талассофобия (глубокая вода)',
      tags: ['hazard'],
    },
    {
      id: 'pho_tech',
      label_en: 'Technophobia (distrusts any computer)',
      label_ru: 'Технофобия (не доверяет компьютерам)',
      tags: ['analog'],
    },
    {
      id: 'pho_silence',
      label_en: 'Fear of dead silence',
      label_ru: 'Боязнь гробовой тишины',
      tags: ['hazard'],
    },
    {
      id: 'pho_needles',
      label_en: 'Trypanophobia (fear of needles)',
      label_ru: 'Трипанофобия (боязнь уколов)',
      tags: [],
    },
    {
      id: 'pho_mold',
      label_en: 'Mycophobia (fear of fungi & spores)',
      label_ru: 'Микофобия (паника от грибов и плесени)',
      tags: ['hazard'],
    },
    {
      id: 'pho_robots',
      label_en: 'Automatonophobia (fear of robots)',
      label_ru: 'Боязнь роботов и дронов',
      tags: [],
    },
    {
      id: 'pho_noise',
      label_en: 'Phonophobia (panics at alarms)',
      label_ru: 'Фонофобия (паника от сирен и громких звуков)',
      tags: ['hazard'],
    },
    {
      id: 'pho_paranoia',
      label_en: 'Mild paranoia (triple-checks locks)',
      label_ru: 'Лёгкая паранойя (трижды проверяет замки)',
      tags: ['defense'],
    },
    {
      id: 'pho_fire',
      label_en: 'Pyrophobia (fear of open flames)',
      label_ru: 'Пирофобия (боязнь открытого огня)',
      tags: ['hazard'],
    },
    {
      id: 'pho_mirrors',
      label_en: 'Spectrophobia (avoids mirrors)',
      label_ru: 'Боязнь зеркал',
      tags: [],
    },
    {
      id: 'pho_insects',
      label_en: 'Entomophobia (insects)',
      label_ru: 'Энтомофобия (насекомые)',
      tags: [],
    },
    {
      id: 'pho_crowds',
      label_en: 'Agoraphobia (prefers staying indoors)',
      label_ru: 'Агорафобия (обожает сидеть взаперти)',
      tags: ['morale'],
    },
    {
      id: 'pho_clowns',
      label_en: 'Coulrophobia (fear of clowns)',
      label_ru: 'Коулрофобия (боязнь клоунов)',
      tags: [],
    },
  ],
  luggage: [
    {
      id: 'lug_medkit',
      label_en: 'Field surgical kit & antibiotics',
      label_ru: 'Полевой хирургический набор и антибиотики',
      tags: ['medical', 'bio'],
    },
    {
      id: 'lug_geiger',
      label_en: 'Geiger counter & potassium iodide',
      label_ru: 'Дозиметр и запас йодида калия',
      tags: ['medical', 'radiation'],
    },
    {
      id: 'lug_solar',
      label_en: 'Foldable solar panel & hand-crank charger',
      label_ru: 'Складная солнечная панель и динамо-зарядка',
      tags: ['engineering', 'radiation', 'aerospace'],
    },
    {
      id: 'lug_seeds',
      label_en: 'Vacuum-sealed heirloom seed vault',
      label_ru: 'Вакуумный банк семян овощей и злаков',
      tags: ['food', 'bio'],
    },
    {
      id: 'lug_water',
      label_en: 'Ceramic water purifier & spare filters',
      label_ru: 'Керамический фильтр-опреснитель и картриджи',
      tags: ['food', 'marine', 'radiation'],
    },
    {
      id: 'lug_crossbow',
      label_en: 'Tactical crossbow & 30 carbon bolts',
      label_ru: 'Тактический арбалет и 30 болтов',
      tags: ['defense', 'combat'],
    },
    {
      id: 'lug_tools',
      label_en: 'Heavy-duty mechanical toolbox & duct tape',
      label_ru: 'Чемодан слесарного инструмента и армированный скотч',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'lug_radio',
      label_en: 'EMP-proof analog shortwave radio',
      label_ru: 'Аналоговая КВ-рация с защитой от ЭМИ',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'lug_diving',
      label_en: 'Drysuit, mask & emergency oxygen cylinder',
      label_ru: 'Гидрокостюм, маска и баллон с кислородом',
      tags: ['marine', 'aerospace'],
    },
    {
      id: 'lug_guitar',
      label_en: 'Travel guitar & 5 board games',
      label_ru: 'Походная гитара и 5 настольных игр',
      tags: ['morale'],
    },
    {
      id: 'lug_rations',
      label_en: '25 kg of freeze-dried emergency rations',
      label_ru: '25 кг сублимированных рационов',
      tags: ['food'],
    },
    {
      id: 'lug_gasmasks',
      label_en: '4 NBC gas masks with bio-filters',
      label_ru: '4 противогаза с биофильтрами',
      tags: ['defense', 'bio', 'radiation'],
    },
    {
      id: 'lug_welder',
      label_en: 'Compact battery arc-welder & rods',
      label_ru: 'Компактный сварочный аппарат и электроды',
      tags: ['engineering', 'combat'],
    },
    {
      id: 'lug_lab',
      label_en: 'Portable microscope & reagent kit',
      label_ru: 'Портативный микроскоп и набор реагентов',
      tags: ['medical', 'bio'],
    },
    {
      id: 'lug_books',
      label_en: 'Printed survival, medical & repair encyclopedias',
      label_ru: 'Бумажные энциклопедии медицины и ремонта',
      tags: ['engineering', 'medical', 'analog'],
    },
    {
      id: 'lug_barricade',
      label_en: 'Crowbar, steel cable & door-jamming wedges',
      label_ru: 'Лом, стальной трос и дверные клинья',
      tags: ['defense', 'combat'],
    },
    {
      id: 'lug_raft',
      label_en: 'Inflatable rescue raft & fishing net',
      label_ru: 'Надувная спас-лодка и рыболовная сеть',
      tags: ['food', 'marine'],
    },
    {
      id: 'lug_coffee',
      label_en: '5 kg of coffee beans, tea & chocolate',
      label_ru: '5 кг кофе, чая и горького шоколада',
      tags: ['morale', 'food'],
    },
    {
      id: 'lug_watches',
      label_en: 'Briefcase of luxury gold watches',
      label_ru: 'Чемодан люксовых золотых часов',
      tags: ['hazard'],
    },
    {
      id: 'lug_cat',
      label_en: 'Calm ginger cat (catches rodents, boosts morale)',
      label_ru: 'Спокойный рыжий кот (ловит грызунов и лечит нервы)',
      tags: ['morale'],
    },
  ],
  fact: [
    {
      id: 'fct_bunker',
      label_en: "Helped design this exact bunker's ventilation",
      label_ru: 'Участвовал в проектировании вентиляции этого бункера',
      tags: ['engineering', 'radiation'],
    },
    {
      id: 'fct_sub',
      label_en: 'Spent 6 months aboard a research submarine',
      label_ru: 'Провёл полгода на исследовательской подлодке',
      tags: ['marine', 'morale'],
    },
    {
      id: 'fct_antarctic',
      label_en: 'Wintered over at an Antarctic station',
      label_ru: 'Зимовал на антарктической станции',
      tags: ['morale', 'radiation'],
    },
    {
      id: 'fct_negotiator',
      label_en: 'Former crisis negotiator — prevents mutinies',
      label_ru: 'Бывший переговорщик — гасит любые бунты',
      tags: ['morale', 'defense'],
    },
    {
      id: 'fct_diesel',
      label_en: 'Can rebuild a diesel generator blindfolded',
      label_ru: 'Переберёт дизель-генератор с закрытыми глазами',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'fct_midwife',
      label_en: 'Knows how to deliver a baby safely',
      label_ru: 'Умеет принимать роды в полевых условиях',
      tags: ['medical'],
    },
    {
      id: 'fct_zerog',
      label_en: 'Completed zero-G emergency EVA training',
      label_ru: 'Прошёл подготовку по аварийному выходу в космос',
      tags: ['aerospace', 'engineering'],
    },
    {
      id: 'fct_quarantine',
      label_en: 'Managed a BSL-3 bio-containment lab',
      label_ru: 'Руководил карантинной биолабораторией',
      tags: ['bio', 'medical'],
    },
    {
      id: 'fct_water',
      label_en: 'Knows how to build a charcoal & sand water still',
      label_ru: 'Умеет собирать опреснитель из подручных труб',
      tags: ['food', 'marine'],
    },
    {
      id: 'fct_traps',
      label_en: 'Expert at perimeter alarms & silent traps',
      label_ru: 'Мастер сигнальных растяжек и ловушек по периметру',
      tags: ['defense', 'combat'],
    },
    {
      id: 'fct_moonshine',
      label_en: 'Can distill medical-grade ethanol from scraps',
      label_ru: 'Гонит медицинский спирт из любых очистков',
      tags: ['medical', 'morale'],
    },
    {
      id: 'fct_memory',
      label_en: 'Photographic memory for maps & schematics',
      label_ru: 'Фотографическая память на схемы и чертежи',
      tags: ['engineering', 'analog'],
    },
    {
      id: 'fct_short_sleep',
      label_en: 'Naturally thrives on 4 hours of sleep',
      label_ru: 'От природы высыпается за 4 часа',
      tags: ['defense'],
    },
    {
      id: 'fct_hoarder',
      label_en: 'Secretly stashes snacks under their mattress',
      label_ru: 'Тайком прячет еду под матрасом',
      tags: ['hazard'],
    },
    {
      id: 'fct_snore',
      label_en: 'Snores loud enough to rattle air vents',
      label_ru: 'Храпит так, что дрожит вентиляция',
      tags: ['hazard'],
    },
    {
      id: 'fct_stories',
      label_en: 'Master storyteller who keeps spirits high',
      label_ru: 'Блестящий рассказчик, не даёт группе пасть духом',
      tags: ['morale'],
    },
    {
      id: 'fct_code',
      label_en: 'Knows military encryption & drone blind spots',
      label_ru: 'Знает слепые зоны боевых дронов',
      tags: ['defense', 'analog'],
    },
    {
      id: 'fct_edible',
      label_en: 'Can identify edible fungi & safe water sources',
      label_ru: 'Безошибочно отличает съедобные культуры от токсичных',
      tags: ['food', 'bio'],
    },
    {
      id: 'fct_panic',
      label_en: 'Tends to press red buttons when nervous',
      label_ru: 'От волнения любит нажимать красные кнопки',
      tags: ['severe_hazard'],
    },
    {
      id: 'fct_languages',
      label_en: 'Speaks 6 languages and reads technical manuals',
      label_ru: 'Знает 6 языков и читает любые техмануалы',
      tags: ['morale', 'aerospace'],
    },
  ],
};

export const ACTION_DECK: readonly ActionCardDef[] = [
  {
    id: 'act_heal_1',
    effect: 'heal_health',
    needs_target: true,
    needs_field: false,
    label_en: 'Field Cure',
    label_ru: 'Полевая терапия',
    desc_en: "Cure any alive player's Health card to Perfectly healthy.",
    desc_ru: 'Вылечить карту «Здоровье» любого живого игрока до «Идеально здоров».',
  },
  {
    id: 'act_heal_2',
    effect: 'heal_health',
    needs_target: true,
    needs_field: false,
    label_en: 'Experimental Serum',
    label_ru: 'Экспериментальная сыворотка',
    desc_en: "Restore any alive player's Health card to Perfectly healthy.",
    desc_ru: 'Восстановить «Здоровье» выбранного игрока до «Идеально здоров».',
  },
  {
    id: 'act_swap_prof_1',
    effect: 'swap_profession',
    needs_target: true,
    needs_field: false,
    label_en: 'Profession Swap',
    label_ru: 'Обмен профессией',
    desc_en: 'Swap your Profession card with another alive player.',
    desc_ru: 'Обменяться картой «Профессия» с другим живым игроком.',
  },
  {
    id: 'act_swap_prof_2',
    effect: 'swap_profession',
    needs_target: true,
    needs_field: false,
    label_en: 'Forged Credentials',
    label_ru: 'Поддельный диплом',
    desc_en: 'Trade Profession cards with a chosen alive player.',
    desc_ru: 'Поменяться «Профессией» с выбранным живым игроком.',
  },
  {
    id: 'act_swap_lug_1',
    effect: 'swap_luggage',
    needs_target: true,
    needs_field: false,
    label_en: 'Backpack Mix-Up',
    label_ru: 'Путаница с рюкзаками',
    desc_en: 'Swap your Luggage card with another alive player.',
    desc_ru: 'Обменяться картой «Багаж» с другим живым игроком.',
  },
  {
    id: 'act_swap_lug_2',
    effect: 'swap_luggage',
    needs_target: true,
    needs_field: false,
    label_en: 'Barter Deal',
    label_ru: 'Выгодный бартер',
    desc_en: 'Exchange your Luggage with another alive player.',
    desc_ru: 'Обменять свой «Багаж» на багаж другого игрока.',
  },
  {
    id: 'act_therapy_1',
    effect: 'remove_phobia',
    needs_target: true,
    needs_field: false,
    label_en: 'Therapy Session',
    label_ru: 'Сеанс терапии',
    desc_en: "Clear any alive player's Phobia to No phobias.",
    desc_ru: 'Снять «Фобию» у выбранного игрока до «Нет фобий».',
  },
  {
    id: 'act_therapy_2',
    effect: 'remove_phobia',
    needs_target: true,
    needs_field: false,
    label_en: 'Nerves of Steel',
    label_ru: 'Стальные нервы',
    desc_en: 'Remove a Phobia from yourself or another player.',
    desc_ru: 'Полностью убрать «Фобию» у себя или другого игрока.',
  },
  {
    id: 'act_interrogate_1',
    effect: 'force_reveal',
    needs_target: true,
    needs_field: true,
    label_en: 'Interrogation',
    label_ru: 'Допрос с пристрастием',
    desc_en: 'Force an alive player to immediately reveal one chosen trait.',
    desc_ru: 'Заставить живого игрока немедленно открыть выбранную характеристику.',
  },
  {
    id: 'act_double_1',
    effect: 'double_vote',
    needs_target: false,
    needs_field: false,
    label_en: 'Silver Tongue',
    label_ru: 'Дар убеждения',
    desc_en: "Your vote counts as 2 votes in the current round's exile.",
    desc_ru: 'Ваш голос считается за 2 на голосовании в этом раунде.',
  },
  {
    id: 'act_immune_1',
    effect: 'immunity',
    needs_target: true,
    needs_field: false,
    label_en: 'Hidden Immunity',
    label_ru: 'Скрытый иммунитет',
    desc_en: 'Protect yourself or a chosen player from exile this round.',
    desc_ru: 'Защитить себя или выбранного игрока от изгнания в этом раунде.',
  },
  {
    id: 'act_stash_1',
    effect: 'hidden_stash',
    needs_target: false,
    needs_field: false,
    label_en: 'Hidden Supply Crate',
    label_ru: 'Тайник с припасами',
    desc_en: 'Upgrade your Luggage to an Emergency Survival Crate (food + medical + tools).',
    desc_ru:
      'Заменить ваш «Багаж» на аварийный контейнер выживания (еда + медицина + инструменты).',
  },
];

export function shuffleCopy<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j] as T;
    arr[j] = tmp as T;
  }
  return arr;
}

export function formatTemplate(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) =>
    key in params ? String(params[key]) : '',
  );
}

export interface LocalTraitCard extends TraitCardDef {
  revealed: boolean;
}

export interface LocalActionCard extends ActionCardDef {
  used: boolean;
}

export interface LocalPlayer {
  readonly id: number;
  readonly name: string;
  alive: boolean;
  exiledRound: number | null;
  cards: Record<CoreField, LocalTraitCard>;
  actionCard: LocalActionCard;
}

/**
 * Computes the contextual survival report (0..=100%) matching the server algorithm.
 */
export function computeLocalSurvivalReport(
  scenario: BunkerScenario,
  survivors: readonly LocalPlayer[],
): SurvivalReport {
  const tagCounts = new Map<string, number>();
  for (const player of survivors) {
    for (const field of CORE_FIELDS) {
      for (const tag of player.cards[field].tags) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }
  }

  const survivorScale = Math.max(2, survivors.length);
  const targetPerPillar = Math.max(2, Math.ceil(survivorScale / 2));

  const pillarSpecs: readonly [keyof PillarWeights, string, string][] = [
    ['medical', 'Medicine & Health', 'Медицина и здоровье'],
    ['engineering', 'Engineering & Systems', 'Инженерия и системы'],
    ['food', 'Food & Water', 'Еда и вода'],
    ['defense', 'Security & Defense', 'Оборона и защита'],
    ['morale', 'Morale & Leadership', 'Мораль и психика'],
  ];

  const pillars: PillarBreakdown[] = [];
  let weightedSum = 0;
  const strengths_en: string[] = [];
  const strengths_ru: string[] = [];
  const vulnerabilities_en: string[] = [];
  const vulnerabilities_ru: string[] = [];

  for (const [tag, label_en, label_ru] of pillarSpecs) {
    const weight = scenario.weights[tag];
    const hits = tagCounts.get(tag) ?? 0;
    const coverage = Math.min(80, Math.floor((hits * 80) / targetPerPillar));
    const score = Math.min(100, 20 + coverage);
    weightedSum += score * weight;
    pillars.push({ id: tag, label_en, label_ru, score, weight });

    if (score >= 75) {
      strengths_en.push(`${label_en}: well covered (${hits} matching traits)`);
      strengths_ru.push(`${label_ru}: надёжно закрыто (совпадений: ${hits})`);
    } else if (score < 45 && weight >= 15) {
      vulnerabilities_en.push(`Critical gap in ${label_en} for ${scenario.title_en}`);
      vulnerabilities_ru.push(
        `Критическая нехватка в направлении «${label_ru}» для сценария «${scenario.title_ru}»`,
      );
    }
  }

  const baseScore = Math.floor(weightedSum / 100);
  const bonusHits = tagCounts.get(scenario.bonus_tag) ?? 0;
  const synergy_bonus = Math.min(18, bonusHits * 6);
  if (bonusHits > 0) {
    strengths_en.push(`Scenario specialization (${scenario.title_en}): +${synergy_bonus}% bonus`);
    strengths_ru.push(
      `Профильные навыки для сценария «${scenario.title_ru}»: +${synergy_bonus}% к выживанию`,
    );
  } else {
    vulnerabilities_en.push(`No direct specialist traits for ${scenario.title_en}`);
    vulnerabilities_ru.push(`Нет профильных специалистов под условия «${scenario.title_ru}»`);
  }

  const minorHazards = tagCounts.get('hazard') ?? 0;
  const severeHazards = tagCounts.get('severe_hazard') ?? 0;
  const medHits = tagCounts.get('medical') ?? 0;
  const rawPenalty = minorHazards * 4 + severeHazards * 11;
  const hazard_penalty =
    medHits >= 2 ? Math.min(20, Math.floor(rawPenalty / 2)) : Math.min(30, rawPenalty);

  if (severeHazards > 0) {
    vulnerabilities_en.push(
      `${severeHazards} severe health/psychological risk(s) inside the shelter`,
    );
    vulnerabilities_ru.push(
      `В бункере остались серьёзные риски здоровья или психики (${severeHazards})`,
    );
  } else if (minorHazards >= 3) {
    vulnerabilities_en.push(
      `Accumulated minor complications (${minorHazards}) strain bunker supplies`,
    );
    vulnerabilities_ru.push(`Накопленные осложнения (${minorHazards}) истощают запасы убежища`);
  }

  if (strengths_en.length === 0) {
    strengths_en.push('Balanced generalists ready to improvise under pressure');
    strengths_ru.push('Универсальная группа, готовая импровизировать в кризис');
  }
  if (vulnerabilities_en.length === 0) {
    vulnerabilities_en.push('No major structural weaknesses detected');
    vulnerabilities_ru.push('Критичных слабых мест не обнаружено');
  }

  const probability = Math.max(5, Math.min(99, baseScore + synergy_bonus - hazard_penalty));

  if (probability >= 72) {
    return {
      probability,
      verdict: 'thrived',
      verdict_title_en: 'Bunker Thrived',
      verdict_title_ru: 'Бункер процветает',
      verdict_summary_en: `Your crew mastered ${scenario.title_en} and rebuilt a thriving community after ${scenario.duration_en}.`,
      verdict_summary_ru: `Ваша команда справилась с угрозой «${scenario.title_ru}» и вышла на поверхность спустя ${scenario.duration_ru} готовой возродить мир.`,
      pillars,
      strengths_en,
      strengths_ru,
      vulnerabilities_en,
      vulnerabilities_ru,
      hazard_penalty,
      synergy_bonus,
    };
  }
  if (probability >= 45) {
    return {
      probability,
      verdict: 'barely_survived',
      verdict_title_en: 'Barely Survived',
      verdict_title_ru: 'Выжили на грани',
      verdict_summary_en: `Shortages and tension tested everyone during ${scenario.title_en}, but the core group endured until the hatch opened.`,
      verdict_summary_ru: `Нехватка ресурсов и конфликты во время сценария «${scenario.title_ru}» довели всех до предела, но ядро группы дотянуло до открытия люка.`,
      pillars,
      strengths_en,
      strengths_ru,
      vulnerabilities_en,
      vulnerabilities_ru,
      hazard_penalty,
      synergy_bonus,
    };
  }
  return {
    probability,
    verdict: 'bunker_fell',
    verdict_title_en: 'Bunker Fell',
    verdict_title_ru: 'Бункер пал',
    verdict_summary_en: `Critical skill gaps proved fatal against ${scenario.title_en}. The shelter went silent before ${scenario.duration_en} elapsed.`,
    verdict_summary_ru: `Критические пробелы в навыках оказались роковыми против угрозы «${scenario.title_ru}». Убежище замолчало раньше, чем прошли ${scenario.duration_ru}.`,
    pillars,
    strengths_en,
    strengths_ru,
    vulnerabilities_en,
    vulnerabilities_ru,
    hazard_penalty,
    synergy_bonus,
  };
}
