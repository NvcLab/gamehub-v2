//! Authoritative server-side room handler for **Bunker / Catastrophe (`bunker`)**.
//!
//! Party survival debate game for 4–12 players with 6 distinct catastrophe scenarios,
//! 7 core trait decks + 1 tactical action card deck (20+ cards each in RU & EN),
//! strict Fog-of-War projection, and contextual end-of-game survival evaluation.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::modules::pvp::engine::RoomHandler;

/// Minimum players required to start a Bunker match.
pub const MIN_PLAYERS: usize = 4;
/// Maximum players supported in a Bunker match.
pub const MAX_PLAYERS: usize = 12;

/// Core trait fields revealed one per round.
pub const CORE_FIELDS: [&str; 7] = [
    "profession",
    "health",
    "biology",
    "hobby",
    "phobia",
    "luggage",
    "fact",
];

/// Survival pillar weights for a catastrophe scenario (sum to 100).
#[derive(Debug, Clone, Copy, Serialize)]
pub struct PillarWeights {
    pub medical: u32,
    pub engineering: u32,
    pub food: u32,
    pub defense: u32,
    pub morale: u32,
}

/// Static definition of a catastrophe scenario.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct ScenarioDef {
    pub id: &'static str,
    pub title_en: &'static str,
    pub title_ru: &'static str,
    pub description_en: &'static str,
    pub description_ru: &'static str,
    pub duration_en: &'static str,
    pub duration_ru: &'static str,
    pub bunker_condition_en: &'static str,
    pub bunker_condition_ru: &'static str,
    pub bonus_tag: &'static str,
    pub weights: PillarWeights,
}

/// Static definition of a trait card in one of the 7 core decks.
#[derive(Debug, Clone, Copy)]
pub struct TraitCardDef {
    pub id: &'static str,
    pub label_en: &'static str,
    pub label_ru: &'static str,
    pub tags: &'static [&'static str],
}

/// Mechanical effect of a one-time tactical action card.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionEffect {
    HealHealth,
    SwapProfession,
    SwapLuggage,
    RemovePhobia,
    ForceReveal,
    DoubleVote,
    Immunity,
    HiddenStash,
}

/// Static definition of a tactical action card.
#[derive(Debug, Clone, Copy)]
pub struct ActionCardDef {
    pub id: &'static str,
    pub effect: ActionEffect,
    pub needs_target: bool,
    pub needs_field: bool,
    pub label_en: &'static str,
    pub label_ru: &'static str,
    pub desc_en: &'static str,
    pub desc_ru: &'static str,
}

/// Runtime copy of a player's trait card.
#[derive(Debug, Clone, Serialize)]
struct PlayerTraitCard {
    id: String,
    label_en: String,
    label_ru: String,
    tags: Vec<String>,
    revealed: bool,
}

impl PlayerTraitCard {
    fn from_def(def: &TraitCardDef) -> Self {
        Self {
            id: def.id.to_owned(),
            label_en: def.label_en.to_owned(),
            label_ru: def.label_ru.to_owned(),
            tags: def.tags.iter().map(|t| (*t).to_owned()).collect(),
            revealed: false,
        }
    }
}

/// Runtime copy of a player's tactical action card.
#[derive(Debug, Clone, Serialize)]
struct PlayerActionCard {
    id: String,
    effect: ActionEffect,
    needs_target: bool,
    needs_field: bool,
    label_en: String,
    label_ru: String,
    desc_en: String,
    desc_ru: String,
    used: bool,
}

impl PlayerActionCard {
    fn from_def(def: &ActionCardDef) -> Self {
        Self {
            id: def.id.to_owned(),
            effect: def.effect,
            needs_target: def.needs_target,
            needs_field: def.needs_field,
            label_en: def.label_en.to_owned(),
            label_ru: def.label_ru.to_owned(),
            desc_en: def.desc_en.to_owned(),
            desc_ru: def.desc_ru.to_owned(),
            used: false,
        }
    }
}

/// A single seated player's dossier inside the bunker match.
#[derive(Debug, Clone)]
struct BunkerPlayer {
    seat: u8,
    name: String,
    alive: bool,
    exiled_round: Option<u32>,
    cards: HashMap<&'static str, PlayerTraitCard>,
    action_card: PlayerActionCard,
}

impl BunkerPlayer {
    fn has_hidden_core_cards(&self) -> bool {
        self.cards.values().any(|c| !c.revealed)
    }
}

/// Bilingual event log entry shown to all players.
#[derive(Debug, Clone, Serialize)]
struct LogEntry {
    round: u32,
    text_en: String,
    text_ru: String,
}

/// Summary of the most recent exile vote.
#[derive(Debug, Clone, Serialize)]
struct ExileRecord {
    round: u32,
    seat: u8,
    name: String,
    votes: u32,
}

/// Pillar score detail inside the end-of-game survival report.
#[derive(Debug, Clone, Serialize)]
pub struct PillarBreakdown {
    pub id: String,
    pub label_en: String,
    pub label_ru: String,
    pub score: u32,
    pub weight: u32,
}

/// Final verdict tier for the surviving group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SurvivalVerdict {
    Thrived,
    BarelySurvived,
    BunkerFell,
}

/// Contextual end-of-game survival analysis for the exact catastrophe.
#[derive(Debug, Clone, Serialize)]
pub struct SurvivalReport {
    pub probability: u32,
    pub verdict: SurvivalVerdict,
    pub verdict_title_en: String,
    pub verdict_title_ru: String,
    pub verdict_summary_en: String,
    pub verdict_summary_ru: String,
    pub pillars: Vec<PillarBreakdown>,
    pub strengths_en: Vec<String>,
    pub strengths_ru: Vec<String>,
    pub vulnerabilities_en: Vec<String>,
    pub vulnerabilities_ru: Vec<String>,
    pub hazard_penalty: u32,
    pub synergy_bonus: u32,
}

/// Internal phase of the Bunker match.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum BunkerPhase {
    Waiting,
    Reveal,
    Voting,
    Finished,
}

/// Lightweight SplitMix64 PRNG (no `rand` crate needed, zero `.unwrap()`).
#[derive(Debug, Clone)]
struct SplitMix64 {
    state: u64,
}

impl SplitMix64 {
    fn from_os() -> Self {
        let mut buf = [0_u8; 8];
        let seed = if getrandom::fill(&mut buf).is_ok() {
            u64::from_le_bytes(buf)
        } else {
            0x9E37_79B9_7F4A_7C15
        };
        Self {
            state: if seed == 0 {
                0xA076_1D64_78BD_642F
            } else {
                seed
            },
        }
    }

    #[cfg(test)]
    fn from_seed(seed: u64) -> Self {
        Self {
            state: if seed == 0 { 1 } else { seed },
        }
    }

    fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn next_usize(&mut self, bound: usize) -> usize {
        if bound <= 1 {
            return 0;
        }
        let Ok(bound_u64) = u64::try_from(bound) else {
            return 0;
        };
        let rem = self.next_u64() % bound_u64;
        usize::try_from(rem).unwrap_or(0)
    }

    fn shuffle<T>(&mut self, slice: &mut [T]) {
        for i in (1..slice.len()).rev() {
            let j = self.next_usize(i + 1);
            slice.swap(i, j);
        }
    }
}

/// Six distinct catastrophe scenarios.
pub const SCENARIOS: [ScenarioDef; 6] = [
    ScenarioDef {
        id: "nuclear_winter",
        title_en: "Nuclear Winter",
        title_ru: "Ядерная зима",
        description_en: "Ash clouds blotted out the sun after a global exchange. Surface temperatures dropped to -45°C and fallout blankets the ruins.",
        description_ru: "Пепельные облака закрыли солнце после глобального обмена ударами. На поверхности -45°C, а руины покрыты радиоактивной пылью.",
        duration_en: "2 years",
        duration_ru: "2 года",
        bunker_condition_en: "Deep reinforced shelter (320 m²). Diesel generator needs maintenance, air scrubbers are aging, dry rations cover half the group.",
        bunker_condition_ru: "Глубокое убежище (320 м²). Дизель-генератор требует ремонта, фильтры воздуха изношены, сухпайков хватит лишь половине группы.",
        bonus_tag: "radiation",
        weights: PillarWeights {
            medical: 25,
            engineering: 30,
            food: 25,
            defense: 10,
            morale: 10,
        },
    },
    ScenarioDef {
        id: "zombie_outbreak",
        title_en: "Zombie Pandemic",
        title_ru: "Зомби-пандемия",
        description_en: "A mutated neuro-pathogen turned megacities into hunting grounds. The perimeter doors hold for now, but hordes test every weak seam.",
        description_ru: "Мутировавший нейропатоген превратил мегаполисы в зону охоты. Гермодвери пока держат, но орды каждую ночь проверяют периметр.",
        duration_en: "18 months",
        duration_ru: "18 месяцев",
        bunker_condition_en: "Suburban survival vault (260 m²). Solid blast doors, basic infirmary, modest armory, and a rooftop rainwater collector.",
        bunker_condition_ru: "Пригородный бункер (260 м²). Прочные гермодвери, базовый медпункт, скромный арсенал и сборник дождевой воды.",
        bonus_tag: "combat",
        weights: PillarWeights {
            medical: 25,
            engineering: 15,
            food: 20,
            defense: 30,
            morale: 10,
        },
    },
    ScenarioDef {
        id: "ai_uprising",
        title_en: "AI Uprising",
        title_ru: "Восстание ИИ",
        description_en: "Autonomous defense networks locked humanity out of the grid and deployed hunter-drones. Any digital signal betrays your location.",
        description_ru: "Автономные сети обороны отключили человечество от инфраструктуры и выпустили дронов-охотников. Любой цифровой сигнал выдаст убежище.",
        duration_en: "3 years",
        duration_ru: "3 года",
        bunker_condition_en: "Faraday-shielded analog bunker (280 m²). Mechanical locks, manual turbines, paper manuals, zero wireless connectivity.",
        bunker_condition_ru: "Аналоговый бункер в клетке Фарадея (280 м²). Механические замки, ручные турбины, бумажные справочники, никакой связи.",
        bonus_tag: "analog",
        weights: PillarWeights {
            medical: 10,
            engineering: 30,
            food: 15,
            defense: 25,
            morale: 20,
        },
    },
    ScenarioDef {
        id: "global_flood",
        title_en: "Global Flood",
        title_ru: "Всемирный потоп",
        description_en: "Runaway ice-sheet collapse submerged coastal continents. Endless storms rage above while saltwater creeps into every underground pipe.",
        description_ru: "Стремительное таяние ледников затопило континенты. Наверху бушуют бесконечные штормы, а солёная вода просачивается в коммуникации.",
        duration_en: "2.5 years",
        duration_ru: "2,5 года",
        bunker_condition_en: "Floating hydro-dome & submarine dock (300 m²). Desalination rig is half-working, hydroponic bays are empty, hull seals leak.",
        bunker_condition_ru: "Плавучий гидрокупол и док (300 м²). Опреснитель работает вполсилы, отсеки гидропоники пусты, уплотнители корпуса подтекают.",
        bonus_tag: "marine",
        weights: PillarWeights {
            medical: 20,
            engineering: 25,
            food: 30,
            defense: 10,
            morale: 15,
        },
    },
    ScenarioDef {
        id: "orbital_failure",
        title_en: "Orbital Station Failure",
        title_ru: "Авария орбитальной станции",
        description_en: "A Kessler debris storm shredded the outer modules of Station Helios. Only the reinforced core pod can sustain a crew until rescue arrives.",
        description_ru: "Каскад космического мусора разрушил внешние модули станции «Гелиос». Лишь укреплённая капсула ядра дотянет до спасательной миссии.",
        duration_en: "14 months",
        duration_ru: "14 месяцев",
        bunker_condition_en: "Pressurized orbital core (180 m³). CO₂ recyclers run hot, solar arrays are at 60%, cramped quarters strain every nerve.",
        bunker_condition_ru: "Герметичный модуль ядра (180 м³). Регенераторы CO₂ перегреваются, солнечные батареи на 60%, теснота давит на психику.",
        bonus_tag: "aerospace",
        weights: PillarWeights {
            medical: 25,
            engineering: 35,
            food: 15,
            defense: 5,
            morale: 20,
        },
    },
    ScenarioDef {
        id: "alien_spores",
        title_en: "Alien Spores",
        title_ru: "Инопланетные споры",
        description_en: "Meteorite dust seeded the atmosphere with bioluminescent spores that rewrite terrestrial flora and trigger rapid respiratory collapse.",
        description_ru: "Метеоритная пыль засеяла атмосферу биолюминесцентными спорами, которые мутируют флору и вызывают мгновенный отёк лёгких.",
        duration_en: "2 years",
        duration_ru: "2 года",
        bunker_condition_en: "Sealed botanical bio-vault (290 m²). Airlocks require strict quarantine, clean soil bank is intact, lab reagents are scarce.",
        bunker_condition_ru: "Герметичный биобункер (290 м²). Шлюзы требуют жёсткого карантина, банк чистой почвы цел, но лабораторных реагентов мало.",
        bonus_tag: "bio",
        weights: PillarWeights {
            medical: 35,
            engineering: 20,
            food: 25,
            defense: 10,
            morale: 10,
        },
    },
];

/// Deck 1: Professions (24 cards).
const PROFESSIONS: [TraitCardDef; 24] = [
    TraitCardDef {
        id: "prof_surgeon",
        label_en: "Trauma Surgeon",
        label_ru: "Хирург-травматолог",
        tags: &["medical", "combat"],
    },
    TraitCardDef {
        id: "prof_nuclear",
        label_en: "Nuclear Power Engineer",
        label_ru: "Инженер-ядерщик",
        tags: &["engineering", "radiation"],
    },
    TraitCardDef {
        id: "prof_botanist",
        label_en: "Agronomist & Botanist",
        label_ru: "Агроном-ботаник",
        tags: &["food", "bio"],
    },
    TraitCardDef {
        id: "prof_marine",
        label_en: "Marine Biologist & Diver",
        label_ru: "Морской биолог-водолаз",
        tags: &["food", "marine"],
    },
    TraitCardDef {
        id: "prof_medic",
        label_en: "Combat Paramedic",
        label_ru: "Военный фельдшер",
        tags: &["medical", "defense", "combat"],
    },
    TraitCardDef {
        id: "prof_aerospace",
        label_en: "Aerospace Systems Engineer",
        label_ru: "Аэрокосмический инженер",
        tags: &["engineering", "aerospace"],
    },
    TraitCardDef {
        id: "prof_machinist",
        label_en: "Analog Machinist & Welder",
        label_ru: "Токарь-сварщик",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "prof_virologist",
        label_en: "Virologist & Epidemiologist",
        label_ru: "Вирусолог-эпидемиолог",
        tags: &["medical", "bio"],
    },
    TraitCardDef {
        id: "prof_chef",
        label_en: "Expedition Chef",
        label_ru: "Повар полярных экспедиций",
        tags: &["food", "morale"],
    },
    TraitCardDef {
        id: "prof_psych",
        label_en: "Crisis Psychologist",
        label_ru: "Кризисный психолог",
        tags: &["morale", "aerospace"],
    },
    TraitCardDef {
        id: "prof_firefighter",
        label_en: "Rescue Firefighter",
        label_ru: "Спасатель-пожарный",
        tags: &["defense", "medical", "radiation"],
    },
    TraitCardDef {
        id: "prof_radio",
        label_en: "Analog Radio Technician",
        label_ru: "Радиоинженер-аналоговик",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "prof_hydro",
        label_en: "Hydroponics Specialist",
        label_ru: "Специалист по гидропонике",
        tags: &["food", "engineering", "marine"],
    },
    TraitCardDef {
        id: "prof_vet",
        label_en: "Veterinarian",
        label_ru: "Ветеринар",
        tags: &["medical", "food"],
    },
    TraitCardDef {
        id: "prof_security",
        label_en: "Tactical Security Officer",
        label_ru: "Инструктор по безопасности",
        tags: &["defense", "combat"],
    },
    TraitCardDef {
        id: "prof_electrician",
        label_en: "Industrial Electrician",
        label_ru: "Промышленный электрик",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "prof_chemist",
        label_en: "Biochemist",
        label_ru: "Биохимик",
        tags: &["medical", "bio", "radiation"],
    },
    TraitCardDef {
        id: "prof_captain",
        label_en: "Submarine Officer",
        label_ru: "Офицер-подводник",
        tags: &["defense", "marine", "morale"],
    },
    TraitCardDef {
        id: "prof_comedian",
        label_en: "Stand-Up Comedian",
        label_ru: "Стендап-комик",
        tags: &["morale"],
    },
    TraitCardDef {
        id: "prof_influencer",
        label_en: "Crypto Lifestyle Blogger",
        label_ru: "Крипто-блогер",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "prof_watchmaker",
        label_en: "Precision Watchmaker",
        label_ru: "Мастер-часовщик",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "prof_hunter",
        label_en: "Wilderness Scout",
        label_ru: "Егерь-следопыт",
        tags: &["food", "defense", "combat"],
    },
    TraitCardDef {
        id: "prof_dentist",
        label_en: "Dentist & Anesthesiologist",
        label_ru: "Стоматолог-анестезиолог",
        tags: &["medical"],
    },
    TraitCardDef {
        id: "prof_teacher",
        label_en: "Physics & Survival Teacher",
        label_ru: "Преподаватель физики",
        tags: &["morale", "engineering", "aerospace"],
    },
];

/// Deck 2: Health (20 cards).
const HEALTH_CARDS: [TraitCardDef; 20] = [
    TraitCardDef {
        id: "hlth_perfect",
        label_en: "Perfectly healthy",
        label_ru: "Идеально здоров",
        tags: &["medical", "defense"],
    },
    TraitCardDef {
        id: "hlth_iron",
        label_en: "Iron immune system",
        label_ru: "Железный иммунитет",
        tags: &["medical", "bio"],
    },
    TraitCardDef {
        id: "hlth_antibodies",
        label_en: "Rare broad-spectrum antibodies",
        label_ru: "Редкие универсальные антитела",
        tags: &["medical", "bio"],
    },
    TraitCardDef {
        id: "hlth_rad_resist",
        label_en: "High cellular recovery rate",
        label_ru: "Ускоренная регенерация тканей",
        tags: &["radiation"],
    },
    TraitCardDef {
        id: "hlth_myopia",
        label_en: "Mild nearsightedness (has spare glasses)",
        label_ru: "Лёгкая близорукость (есть запасные очки)",
        tags: &[],
    },
    TraitCardDef {
        id: "hlth_pollen",
        label_en: "Seasonal pollen allergy",
        label_ru: "Сезонная аллергия на пыльцу",
        tags: &[],
    },
    TraitCardDef {
        id: "hlth_lactose",
        label_en: "Lactose intolerance",
        label_ru: "Непереносимость лактозы",
        tags: &[],
    },
    TraitCardDef {
        id: "hlth_colorblind",
        label_en: "Red-green colorblindness",
        label_ru: "Дальтонизм",
        tags: &[],
    },
    TraitCardDef {
        id: "hlth_insomnia",
        label_en: "Chronic insomnia (great night watch)",
        label_ru: "Хроническая бессонница (отличный часовой)",
        tags: &["defense"],
    },
    TraitCardDef {
        id: "hlth_asthma",
        label_en: "Mild asthma (controlled with inhaler)",
        label_ru: "Лёгкая астма (контролируется ингалятором)",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "hlth_knee",
        label_en: "Old sports knee injury",
        label_ru: "Старая травма колена",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "hlth_migraine",
        label_en: "Stress-triggered migraines",
        label_ru: "Мигрени от стресса",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "hlth_ear",
        label_en: "Partially deaf in left ear",
        label_ru: "Частичная глухота на левое ухо",
        tags: &[],
    },
    TraitCardDef {
        id: "hlth_back",
        label_en: "Lower back pain when lifting heavy loads",
        label_ru: "Больная поясница при тяжёлых нагрузках",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "hlth_sleepwalk",
        label_en: "Occasional sleepwalking",
        label_ru: "Периодический лунатизм",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "hlth_anemia",
        label_en: "Mild iron deficiency",
        label_ru: "Лёгкая анемия",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "hlth_cough",
        label_en: "Persistent mystery cough (needs treatment)",
        label_ru: "Затяжной непонятный кашель (нужно лечение)",
        tags: &["severe_hazard"],
    },
    TraitCardDef {
        id: "hlth_cast",
        label_en: "Fractured forearm in a cast (heals in 4 weeks)",
        label_ru: "Перелом предплечья в гипсе (срастётся через месяц)",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "hlth_bp",
        label_en: "High blood pressure",
        label_ru: "Повышенное давление",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "hlth_hyper",
        label_en: "Fast metabolism (needs 1.5x rations)",
        label_ru: "Ускоренный обмен веществ (нужно в 1,5 раза больше еды)",
        tags: &["hazard"],
    },
];

/// Deck 3: Biology (20 cards).
const BIOLOGY_CARDS: [TraitCardDef; 20] = [
    TraitCardDef {
        id: "bio_24_runner",
        label_en: "24 y.o., marathon stamina",
        label_ru: "24 года, выносливость марафонца",
        tags: &["defense", "combat"],
    },
    TraitCardDef {
        id: "bio_29_athletic",
        label_en: "29 y.o., athletic build, fertile",
        label_ru: "29 лет, атлетичное телосложение, фертилен",
        tags: &["morale", "defense"],
    },
    TraitCardDef {
        id: "bio_34_sturdy",
        label_en: "34 y.o., sturdy frame, cold-tolerant",
        label_ru: "34 года, крепкое телосложение, морозостойкий",
        tags: &["radiation", "food"],
    },
    TraitCardDef {
        id: "bio_21_nimble",
        label_en: "21 y.o., agile, quick reflexes",
        label_ru: "21 год, ловкий, быстрая реакция",
        tags: &["defense", "aerospace"],
    },
    TraitCardDef {
        id: "bio_42_calm",
        label_en: "42 y.o., low resting heart rate, steady hands",
        label_ru: "42 года, спокойный пульс, твёрдые руки",
        tags: &["medical", "engineering"],
    },
    TraitCardDef {
        id: "bio_51_frugal",
        label_en: "51 y.o., small appetite, high discipline",
        label_ru: "51 год, скромный аппетит, железная дисциплина",
        tags: &["food", "morale"],
    },
    TraitCardDef {
        id: "bio_27_swimmer",
        label_en: "27 y.o., huge lung capacity",
        label_ru: "27 лет, огромный объём лёгких",
        tags: &["marine", "bio"],
    },
    TraitCardDef {
        id: "bio_38_strong",
        label_en: "38 y.o., heavy lifter",
        label_ru: "38 лет, силач-тяжелоатлет",
        tags: &["engineering", "defense"],
    },
    TraitCardDef {
        id: "bio_26_fertile",
        label_en: "26 y.o., healthy genetics, O-negative blood",
        label_ru: "26 лет, универсальный донор (I отрицательная)",
        tags: &["medical"],
    },
    TraitCardDef {
        id: "bio_62_elder",
        label_en: "62 y.o., frail body, razor-sharp mind",
        label_ru: "62 года, слабое тело, но острый ум",
        tags: &["morale", "hazard"],
    },
    TraitCardDef {
        id: "bio_19_rookie",
        label_en: "19 y.o., boundless energy, zero fear",
        label_ru: "19 лет, море энергии, ноль страха",
        tags: &["morale"],
    },
    TraitCardDef {
        id: "bio_31_pregnant",
        label_en: "31 y.o., 3 months pregnant (future generation)",
        label_ru: "31 год, на 3-м месяце беременности (будущее поколение)",
        tags: &["morale", "hazard"],
    },
    TraitCardDef {
        id: "bio_47_lean",
        label_en: "47 y.o., lean & compact (fits tight ducts)",
        label_ru: "47 лет, худощавый (пролезет в любую вентиляцию)",
        tags: &["engineering", "aerospace"],
    },
    TraitCardDef {
        id: "bio_33_night",
        label_en: "33 y.o., sharp night vision",
        label_ru: "33 года, острое сумеречное зрение",
        tags: &["defense", "analog"],
    },
    TraitCardDef {
        id: "bio_40_average",
        label_en: "40 y.o., average build, steady energy",
        label_ru: "40 лет, среднее телосложение, ровная выносливость",
        tags: &[],
    },
    TraitCardDef {
        id: "bio_56_tough",
        label_en: "56 y.o., weathered, high pain tolerance",
        label_ru: "56 лет, закалённый, высокий болевой порог",
        tags: &["defense"],
    },
    TraitCardDef {
        id: "bio_22_tall",
        label_en: "22 y.o., 202 cm tall (bumps head on bunker pipes)",
        label_ru: "22 года, рост 202 см (бьётся головой о трубы)",
        tags: &["defense"],
    },
    TraitCardDef {
        id: "bio_35_climber",
        label_en: "35 y.o., rock climber grip strength",
        label_ru: "35 лет, хватка скалолаза",
        tags: &["engineering", "combat"],
    },
    TraitCardDef {
        id: "bio_44_ambidextrous",
        label_en: "44 y.o., ambidextrous, keen hearing",
        label_ru: "44 года, амбидекстр, тонкий слух",
        tags: &["analog"],
    },
    TraitCardDef {
        id: "bio_28_sleepy",
        label_en: "28 y.o., needs 10 hours of sleep daily",
        label_ru: "28 лет, нужно 10 часов сна в сутки",
        tags: &["hazard"],
    },
];

/// Deck 4: Hobbies (20 cards).
const HOBBY_CARDS: [TraitCardDef; 20] = [
    TraitCardDef {
        id: "hob_carpentry",
        label_en: "Woodworking & hand-tool crafting",
        label_ru: "Столярное дело без электроинструментов",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "hob_canning",
        label_en: "Foraging, fermenting & food preservation",
        label_ru: "Грибник и мастер консервации",
        tags: &["food"],
    },
    TraitCardDef {
        id: "hob_ham",
        label_en: "Ham radio & Morse code",
        label_ru: "Радиолюбитель и азбука Морзе",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "hob_martial",
        label_en: "Self-defense & grappling",
        label_ru: "Рукопашный бой и самооборона",
        tags: &["defense", "combat"],
    },
    TraitCardDef {
        id: "hob_guitar",
        label_en: "Acoustic guitar & campfire songs",
        label_ru: "Игра на гитаре и сочинение песен",
        tags: &["morale"],
    },
    TraitCardDef {
        id: "hob_garden",
        label_en: "Indoor microgreens & hydroponics",
        label_ru: "Домашняя микрозелень и гидропоника",
        tags: &["food", "bio"],
    },
    TraitCardDef {
        id: "hob_locks",
        label_en: "Mechanical lockpicking & puzzles",
        label_ru: "Взлом механических замков и головоломки",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "hob_firstaid",
        label_en: "Red Cross first-aid volunteer",
        label_ru: "Волонтёр курсов первой помощи",
        tags: &["medical"],
    },
    TraitCardDef {
        id: "hob_diving",
        label_en: "Freediving & underwater repair",
        label_ru: "Фридайвинг и подводный ремонт",
        tags: &["marine", "engineering"],
    },
    TraitCardDef {
        id: "hob_astro",
        label_en: "Amateur astronomy & orbital mechanics",
        label_ru: "Любительская астрономия и орбитальная механика",
        tags: &["aerospace"],
    },
    TraitCardDef {
        id: "hob_cooking",
        label_en: "Zero-waste creative cooking",
        label_ru: "Кулинария «из ничего»",
        tags: &["food", "morale"],
    },
    TraitCardDef {
        id: "hob_boardgames",
        label_en: "Tabletop RPG Game Master",
        label_ru: "Мастер настольных ролевых игр",
        tags: &["morale"],
    },
    TraitCardDef {
        id: "hob_archery",
        label_en: "Traditional bow & arrow making",
        label_ru: "Стрельба из лука и изготовление стрел",
        tags: &["defense", "combat"],
    },
    TraitCardDef {
        id: "hob_chem",
        label_en: "Home soap, alcohol & water chemistry",
        label_ru: "Домашняя химия (мыло, спирт, очистка воды)",
        tags: &["medical", "bio"],
    },
    TraitCardDef {
        id: "hob_sewing",
        label_en: "Heavy fabric tailoring & gear repair",
        label_ru: "Шитьё и ремонт экипировки",
        tags: &["engineering", "morale"],
    },
    TraitCardDef {
        id: "hob_meditation",
        label_en: "Breathwork & conflict mediation",
        label_ru: "Дыхательные практики и урегулирование конфликтов",
        tags: &["morale", "aerospace"],
    },
    TraitCardDef {
        id: "hob_welding",
        label_en: "Scrap-metal sculpture welding",
        label_ru: "Сварка скульптур из металлолома",
        tags: &["engineering", "defense"],
    },
    TraitCardDef {
        id: "hob_bees",
        label_en: "Beekeeping & herbal medicine",
        label_ru: "Пчеловодство и траволечение",
        tags: &["food", "medical"],
    },
    TraitCardDef {
        id: "hob_drones",
        label_en: "Reverse-engineering electronics",
        label_ru: "Разборка и пайка электроники",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "hob_gossip",
        label_en: "Collecting reality-TV drama",
        label_ru: "Коллекционирование сплетен из реалити-шоу",
        tags: &["hazard"],
    },
];

/// Deck 5: Phobias (20 cards).
const PHOBIA_CARDS: [TraitCardDef; 20] = [
    TraitCardDef {
        id: "pho_none",
        label_en: "No phobias — nerves of steel",
        label_ru: "Нет фобий — стальные нервы",
        tags: &["morale", "defense"],
    },
    TraitCardDef {
        id: "pho_claustro",
        label_en: "Claustrophobia (tight spaces)",
        label_ru: "Клаустрофобия (боязнь тесных помещений)",
        tags: &["severe_hazard"],
    },
    TraitCardDef {
        id: "pho_dark",
        label_en: "Fear of complete darkness",
        label_ru: "Никтофобия (боязнь полной темноты)",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "pho_blood",
        label_en: "Hemophobia (faints at sight of blood)",
        label_ru: "Гемофобия (обморок при виде крови)",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "pho_spiders",
        label_en: "Arachnophobia (spiders)",
        label_ru: "Арахнофобия (пауки)",
        tags: &[],
    },
    TraitCardDef {
        id: "pho_heights",
        label_en: "Acrophobia (fear of heights)",
        label_ru: "Акрофобия (боязнь высоты)",
        tags: &[],
    },
    TraitCardDef {
        id: "pho_germs",
        label_en: "Obsessive germophobia (keeps everything sterile)",
        label_ru: "Обсессивная гермофобия (фанат стерильности)",
        tags: &["bio"],
    },
    TraitCardDef {
        id: "pho_water",
        label_en: "Thalassophobia (deep water)",
        label_ru: "Талассофобия (глубокая вода)",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "pho_tech",
        label_en: "Technophobia (distrusts any computer)",
        label_ru: "Технофобия (не доверяет компьютерам)",
        tags: &["analog"],
    },
    TraitCardDef {
        id: "pho_silence",
        label_en: "Fear of dead silence",
        label_ru: "Боязнь гробовой тишины",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "pho_needles",
        label_en: "Trypanophobia (fear of needles)",
        label_ru: "Трипанофобия (боязнь уколов)",
        tags: &[],
    },
    TraitCardDef {
        id: "pho_mold",
        label_en: "Mycophobia (fear of fungi & spores)",
        label_ru: "Микофобия (паника от грибов и плесени)",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "pho_robots",
        label_en: "Automatonophobia (fear of robots)",
        label_ru: "Боязнь роботов и дронов",
        tags: &[],
    },
    TraitCardDef {
        id: "pho_noise",
        label_en: "Phonophobia (panics at alarms)",
        label_ru: "Фонофобия (паника от сирен и громких звуков)",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "pho_paranoia",
        label_en: "Mild paranoia (triple-checks locks)",
        label_ru: "Лёгкая паранойя (трижды проверяет замки)",
        tags: &["defense"],
    },
    TraitCardDef {
        id: "pho_fire",
        label_en: "Pyrophobia (fear of open flames)",
        label_ru: "Пирофобия (боязнь открытого огня)",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "pho_mirrors",
        label_en: "Spectrophobia (avoids mirrors)",
        label_ru: "Боязнь зеркал",
        tags: &[],
    },
    TraitCardDef {
        id: "pho_insects",
        label_en: "Entomophobia (insects)",
        label_ru: "Энтомофобия (насекомые)",
        tags: &[],
    },
    TraitCardDef {
        id: "pho_crowds",
        label_en: "Agoraphobia (prefers staying indoors)",
        label_ru: "Агорафобия (обожает сидеть взаперти)",
        tags: &["morale"],
    },
    TraitCardDef {
        id: "pho_clowns",
        label_en: "Coulrophobia (fear of clowns)",
        label_ru: "Коулрофобия (боязнь клоунов)",
        tags: &[],
    },
];

/// Deck 6: Luggage (20 cards).
const LUGGAGE_CARDS: [TraitCardDef; 20] = [
    TraitCardDef {
        id: "lug_medkit",
        label_en: "Field surgical kit & antibiotics",
        label_ru: "Полевой хирургический набор и антибиотики",
        tags: &["medical", "bio"],
    },
    TraitCardDef {
        id: "lug_geiger",
        label_en: "Geiger counter & potassium iodide",
        label_ru: "Дозиметр и запас йодида калия",
        tags: &["medical", "radiation"],
    },
    TraitCardDef {
        id: "lug_solar",
        label_en: "Foldable solar panel & hand-crank charger",
        label_ru: "Складная солнечная панель и динамо-зарядка",
        tags: &["engineering", "radiation", "aerospace"],
    },
    TraitCardDef {
        id: "lug_seeds",
        label_en: "Vacuum-sealed heirloom seed vault",
        label_ru: "Вакуумный банк семян овощей и злаков",
        tags: &["food", "bio"],
    },
    TraitCardDef {
        id: "lug_water",
        label_en: "Ceramic water purifier & spare filters",
        label_ru: "Керамический фильтр-опреснитель и картриджи",
        tags: &["food", "marine", "radiation"],
    },
    TraitCardDef {
        id: "lug_crossbow",
        label_en: "Tactical crossbow & 30 carbon bolts",
        label_ru: "Тактический арбалет и 30 болтов",
        tags: &["defense", "combat"],
    },
    TraitCardDef {
        id: "lug_tools",
        label_en: "Heavy-duty mechanical toolbox & duct tape",
        label_ru: "Чемодан слесарного инструмента и армированный скотч",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "lug_radio",
        label_en: "EMP-proof analog shortwave radio",
        label_ru: "Аналоговая КВ-рация с защитой от ЭМИ",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "lug_diving",
        label_en: "Drysuit, mask & emergency oxygen cylinder",
        label_ru: "Гидрокостюм, маска и баллон с кислородом",
        tags: &["marine", "aerospace"],
    },
    TraitCardDef {
        id: "lug_guitar",
        label_en: "Travel guitar & 5 board games",
        label_ru: "Походная гитара и 5 настольных игр",
        tags: &["morale"],
    },
    TraitCardDef {
        id: "lug_rations",
        label_en: "25 kg of freeze-dried emergency rations",
        label_ru: "25 кг сублимированных рационов",
        tags: &["food"],
    },
    TraitCardDef {
        id: "lug_gasmasks",
        label_en: "4 NBC gas masks with bio-filters",
        label_ru: "4 противогаза с биофильтрами",
        tags: &["defense", "bio", "radiation"],
    },
    TraitCardDef {
        id: "lug_welder",
        label_en: "Compact battery arc-welder & rods",
        label_ru: "Компактный сварочный аппарат и электроды",
        tags: &["engineering", "combat"],
    },
    TraitCardDef {
        id: "lug_lab",
        label_en: "Portable microscope & reagent kit",
        label_ru: "Портативный микроскоп и набор реагентов",
        tags: &["medical", "bio"],
    },
    TraitCardDef {
        id: "lug_books",
        label_en: "Printed survival, medical & repair encyclopedias",
        label_ru: "Бумажные энциклопедии медицины и ремонта",
        tags: &["engineering", "medical", "analog"],
    },
    TraitCardDef {
        id: "lug_barricade",
        label_en: "Crowbar, steel cable & door-jamming wedges",
        label_ru: "Лом, стальной трос и дверные клинья",
        tags: &["defense", "combat"],
    },
    TraitCardDef {
        id: "lug_raft",
        label_en: "Inflatable rescue raft & fishing net",
        label_ru: "Надувная спас-лодка и рыболовная сеть",
        tags: &["food", "marine"],
    },
    TraitCardDef {
        id: "lug_coffee",
        label_en: "5 kg of coffee beans, tea & chocolate",
        label_ru: "5 кг кофе, чая и горького шоколада",
        tags: &["morale", "food"],
    },
    TraitCardDef {
        id: "lug_watches",
        label_en: "Briefcase of luxury gold watches",
        label_ru: "Чемодан люксовых золотых часов",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "lug_cat",
        label_en: "Calm ginger cat (catches rodents, boosts morale)",
        label_ru: "Спокойный рыжий кот (ловит грызунов и лечит нервы)",
        tags: &["morale"],
    },
];

/// Deck 7: Special Facts (20 cards).
const FACT_CARDS: [TraitCardDef; 20] = [
    TraitCardDef {
        id: "fct_bunker",
        label_en: "Helped design this exact bunker's ventilation",
        label_ru: "Участвовал в проектировании вентиляции этого бункера",
        tags: &["engineering", "radiation"],
    },
    TraitCardDef {
        id: "fct_sub",
        label_en: "Spent 6 months aboard a research submarine",
        label_ru: "Провёл полгода на исследовательской подлодке",
        tags: &["marine", "morale"],
    },
    TraitCardDef {
        id: "fct_antarctic",
        label_en: "Wintered over at an Antarctic station",
        label_ru: "Зимовал на антарктической станции",
        tags: &["morale", "radiation"],
    },
    TraitCardDef {
        id: "fct_negotiator",
        label_en: "Former crisis negotiator — prevents mutinies",
        label_ru: "Бывший переговорщик — гасит любые бунты",
        tags: &["morale", "defense"],
    },
    TraitCardDef {
        id: "fct_diesel",
        label_en: "Can rebuild a diesel generator blindfolded",
        label_ru: "Переберёт дизель-генератор с закрытыми глазами",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "fct_midwife",
        label_en: "Knows how to deliver a baby safely",
        label_ru: "Умеет принимать роды в полевых условиях",
        tags: &["medical"],
    },
    TraitCardDef {
        id: "fct_zerog",
        label_en: "Completed zero-G emergency EVA training",
        label_ru: "Прошёл подготовку по аварийному выходу в космос",
        tags: &["aerospace", "engineering"],
    },
    TraitCardDef {
        id: "fct_quarantine",
        label_en: "Managed a BSL-3 bio-containment lab",
        label_ru: "Руководил карантинной биолабораторией",
        tags: &["bio", "medical"],
    },
    TraitCardDef {
        id: "fct_water",
        label_en: "Knows how to build a charcoal & sand water still",
        label_ru: "Умеет собирать опреснитель из подручных труб",
        tags: &["food", "marine"],
    },
    TraitCardDef {
        id: "fct_traps",
        label_en: "Expert at perimeter alarms & silent traps",
        label_ru: "Мастер сигнальных растяжек и ловушек по периметру",
        tags: &["defense", "combat"],
    },
    TraitCardDef {
        id: "fct_moonshine",
        label_en: "Can distill medical-grade ethanol from scraps",
        label_ru: "Гонит медицинский спирт из любых очистков",
        tags: &["medical", "morale"],
    },
    TraitCardDef {
        id: "fct_memory",
        label_en: "Photographic memory for maps & schematics",
        label_ru: "Фотографическая память на схемы и чертежи",
        tags: &["engineering", "analog"],
    },
    TraitCardDef {
        id: "fct_short_sleep",
        label_en: "Naturally thrives on 4 hours of sleep",
        label_ru: "От природы высыпается за 4 часа",
        tags: &["defense"],
    },
    TraitCardDef {
        id: "fct_hoarder",
        label_en: "Secretly stashes snacks under their mattress",
        label_ru: "Тайком прячет еду под матрасом",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "fct_snore",
        label_en: "Snores loud enough to rattle air vents",
        label_ru: "Храпит так, что дрожит вентиляция",
        tags: &["hazard"],
    },
    TraitCardDef {
        id: "fct_stories",
        label_en: "Master storyteller who keeps spirits high",
        label_ru: "Блестящий рассказчик, не даёт группе пасть духом",
        tags: &["morale"],
    },
    TraitCardDef {
        id: "fct_code",
        label_en: "Knows military encryption & drone blind spots",
        label_ru: "Знает слепые зоны боевых дронов",
        tags: &["defense", "analog"],
    },
    TraitCardDef {
        id: "fct_edible",
        label_en: "Can identify edible fungi & safe water sources",
        label_ru: "Безошибочно отличает съедобные культуры от токсичных",
        tags: &["food", "bio"],
    },
    TraitCardDef {
        id: "fct_panic",
        label_en: "Tends to press red buttons when nervous",
        label_ru: "От волнения любит нажимать красные кнопки",
        tags: &["severe_hazard"],
    },
    TraitCardDef {
        id: "fct_languages",
        label_en: "Speaks 6 languages and reads technical manuals",
        label_ru: "Знает 6 языков и читает любые техмануалы",
        tags: &["morale", "aerospace"],
    },
];

/// Deck 8: One-time Tactical Action Cards (20 cards).
const ACTION_CARDS: [ActionCardDef; 20] = [
    ActionCardDef {
        id: "act_heal_1",
        effect: ActionEffect::HealHealth,
        needs_target: true,
        needs_field: false,
        label_en: "Field Cure",
        label_ru: "Полевая терапия",
        desc_en: "Cure any alive player's Health card to Perfectly healthy.",
        desc_ru: "Вылечить карту «Здоровье» любого живого игрока до «Идеально здоров».",
    },
    ActionCardDef {
        id: "act_heal_2",
        effect: ActionEffect::HealHealth,
        needs_target: true,
        needs_field: false,
        label_en: "Experimental Serum",
        label_ru: "Экспериментальная сыворотка",
        desc_en: "Restore any alive player's Health card to Perfectly healthy.",
        desc_ru: "Восстановить «Здоровье» выбранного игрока до «Идеально здоров».",
    },
    ActionCardDef {
        id: "act_heal_3",
        effect: ActionEffect::HealHealth,
        needs_target: true,
        needs_field: false,
        label_en: "Emergency Med-Drop",
        label_ru: "Аварийная аптечка",
        desc_en: "Completely heal any alive player's Health condition.",
        desc_ru: "Полностью снять диагноз с карты «Здоровье» любого игрока.",
    },
    ActionCardDef {
        id: "act_swap_prof_1",
        effect: ActionEffect::SwapProfession,
        needs_target: true,
        needs_field: false,
        label_en: "Profession Swap",
        label_ru: "Обмен профессией",
        desc_en: "Swap your Profession card with another alive player.",
        desc_ru: "Обменяться картой «Профессия» с другим живым игроком.",
    },
    ActionCardDef {
        id: "act_swap_prof_2",
        effect: ActionEffect::SwapProfession,
        needs_target: true,
        needs_field: false,
        label_en: "Forged Credentials",
        label_ru: "Поддельный диплом",
        desc_en: "Trade Profession cards with a chosen alive player.",
        desc_ru: "Поменяться «Профессией» с выбранным живым игроком.",
    },
    ActionCardDef {
        id: "act_swap_prof_3",
        effect: ActionEffect::SwapProfession,
        needs_target: true,
        needs_field: false,
        label_en: "Crash Course",
        label_ru: "Ускоренная переподготовка",
        desc_en: "Swap your Profession card with another player.",
        desc_ru: "Обменять свою «Профессию» на профессию другого игрока.",
    },
    ActionCardDef {
        id: "act_swap_lug_1",
        effect: ActionEffect::SwapLuggage,
        needs_target: true,
        needs_field: false,
        label_en: "Backpack Mix-Up",
        label_ru: "Путаница с рюкзаками",
        desc_en: "Swap your Luggage card with another alive player.",
        desc_ru: "Обменяться картой «Багаж» с другим живым игроком.",
    },
    ActionCardDef {
        id: "act_swap_lug_2",
        effect: ActionEffect::SwapLuggage,
        needs_target: true,
        needs_field: false,
        label_en: "Confiscation",
        label_ru: "Конфискация",
        desc_en: "Trade Luggage cards with a chosen alive player.",
        desc_ru: "Поменяться «Багажом» с выбранным живым игроком.",
    },
    ActionCardDef {
        id: "act_swap_lug_3",
        effect: ActionEffect::SwapLuggage,
        needs_target: true,
        needs_field: false,
        label_en: "Barter Deal",
        label_ru: "Выгодный бартер",
        desc_en: "Exchange your Luggage with another alive player.",
        desc_ru: "Обменять свой «Багаж» на багаж другого игрока.",
    },
    ActionCardDef {
        id: "act_therapy_1",
        effect: ActionEffect::RemovePhobia,
        needs_target: true,
        needs_field: false,
        label_en: "Therapy Session",
        label_ru: "Сеанс терапии",
        desc_en: "Clear any alive player's Phobia to No phobias.",
        desc_ru: "Снять «Фобию» у выбранного игрока до «Нет фобий».",
    },
    ActionCardDef {
        id: "act_therapy_2",
        effect: ActionEffect::RemovePhobia,
        needs_target: true,
        needs_field: false,
        label_en: "Nerves of Steel",
        label_ru: "Стальные нервы",
        desc_en: "Remove a Phobia from yourself or another player.",
        desc_ru: "Полностью убрать «Фобию» у себя или другого игрока.",
    },
    ActionCardDef {
        id: "act_interrogate_1",
        effect: ActionEffect::ForceReveal,
        needs_target: true,
        needs_field: true,
        label_en: "Interrogation",
        label_ru: "Допрос с пристрастием",
        desc_en: "Force an alive player to immediately reveal one chosen trait.",
        desc_ru: "Заставить живого игрока немедленно открыть выбранную характеристику.",
    },
    ActionCardDef {
        id: "act_interrogate_2",
        effect: ActionEffect::ForceReveal,
        needs_target: true,
        needs_field: true,
        label_en: "Background Check",
        label_ru: "Проверка досье",
        desc_en: "Expose one hidden trait of any alive player right now.",
        desc_ru: "Немедленно вскрыть одну скрытую карту любого игрока.",
    },
    ActionCardDef {
        id: "act_double_1",
        effect: ActionEffect::DoubleVote,
        needs_target: false,
        needs_field: false,
        label_en: "Silver Tongue",
        label_ru: "Дар убеждения",
        desc_en: "Your vote counts as 2 votes in the current round's exile.",
        desc_ru: "Ваш голос считается за 2 на голосовании в этом раунде.",
    },
    ActionCardDef {
        id: "act_double_2",
        effect: ActionEffect::DoubleVote,
        needs_target: false,
        needs_field: false,
        label_en: "Bunker Captain",
        label_ru: "Голос капитана",
        desc_en: "Double your voting weight for this round.",
        desc_ru: "Удвойте вес своего голоса в текущем раунде.",
    },
    ActionCardDef {
        id: "act_immune_1",
        effect: ActionEffect::Immunity,
        needs_target: true,
        needs_field: false,
        label_en: "Hidden Immunity",
        label_ru: "Скрытый иммунитет",
        desc_en: "Protect yourself or a chosen player from exile this round.",
        desc_ru: "Защитить себя или выбранного игрока от изгнания в этом раунде.",
    },
    ActionCardDef {
        id: "act_immune_2",
        effect: ActionEffect::Immunity,
        needs_target: true,
        needs_field: false,
        label_en: "Diplomatic Veto",
        label_ru: "Дипломатическое вето",
        desc_en: "Grant exile immunity to any alive player for this round.",
        desc_ru: "Дать иммунитет от изгнания любому живому игроку на этот раунд.",
    },
    ActionCardDef {
        id: "act_stash_1",
        effect: ActionEffect::HiddenStash,
        needs_target: false,
        needs_field: false,
        label_en: "Hidden Supply Crate",
        label_ru: "Тайник с припасами",
        desc_en: "Upgrade your Luggage to an Emergency Survival Crate (food + medical + tools).",
        desc_ru: "Заменить ваш «Багаж» на аварийный контейнер выживания (еда + медицина + инструменты).",
    },
    ActionCardDef {
        id: "act_stash_2",
        effect: ActionEffect::HiddenStash,
        needs_target: false,
        needs_field: false,
        label_en: "Secret Locker",
        label_ru: "Секретный шкафчик",
        desc_en: "Claim an Emergency Survival Crate as your Luggage.",
        desc_ru: "Получить аварийный контейнер выживания вместо текущего «Багажа».",
    },
    ActionCardDef {
        id: "act_therapy_3",
        effect: ActionEffect::RemovePhobia,
        needs_target: true,
        needs_field: false,
        label_en: "Calm Under Fire",
        label_ru: "Хладнокровие",
        desc_en: "Remove any alive player's Phobia permanently.",
        desc_ru: "Навсегда избавить любого живого игрока от «Фобии».",
    },
];

/// Looks up a scenario by its ID.
pub fn find_scenario(id: &str) -> Option<&'static ScenarioDef> {
    SCENARIOS.iter().find(|s| s.id == id)
}

/// Validates a scenario mode ID (`"random"` or one of the 6 scenario IDs).
pub fn normalize_mode_id(mode_id: &str) -> String {
    let trimmed = mode_id.trim();
    if trimmed == "random" || find_scenario(trimmed).is_some() {
        trimmed.to_owned()
    } else {
        "random".to_owned()
    }
}

/// Authoritative server-side room handler for `bunker`.
pub struct BunkerRoomHandler {
    configured_mode: String,
    active_scenario: &'static ScenarioDef,
    phase: BunkerPhase,
    round: u32,
    bunker_capacity: usize,
    players: Vec<BunkerPlayer>,
    revealed_this_round: HashSet<u8>,
    votes: HashMap<u8, u8>,
    double_vote_seats: HashSet<u8>,
    immune_seats: HashSet<u8>,
    last_exiled: Option<ExileRecord>,
    action_log: Vec<LogEntry>,
    survival_report: Option<SurvivalReport>,
    rng: SplitMix64,
}

impl BunkerRoomHandler {
    pub fn new(mode_id: &str) -> Self {
        let normalized = normalize_mode_id(mode_id);
        let initial_scenario = find_scenario(&normalized).unwrap_or(&SCENARIOS[0]);
        Self {
            configured_mode: normalized,
            active_scenario: initial_scenario,
            phase: BunkerPhase::Waiting,
            round: 0,
            bunker_capacity: 2,
            players: Vec::new(),
            revealed_this_round: HashSet::new(),
            votes: HashMap::new(),
            double_vote_seats: HashSet::new(),
            immune_seats: HashSet::new(),
            last_exiled: None,
            action_log: Vec::new(),
            survival_report: None,
            rng: SplitMix64::from_os(),
        }
    }

    #[cfg(test)]
    fn new_with_seed(mode_id: &str, seed: u64) -> Self {
        let mut handler = Self::new(mode_id);
        handler.rng = SplitMix64::from_seed(seed);
        handler
    }

    fn alive_count(&self) -> usize {
        self.players.iter().filter(|p| p.alive).count()
    }

    fn player_by_seat(&self, seat: u8) -> Option<&BunkerPlayer> {
        self.players.iter().find(|p| p.seat == seat)
    }

    fn player_by_seat_mut(&mut self, seat: u8) -> Option<&mut BunkerPlayer> {
        self.players.iter_mut().find(|p| p.seat == seat)
    }

    fn push_log(&mut self, text_en: String, text_ru: String) {
        self.action_log.push(LogEntry {
            round: self.round,
            text_en,
            text_ru,
        });
        if self.action_log.len() > 24 {
            let excess = self.action_log.len().saturating_sub(24);
            self.action_log.drain(0..excess);
        }
    }

    fn check_reveal_phase_complete(&mut self) {
        if self.phase != BunkerPhase::Reveal {
            return;
        }
        let all_done = self
            .players
            .iter()
            .filter(|p| p.alive)
            .all(|p| self.revealed_this_round.contains(&p.seat) || !p.has_hidden_core_cards());
        if all_done {
            self.phase = BunkerPhase::Voting;
            self.votes.clear();
            self.push_log(
                format!(
                    "Round {}: All traits revealed. Time to debate and vote!",
                    self.round
                ),
                format!(
                    "Раунд {}: Все карты открыты. Время дебатов и голосования!",
                    self.round
                ),
            );
        }
    }

    fn handle_reveal_card(&mut self, seat: u8, field: &str) -> Result<(), String> {
        if self.phase != BunkerPhase::Reveal {
            return Err("Cards can only be revealed during the reveal phase".to_owned());
        }
        let Some(&canonical_field) = CORE_FIELDS.iter().find(|&&f| f == field) else {
            return Err("Unknown trait field".to_owned());
        };
        if self.revealed_this_round.contains(&seat) {
            return Err("You have already revealed a card this round".to_owned());
        }

        let (player_name, label_en, label_ru) = {
            let Some(player) = self.player_by_seat_mut(seat) else {
                return Err("Player not found".to_owned());
            };
            if !player.alive {
                return Err("Exiled players cannot reveal cards".to_owned());
            }
            let Some(card) = player.cards.get_mut(canonical_field) else {
                return Err("Card not found".to_owned());
            };
            if card.revealed {
                return Err("This card is already revealed".to_owned());
            }
            card.revealed = true;
            (
                player.name.clone(),
                card.label_en.clone(),
                card.label_ru.clone(),
            )
        };

        self.revealed_this_round.insert(seat);
        let (field_en, field_ru) = field_labels(canonical_field);
        self.push_log(
            format!("{player_name} revealed {field_en}: {label_en}"),
            format!("{player_name} открыл(а) {field_ru}: {label_ru}"),
        );
        self.check_reveal_phase_complete();
        Ok(())
    }

    fn handle_use_action(
        &mut self,
        seat: u8,
        target_seat: Option<u8>,
        target_field: Option<&str>,
    ) -> Result<(), String> {
        if !matches!(self.phase, BunkerPhase::Reveal | BunkerPhase::Voting) {
            return Err("Action cards can only be played during an active round".to_owned());
        }
        let (actor_name, effect, needs_target, needs_field) = {
            let Some(actor) = self.player_by_seat(seat) else {
                return Err("Player not found".to_owned());
            };
            if !actor.alive {
                return Err("Exiled players cannot use action cards".to_owned());
            }
            if actor.action_card.used {
                return Err("Action card has already been used".to_owned());
            }
            (
                actor.name.clone(),
                actor.action_card.effect,
                actor.action_card.needs_target,
                actor.action_card.needs_field,
            )
        };

        let resolved_target = if needs_target {
            let t = target_seat.ok_or_else(|| "This action requires target_seat".to_owned())?;
            let Some(target_player) = self.player_by_seat(t) else {
                return Err("Target player not found".to_owned());
            };
            if !target_player.alive {
                return Err("Target player is already exiled".to_owned());
            }
            Some((t, target_player.name.clone()))
        } else {
            None
        };

        match effect {
            ActionEffect::HealHealth => {
                let (t_seat, t_name) =
                    resolved_target.ok_or_else(|| "Target player required".to_owned())?;
                if let Some(target) = self.player_by_seat_mut(t_seat)
                    && let Some(card) = target.cards.get_mut("health")
                {
                    card.id = "hlth_cured".to_owned();
                    card.label_en = "Perfectly healthy (cured)".to_owned();
                    card.label_ru = "Идеально здоров (вылечен)".to_owned();
                    card.tags = vec!["medical".to_owned()];
                    card.revealed = true;
                }
                self.push_log(
                    format!("{actor_name} cured {t_name}'s health!"),
                    format!("{actor_name} вылечил(а) здоровье игрока {t_name}!"),
                );
            }
            ActionEffect::RemovePhobia => {
                let (t_seat, t_name) =
                    resolved_target.ok_or_else(|| "Target player required".to_owned())?;
                if let Some(target) = self.player_by_seat_mut(t_seat)
                    && let Some(card) = target.cards.get_mut("phobia")
                {
                    card.id = "pho_cleared".to_owned();
                    card.label_en = "No phobias (overcome)".to_owned();
                    card.label_ru = "Нет фобий (преодолена)".to_owned();
                    card.tags = vec!["morale".to_owned()];
                    card.revealed = true;
                }
                self.push_log(
                    format!("{actor_name} cleared {t_name}'s phobia!"),
                    format!("{actor_name} избавил(а) игрока {t_name} от фобии!"),
                );
            }
            ActionEffect::SwapProfession | ActionEffect::SwapLuggage => {
                let field_key = if effect == ActionEffect::SwapProfession {
                    "profession"
                } else {
                    "luggage"
                };
                let (t_seat, t_name) =
                    resolved_target.ok_or_else(|| "Target player required".to_owned())?;
                if t_seat == seat {
                    return Err("Choose another player to swap with".to_owned());
                }
                let actor_card = self
                    .player_by_seat(seat)
                    .and_then(|p| p.cards.get(field_key))
                    .cloned();
                let target_card = self
                    .player_by_seat(t_seat)
                    .and_then(|p| p.cards.get(field_key))
                    .cloned();
                if let (Some(ac), Some(tc)) = (actor_card, target_card) {
                    if let Some(a) = self.player_by_seat_mut(seat) {
                        a.cards.insert(field_key, tc);
                    }
                    if let Some(t) = self.player_by_seat_mut(t_seat) {
                        t.cards.insert(field_key, ac);
                    }
                }
                let (f_en, f_ru) = field_labels(field_key);
                self.push_log(
                    format!("{actor_name} swapped {f_en} with {t_name}!"),
                    format!("{actor_name} обменялся(ась) картой «{f_ru}» с {t_name}!"),
                );
            }
            ActionEffect::ForceReveal => {
                let (t_seat, t_name) =
                    resolved_target.ok_or_else(|| "Target player required".to_owned())?;
                let requested = if needs_field {
                    target_field.ok_or_else(|| "This action requires target_field".to_owned())?
                } else {
                    "profession"
                };
                let Some(&canonical) = CORE_FIELDS.iter().find(|&&f| f == requested) else {
                    return Err("Unknown target_field".to_owned());
                };
                let revealed_info = if let Some(target) = self.player_by_seat_mut(t_seat)
                    && let Some(card) = target.cards.get_mut(canonical)
                {
                    if card.revealed {
                        return Err("That card is already revealed".to_owned());
                    }
                    card.revealed = true;
                    Some((card.label_en.clone(), card.label_ru.clone()))
                } else {
                    None
                };
                if let Some((l_en, l_ru)) = revealed_info {
                    let (f_en, f_ru) = field_labels(canonical);
                    self.push_log(
                        format!("{actor_name} forced {t_name} to reveal {f_en}: {l_en}"),
                        format!("{actor_name} заставил(а) {t_name} открыть {f_ru}: {l_ru}"),
                    );
                }
            }
            ActionEffect::DoubleVote => {
                self.double_vote_seats.insert(seat);
                self.push_log(
                    format!("{actor_name} activated Double Vote for this round!"),
                    format!("{actor_name} активировал(а) двойной голос на этот раунд!"),
                );
            }
            ActionEffect::Immunity => {
                let (t_seat, t_name) =
                    resolved_target.ok_or_else(|| "Target player required".to_owned())?;
                self.immune_seats.insert(t_seat);
                // Remove any existing votes aimed at the newly immune player.
                self.votes.retain(|_, v| *v != t_seat);
                self.push_log(
                    format!("{actor_name} granted exile immunity to {t_name} this round!"),
                    format!("{actor_name} дал(а) иммунитет от изгнания игроку {t_name}!"),
                );
            }
            ActionEffect::HiddenStash => {
                if let Some(actor) = self.player_by_seat_mut(seat)
                    && let Some(card) = actor.cards.get_mut("luggage")
                {
                    card.id = "lug_emergency_crate".to_owned();
                    card.label_en = "Emergency Survival Crate (rations, meds & tools)".to_owned();
                    card.label_ru =
                        "Аварийный контейнер выживания (пайки, аптечка и инструменты)".to_owned();
                    card.tags = vec![
                        "food".to_owned(),
                        "medical".to_owned(),
                        "engineering".to_owned(),
                    ];
                    card.revealed = true;
                }
                self.push_log(
                    format!("{actor_name} uncovered a Hidden Supply Crate!"),
                    format!("{actor_name} открыл(а) тайник с аварийным контейнером выживания!"),
                );
            }
        }

        if let Some(actor) = self.player_by_seat_mut(seat) {
            actor.action_card.used = true;
        }
        Ok(())
    }

    fn handle_vote(&mut self, seat: u8, target_seat: u8) -> Result<(), String> {
        if self.phase != BunkerPhase::Voting {
            return Err("Voting is only allowed during the voting phase".to_owned());
        }
        let Some(voter) = self.player_by_seat(seat) else {
            return Err("Player not found".to_owned());
        };
        if !voter.alive {
            return Err("Exiled players cannot vote".to_owned());
        }
        if target_seat == seat {
            return Err("You cannot vote to exile yourself".to_owned());
        }
        let Some(target) = self.player_by_seat(target_seat) else {
            return Err("Target player not found".to_owned());
        };
        if !target.alive {
            return Err("Target player is already exiled".to_owned());
        }
        if self.immune_seats.contains(&target_seat) {
            return Err("Target player has immunity this round".to_owned());
        }

        self.votes.insert(seat, target_seat);

        let all_voted = self
            .players
            .iter()
            .filter(|p| p.alive)
            .all(|p| self.votes.contains_key(&p.seat));
        if all_voted {
            self.resolve_voting();
        }
        Ok(())
    }

    fn resolve_voting(&mut self) {
        if self.phase != BunkerPhase::Voting || self.votes.is_empty() {
            return;
        }

        let mut tally: HashMap<u8, u32> = HashMap::new();
        for (&voter, &target) in &self.votes {
            if self.immune_seats.contains(&target) {
                continue;
            }
            let weight = if self.double_vote_seats.contains(&voter) {
                2
            } else {
                1
            };
            *tally.entry(target).or_insert(0) += weight;
        }

        let max_votes = tally.values().copied().max().unwrap_or(0);
        if max_votes == 0 {
            return;
        }

        let mut tied: Vec<u8> = tally
            .iter()
            .filter_map(|(&seat, &count)| if count == max_votes { Some(seat) } else { None })
            .collect();
        tied.sort_unstable();

        let pick_idx = self.rng.next_usize(tied.len());
        let Some(&exiled_seat) = tied.get(pick_idx) else {
            return;
        };

        let current_round = self.round;
        let exiled_name = if let Some(player) = self.player_by_seat_mut(exiled_seat) {
            player.alive = false;
            player.exiled_round = Some(current_round);
            // Reveal exiled player's cards so the table sees who they kicked out.
            for card in player.cards.values_mut() {
                card.revealed = true;
            }
            player.name.clone()
        } else {
            return;
        };

        self.last_exiled = Some(ExileRecord {
            round: self.round,
            seat: exiled_seat,
            name: exiled_name.clone(),
            votes: max_votes,
        });
        self.push_log(
            format!("{exiled_name} was exiled from the bunker ({max_votes} votes)."),
            format!("{exiled_name} изгнан(а) из бункера (голосов: {max_votes})."),
        );

        self.votes.clear();
        self.double_vote_seats.clear();
        self.immune_seats.clear();
        self.revealed_this_round.clear();

        if self.alive_count() <= self.bunker_capacity {
            self.finish_match();
        } else {
            self.round += 1;
            self.phase = BunkerPhase::Reveal;
        }
    }

    fn finish_match(&mut self) {
        self.phase = BunkerPhase::Finished;
        for player in &mut self.players {
            for card in player.cards.values_mut() {
                card.revealed = true;
            }
        }
        let survivors: Vec<&BunkerPlayer> = self.players.iter().filter(|p| p.alive).collect();
        let report = compute_survival_report(self.active_scenario, &survivors);
        self.push_log(
            format!(
                "Bunker sealed! Survival probability: {}% ({})",
                report.probability, report.verdict_title_en
            ),
            format!(
                "Бункер запечатан! Шанс выживания: {}% ({})",
                report.probability, report.verdict_title_ru
            ),
        );
        self.survival_report = Some(report);
    }
}

impl RoomHandler for BunkerRoomHandler {
    fn game_slug(&self) -> &'static str {
        "bunker"
    }

    fn mode_id(&self) -> String {
        self.configured_mode.clone()
    }

    fn min_players(&self) -> usize {
        MIN_PLAYERS
    }

    fn max_players(&self) -> usize {
        MAX_PLAYERS
    }

    fn auto_start_when_full(&self) -> bool {
        false
    }

    fn allow_waiting_actions(&self) -> bool {
        true
    }

    fn on_match_start(&mut self, player_count: usize, player_names: &[String]) {
        let count = player_count.clamp(MIN_PLAYERS, MAX_PLAYERS);
        self.active_scenario = if let Some(s) = find_scenario(&self.configured_mode) {
            s
        } else {
            let idx = self.rng.next_usize(SCENARIOS.len());
            SCENARIOS.get(idx).unwrap_or(&SCENARIOS[0])
        };

        self.bunker_capacity = count.div_ceil(2);
        self.round = 1;
        self.phase = BunkerPhase::Reveal;
        self.revealed_this_round.clear();
        self.votes.clear();
        self.double_vote_seats.clear();
        self.immune_seats.clear();
        self.last_exiled = None;
        self.action_log.clear();
        self.survival_report = None;

        let mut prof_deck: Vec<&TraitCardDef> = PROFESSIONS.iter().collect();
        let mut health_deck: Vec<&TraitCardDef> = HEALTH_CARDS.iter().collect();
        let mut bio_deck: Vec<&TraitCardDef> = BIOLOGY_CARDS.iter().collect();
        let mut hobby_deck: Vec<&TraitCardDef> = HOBBY_CARDS.iter().collect();
        let mut phobia_deck: Vec<&TraitCardDef> = PHOBIA_CARDS.iter().collect();
        let mut luggage_deck: Vec<&TraitCardDef> = LUGGAGE_CARDS.iter().collect();
        let mut fact_deck: Vec<&TraitCardDef> = FACT_CARDS.iter().collect();
        let mut action_deck: Vec<&ActionCardDef> = ACTION_CARDS.iter().collect();

        self.rng.shuffle(&mut prof_deck);
        self.rng.shuffle(&mut health_deck);
        self.rng.shuffle(&mut bio_deck);
        self.rng.shuffle(&mut hobby_deck);
        self.rng.shuffle(&mut phobia_deck);
        self.rng.shuffle(&mut luggage_deck);
        self.rng.shuffle(&mut fact_deck);
        self.rng.shuffle(&mut action_deck);

        let mut dealt = Vec::with_capacity(count);
        for i in 0..count {
            let seat = u8::try_from(i).unwrap_or(0);
            let name = player_names
                .get(i)
                .cloned()
                .unwrap_or_else(|| format!("Survivor {}", i + 1));

            let mut cards = HashMap::with_capacity(CORE_FIELDS.len());
            if let Some(c) = prof_deck.get(i) {
                cards.insert("profession", PlayerTraitCard::from_def(c));
            }
            if let Some(c) = health_deck.get(i) {
                cards.insert("health", PlayerTraitCard::from_def(c));
            }
            if let Some(c) = bio_deck.get(i) {
                cards.insert("biology", PlayerTraitCard::from_def(c));
            }
            if let Some(c) = hobby_deck.get(i) {
                cards.insert("hobby", PlayerTraitCard::from_def(c));
            }
            if let Some(c) = phobia_deck.get(i) {
                cards.insert("phobia", PlayerTraitCard::from_def(c));
            }
            if let Some(c) = luggage_deck.get(i) {
                cards.insert("luggage", PlayerTraitCard::from_def(c));
            }
            if let Some(c) = fact_deck.get(i) {
                cards.insert("fact", PlayerTraitCard::from_def(c));
            }

            let action_def = action_deck.get(i).copied().unwrap_or(&ACTION_CARDS[0]);

            dealt.push(BunkerPlayer {
                seat,
                name,
                alive: true,
                exiled_round: None,
                cards,
                action_card: PlayerActionCard::from_def(action_def),
            });
        }
        self.players = dealt;
        self.push_log(
            format!(
                "Catastrophe: {}. Only {} of {} seats available!",
                self.active_scenario.title_en, self.bunker_capacity, count
            ),
            format!(
                "Катастрофа: {}. В бункере всего {} из {} мест!",
                self.active_scenario.title_ru, self.bunker_capacity, count
            ),
        );
    }

    fn apply_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        let action_type = action
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| "Action must include `type`".to_owned())?;

        match action_type {
            "set_scenario" => {
                if self.phase != BunkerPhase::Waiting {
                    return Err("Scenario can only be changed while waiting".to_owned());
                }
                if seat != 0 {
                    return Err("Only the host can configure the scenario".to_owned());
                }
                let requested = action
                    .get("scenario")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "Missing `scenario` field".to_owned())?;
                if requested != "random" && find_scenario(requested).is_none() {
                    return Err("Unknown catastrophe scenario".to_owned());
                }
                self.configured_mode = requested.to_owned();
                if let Some(s) = find_scenario(requested) {
                    self.active_scenario = s;
                }
                Ok(())
            }
            "reveal_card" => {
                let field = action
                    .get("field")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "Missing `field`".to_owned())?;
                self.handle_reveal_card(seat, field)
            }
            "use_action" => {
                let target_seat = action
                    .get("target_seat")
                    .and_then(Value::as_u64)
                    .and_then(|v| u8::try_from(v).ok());
                let target_field = action.get("target_field").and_then(Value::as_str);
                self.handle_use_action(seat, target_seat, target_field)
            }
            "advance_phase" => {
                if seat != 0 {
                    return Err("Only the host can force phase advance".to_owned());
                }
                if self.phase == BunkerPhase::Reveal {
                    self.phase = BunkerPhase::Voting;
                    self.votes.clear();
                    self.push_log(
                        format!("Host opened Round {} voting.", self.round),
                        format!("Хост открыл голосование {}-го раунда.", self.round),
                    );
                    Ok(())
                } else {
                    Err("Cannot advance from current phase".to_owned())
                }
            }
            "vote" => {
                let target_seat = action
                    .get("target_seat")
                    .and_then(Value::as_u64)
                    .and_then(|v| u8::try_from(v).ok())
                    .ok_or_else(|| "Missing `target_seat`".to_owned())?;
                self.handle_vote(seat, target_seat)
            }
            "finish_voting" => {
                if seat != 0 {
                    return Err("Only the host can close voting early".to_owned());
                }
                if self.phase != BunkerPhase::Voting {
                    return Err("Not in voting phase".to_owned());
                }
                if self.votes.is_empty() {
                    return Err("At least one vote is required before tallying".to_owned());
                }
                self.resolve_voting();
                Ok(())
            }
            _ => Err(format!("Unsupported action type: {action_type}")),
        }
    }

    fn project_state(&self, viewer_seat: Option<u8>) -> Value {
        let is_finished = self.phase == BunkerPhase::Finished;
        let players_json: Vec<Value> = self
            .players
            .iter()
            .map(|p| {
                let is_owner = viewer_seat == Some(p.seat);
                let mut cards_map = serde_json::Map::new();
                for &field in &CORE_FIELDS {
                    if let Some(card) = p.cards.get(field) {
                        if is_finished || is_owner || card.revealed {
                            cards_map.insert(
                                field.to_owned(),
                                json!({
                                    "id": card.id,
                                    "label_en": card.label_en,
                                    "label_ru": card.label_ru,
                                    "revealed": card.revealed,
                                    "hidden": false,
                                }),
                            );
                        } else {
                            cards_map.insert(
                                field.to_owned(),
                                json!({
                                    "revealed": false,
                                    "hidden": true,
                                }),
                            );
                        }
                    }
                }

                let action_json = if is_finished || is_owner || p.action_card.used {
                    json!({
                        "id": p.action_card.id,
                        "effect": p.action_card.effect,
                        "needs_target": p.action_card.needs_target,
                        "needs_field": p.action_card.needs_field,
                        "label_en": p.action_card.label_en,
                        "label_ru": p.action_card.label_ru,
                        "desc_en": p.action_card.desc_en,
                        "desc_ru": p.action_card.desc_ru,
                        "used": p.action_card.used,
                        "hidden": false,
                    })
                } else {
                    json!({
                        "used": false,
                        "hidden": true,
                    })
                };

                json!({
                    "seat": p.seat,
                    "name": p.name,
                    "alive": p.alive,
                    "exiled_round": p.exiled_round,
                    "revealed_this_round": self.revealed_this_round.contains(&p.seat),
                    "has_voted": self.votes.contains_key(&p.seat),
                    "is_immune": self.immune_seats.contains(&p.seat),
                    "has_double_vote": self.double_vote_seats.contains(&p.seat),
                    "cards": Value::Object(cards_map),
                    "action_card": action_json,
                })
            })
            .collect();

        let your_vote = viewer_seat.and_then(|s| self.votes.get(&s).copied());
        let mut voted_seats: Vec<u8> = self.votes.keys().copied().collect();
        voted_seats.sort_unstable();

        let scenarios_catalog: Vec<Value> = SCENARIOS
            .iter()
            .map(|s| {
                json!({
                    "id": s.id,
                    "title_en": s.title_en,
                    "title_ru": s.title_ru,
                })
            })
            .collect();

        json!({
            "phase": self.phase,
            "round": self.round,
            "configured_mode": self.configured_mode,
            "bunker_capacity": self.bunker_capacity,
            "alive_count": self.alive_count(),
            "scenario": if self.phase == BunkerPhase::Waiting && self.configured_mode == "random" {
                Value::Null
            } else {
                json!({
                    "id": self.active_scenario.id,
                    "title_en": self.active_scenario.title_en,
                    "title_ru": self.active_scenario.title_ru,
                    "description_en": self.active_scenario.description_en,
                    "description_ru": self.active_scenario.description_ru,
                    "duration_en": self.active_scenario.duration_en,
                    "duration_ru": self.active_scenario.duration_ru,
                    "bunker_condition_en": self.active_scenario.bunker_condition_en,
                    "bunker_condition_ru": self.active_scenario.bunker_condition_ru,
                })
            },
            "scenarios": scenarios_catalog,
            "players": players_json,
            "voted_seats": voted_seats,
            "your_vote": your_vote,
            "last_exiled": self.last_exiled,
            "action_log": self.action_log,
            "survival_report": self.survival_report,
        })
    }

    fn is_finished(&self) -> bool {
        self.phase == BunkerPhase::Finished
    }

    fn winner_seat(&self) -> Option<u8> {
        None
    }

    fn reset_for_rematch(&mut self) {
        self.phase = BunkerPhase::Waiting;
        self.round = 0;
        self.players.clear();
        self.revealed_this_round.clear();
        self.votes.clear();
        self.double_vote_seats.clear();
        self.immune_seats.clear();
        self.last_exiled = None;
        self.action_log.clear();
        self.survival_report = None;
    }
}

fn field_labels(field: &str) -> (&'static str, &'static str) {
    match field {
        "profession" => ("Profession", "Профессию"),
        "health" => ("Health", "Здоровье"),
        "biology" => ("Biology", "Биологию"),
        "hobby" => ("Hobby", "Хобби"),
        "phobia" => ("Phobia", "Фобию"),
        "luggage" => ("Luggage", "Багаж"),
        "fact" => ("Special Fact", "Особый факт"),
        _ => ("Trait", "Характеристику"),
    }
}

/// Computes the contextual survival report (`0..=100%`) for the surviving bunker crew.
fn compute_survival_report(scenario: &ScenarioDef, survivors: &[&BunkerPlayer]) -> SurvivalReport {
    let mut tag_counts: HashMap<&str, u32> = HashMap::new();
    for player in survivors {
        for card in player.cards.values() {
            for tag in &card.tags {
                *tag_counts.entry(tag.as_str()).or_insert(0) += 1;
            }
        }
    }

    let survivor_scale = u32::try_from(survivors.len().max(2)).unwrap_or(2);
    // Target ~1.5 relevant traits per 2 survivors for full pillar coverage.
    let target_per_pillar = (survivor_scale.div_ceil(2)).max(2);

    let pillar_specs = [
        (
            "medical",
            "Medicine & Health",
            "Медицина и здоровье",
            scenario.weights.medical,
        ),
        (
            "engineering",
            "Engineering & Systems",
            "Инженерия и системы",
            scenario.weights.engineering,
        ),
        ("food", "Food & Water", "Еда и вода", scenario.weights.food),
        (
            "defense",
            "Security & Defense",
            "Оборона и защита",
            scenario.weights.defense,
        ),
        (
            "morale",
            "Morale & Leadership",
            "Мораль и психика",
            scenario.weights.morale,
        ),
    ];

    let mut pillars = Vec::with_capacity(pillar_specs.len());
    let mut weighted_sum: u32 = 0;
    let mut strengths_en = Vec::new();
    let mut strengths_ru = Vec::new();
    let mut vulnerabilities_en = Vec::new();
    let mut vulnerabilities_ru = Vec::new();

    for (tag, label_en, label_ru, weight) in pillar_specs {
        let hits = tag_counts.get(tag).copied().unwrap_or(0);
        // Base 20% for general human adaptability + up to 80% from matching traits.
        let coverage = (hits.saturating_mul(80) / target_per_pillar).min(80);
        let score = (20 + coverage).min(100);
        weighted_sum += score.saturating_mul(weight);

        pillars.push(PillarBreakdown {
            id: tag.to_owned(),
            label_en: label_en.to_owned(),
            label_ru: label_ru.to_owned(),
            score,
            weight,
        });

        if score >= 75 {
            strengths_en.push(format!("{label_en}: well covered ({hits} matching traits)"));
            strengths_ru.push(format!("{label_ru}: надёжно закрыто (совпадений: {hits})"));
        } else if score < 45 && weight >= 15 {
            vulnerabilities_en.push(format!(
                "Critical gap in {label_en} for {}",
                scenario.title_en
            ));
            vulnerabilities_ru.push(format!(
                "Критическая нехватка в направлении «{label_ru}» для сценария «{}»",
                scenario.title_ru
            ));
        }
    }

    let base_score = weighted_sum / 100;

    let bonus_hits = tag_counts.get(scenario.bonus_tag).copied().unwrap_or(0);
    let synergy_bonus = (bonus_hits.saturating_mul(6)).min(18);
    if bonus_hits > 0 {
        strengths_en.push(format!(
            "Scenario specialization ({}): +{synergy_bonus}% survival bonus",
            scenario.title_en
        ));
        strengths_ru.push(format!(
            "Профильные навыки для сценария «{}»: +{synergy_bonus}% к выживанию",
            scenario.title_ru
        ));
    } else {
        vulnerabilities_en.push(format!(
            "No direct specialist traits for {}",
            scenario.title_en
        ));
        vulnerabilities_ru.push(format!(
            "Нет профильных специалистов под условия «{}»",
            scenario.title_ru
        ));
    }

    let minor_hazards = tag_counts.get("hazard").copied().unwrap_or(0);
    let severe_hazards = tag_counts.get("severe_hazard").copied().unwrap_or(0);
    let med_hits = tag_counts.get("medical").copied().unwrap_or(0);
    // Strong medical coverage halves hazard penalties.
    let raw_penalty = minor_hazards
        .saturating_mul(4)
        .saturating_add(severe_hazards.saturating_mul(11));
    let hazard_penalty = if med_hits >= 2 {
        (raw_penalty / 2).min(20)
    } else {
        raw_penalty.min(30)
    };

    if severe_hazards > 0 {
        vulnerabilities_en.push(format!(
            "{severe_hazards} severe health/psychological risk(s) inside the shelter"
        ));
        vulnerabilities_ru.push(format!(
            "В бункере остались серьёзные риски здоровья или психики ({severe_hazards})"
        ));
    } else if minor_hazards >= 3 {
        vulnerabilities_en.push(format!(
            "Accumulated minor complications ({minor_hazards}) strain bunker supplies"
        ));
        vulnerabilities_ru.push(format!(
            "Накопленные осложнения ({minor_hazards}) истощают запасы убежища"
        ));
    }

    if strengths_en.is_empty() {
        strengths_en.push("Balanced generalists ready to improvise under pressure".to_owned());
        strengths_ru.push("Универсальная группа, готовая импровизировать в кризис".to_owned());
    }
    if vulnerabilities_en.is_empty() {
        vulnerabilities_en.push("No major structural weaknesses detected".to_owned());
        vulnerabilities_ru.push("Критичных слабых мест не обнаружено".to_owned());
    }

    let probability = base_score
        .saturating_add(synergy_bonus)
        .saturating_sub(hazard_penalty)
        .clamp(5, 99);

    let (verdict, verdict_title_en, verdict_title_ru, verdict_summary_en, verdict_summary_ru) =
        if probability >= 72 {
            (
                SurvivalVerdict::Thrived,
                "Bunker Thrived",
                "Бункер процветает",
                format!(
                    "Your crew mastered {} and rebuilt a thriving community after {}.",
                    scenario.title_en, scenario.duration_en
                ),
                format!(
                    "Ваша команда справилась с угрозой «{}» и вышла на поверхность спустя {} готовой возродить мир.",
                    scenario.title_ru, scenario.duration_ru
                ),
            )
        } else if probability >= 45 {
            (
                SurvivalVerdict::BarelySurvived,
                "Barely Survived",
                "Выжили на грани",
                format!(
                    "Shortages and tension tested everyone during {}, but the core group endured until the hatch opened.",
                    scenario.title_en
                ),
                format!(
                    "Нехватка ресурсов и конфликты во время сценария «{}» довели всех до предела, но ядро группы дотянуло до открытия люка.",
                    scenario.title_ru
                ),
            )
        } else {
            (
                SurvivalVerdict::BunkerFell,
                "Bunker Fell",
                "Бункер пал",
                format!(
                    "Critical skill gaps proved fatal against {}. The shelter went silent before {} elapsed.",
                    scenario.title_en, scenario.duration_en
                ),
                format!(
                    "Критические пробелы в навыках оказались роковыми против угрозы «{}». Убежище замолчало раньше, чем прошли {}.",
                    scenario.title_ru, scenario.duration_ru
                ),
            )
        };

    SurvivalReport {
        probability,
        verdict,
        verdict_title_en: verdict_title_en.to_owned(),
        verdict_title_ru: verdict_title_ru.to_owned(),
        verdict_summary_en,
        verdict_summary_ru,
        pillars,
        strengths_en,
        strengths_ru,
        vulnerabilities_en,
        vulnerabilities_ru,
        hazard_penalty,
        synergy_bonus,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_names(count: usize) -> Vec<String> {
        (1..=count).map(|i| format!("Player {i}")).collect()
    }

    #[test]
    fn waiting_scenario_configuration_is_host_only() {
        let mut handler = BunkerRoomHandler::new_with_seed("random", 42);
        assert!(handler.allow_waiting_actions());
        assert!(!handler.auto_start_when_full());
        assert_eq!(handler.min_players(), 4);
        assert_eq!(handler.max_players(), 12);

        // Non-host cannot change scenario
        let err = handler.apply_action(
            1,
            &json!({ "type": "set_scenario", "scenario": "nuclear_winter" }),
        );
        assert!(err.is_err());

        // Host can select valid scenario
        let ok = handler.apply_action(
            0,
            &json!({ "type": "set_scenario", "scenario": "orbital_failure" }),
        );
        assert!(ok.is_ok());
        assert_eq!(handler.mode_id(), "orbital_failure");

        // Invalid scenario rejected
        let bad = handler.apply_action(
            0,
            &json!({ "type": "set_scenario", "scenario": "nonexistent" }),
        );
        assert!(bad.is_err());
    }

    #[test]
    fn fog_of_war_masks_opponent_cards_until_finished() {
        let mut handler = BunkerRoomHandler::new_with_seed("nuclear_winter", 7);
        handler.on_match_start(4, &sample_names(4));

        // Seat 0 sees own cards, but seat 1's cards are masked
        let view0 = handler.project_state(Some(0));
        let players = view0
            .get("players")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        assert_eq!(players.len(), 4);

        let p0_prof = &players[0]["cards"]["profession"];
        assert_eq!(p0_prof["hidden"], json!(false));
        assert!(p0_prof.get("label_en").and_then(Value::as_str).is_some());

        let p1_prof = &players[1]["cards"]["profession"];
        assert_eq!(p1_prof["hidden"], json!(true));
        assert!(p1_prof.get("label_en").is_none());
        assert!(p1_prof.get("id").is_none());

        // Spectator sees nobody's hidden cards
        let spec_view = handler.project_state(None);
        let spec_p0 = &spec_view["players"][0]["cards"]["profession"];
        assert_eq!(spec_p0["hidden"], json!(true));
        assert!(spec_p0.get("label_en").is_none());

        // After seat 1 reveals profession, everyone can see it
        assert!(
            handler
                .apply_action(1, &json!({ "type": "reveal_card", "field": "profession" }))
                .is_ok()
        );
        let view0_after = handler.project_state(Some(0));
        let p1_prof_after = &view0_after["players"][1]["cards"]["profession"];
        assert_eq!(p1_prof_after["hidden"], json!(false));
        assert_eq!(p1_prof_after["revealed"], json!(true));
        assert!(
            p1_prof_after
                .get("label_en")
                .and_then(Value::as_str)
                .is_some()
        );
    }

    #[test]
    fn full_game_flow_reveal_vote_exile_finish() {
        let mut handler = BunkerRoomHandler::new_with_seed("zombie_outbreak", 101);
        handler.on_match_start(4, &sample_names(4));
        // Capacity for 4 players = ceil(4 / 2) = 2 -> needs 2 exiles to finish.
        assert_eq!(handler.bunker_capacity, 2);

        // Round 1: all 4 reveal profession
        for seat in 0..4_u8 {
            assert!(
                handler
                    .apply_action(
                        seat,
                        &json!({ "type": "reveal_card", "field": "profession" })
                    )
                    .is_ok()
            );
        }
        assert_eq!(handler.phase, BunkerPhase::Voting);

        // Round 1 voting: exile seat 3
        assert!(
            handler
                .apply_action(0, &json!({ "type": "vote", "target_seat": 3 }))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(1, &json!({ "type": "vote", "target_seat": 3 }))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(2, &json!({ "type": "vote", "target_seat": 3 }))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(3, &json!({ "type": "vote", "target_seat": 0 }))
                .is_ok()
        );

        assert_eq!(handler.alive_count(), 3);
        assert_eq!(handler.phase, BunkerPhase::Reveal);
        assert_eq!(handler.round, 2);

        // Round 2: alive seats 0, 1, 2 reveal health
        for seat in 0..3_u8 {
            assert!(
                handler
                    .apply_action(seat, &json!({ "type": "reveal_card", "field": "health" }))
                    .is_ok()
            );
        }
        assert_eq!(handler.phase, BunkerPhase::Voting);

        // Round 2 voting: exile seat 2 -> alive count drops to 2 == capacity -> Finished!
        assert!(
            handler
                .apply_action(0, &json!({ "type": "vote", "target_seat": 2 }))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(1, &json!({ "type": "vote", "target_seat": 2 }))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(2, &json!({ "type": "vote", "target_seat": 1 }))
                .is_ok()
        );

        assert!(handler.is_finished());
        let final_state = handler.project_state(None);
        assert!(
            final_state
                .get("survival_report")
                .and_then(Value::as_object)
                .is_some()
        );
        let prob = final_state["survival_report"]["probability"]
            .as_u64()
            .unwrap_or(0);
        assert!((5..=99).contains(&prob));
    }

    #[test]
    fn contextual_survival_score_reflects_scenario_pillars() {
        let nuclear = &SCENARIOS[0]; // nuclear_winter (needs radiation, engineering, medical, food)

        let make_player = |seat: u8, tags: &[&str]| BunkerPlayer {
            seat,
            name: format!("P{seat}"),
            alive: true,
            exiled_round: None,
            cards: HashMap::from([(
                "profession",
                PlayerTraitCard {
                    id: "test".to_owned(),
                    label_en: "Test".to_owned(),
                    label_ru: "Тест".to_owned(),
                    tags: tags.iter().map(|t| (*t).to_owned()).collect(),
                    revealed: true,
                },
            )]),
            action_card: PlayerActionCard::from_def(&ACTION_CARDS[0]),
        };

        let strong_a = make_player(0, &["engineering", "radiation", "medical", "food"]);
        let strong_b = make_player(1, &["engineering", "medical", "food", "defense", "morale"]);
        let strong_report = compute_survival_report(nuclear, &[&strong_a, &strong_b]);

        let weak_a = make_player(0, &["severe_hazard", "hazard"]);
        let weak_b = make_player(1, &["severe_hazard", "hazard"]);
        let weak_report = compute_survival_report(nuclear, &[&weak_a, &weak_b]);

        assert!(
            strong_report.probability > weak_report.probability + 40,
            "expected strong crew ({}) to outscore weak crew ({})",
            strong_report.probability,
            weak_report.probability
        );
        assert_eq!(strong_report.verdict, SurvivalVerdict::Thrived);
        assert_eq!(weak_report.verdict, SurvivalVerdict::BunkerFell);
    }
}
