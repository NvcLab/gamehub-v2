use std::fmt::Write as _;
use std::path::Path;
use std::sync::{Arc, OnceLock};

use chrono::{DateTime, Utc};
use resvg::tiny_skia::{Pixmap, Transform};
use resvg::usvg::{self, fontdb};
use thiserror::Error;

/// Standard `OpenGraph` card width in pixels (`1200x630`).
pub const OG_WIDTH: u32 = 1200;

/// Standard `OpenGraph` card height in pixels (`1200x630`).
pub const OG_HEIGHT: u32 = 630;

/// System font directories checked in priority order for Cyrillic-capable `DejaVu` fonts.
const FONT_DIRS: [&str; 2] = ["/usr/share/fonts/truetype/dejavu", "/app/fonts"];

/// Preferred sans-serif font families with full Latin + Cyrillic coverage.
const PREFERRED_SANS_FAMILIES: [&str; 5] = [
    "DejaVu Sans",
    "Noto Sans",
    "Liberation Sans",
    "Cantarell",
    "Adwaita Sans",
];

/// Preferred monospace font families with full Latin + Cyrillic coverage.
const PREFERRED_MONO_FAMILIES: [&str; 4] = [
    "DejaVu Sans Mono",
    "Noto Sans Mono",
    "Liberation Mono",
    "Adwaita Mono",
];

/// Errors returned while rendering an SVG `OpenGraph` card to PNG bytes.
#[derive(Debug, Error)]
pub enum OgRenderError {
    #[error("failed to parse generated SVG document: {0}")]
    SvgParse(#[from] usvg::Error),

    #[error("failed to allocate 1200x630 RGBA pixmap")]
    PixmapAllocation,

    #[error("failed to encode rendered pixmap as PNG: {0}")]
    PngEncode(String),
}

/// Data required to render a Run `OpenGraph` card (`GET /api/v1/og/run/{run_id}.png`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunOgData {
    pub run_id: uuid::Uuid,
    pub game_slug: String,
    pub game_title: String,
    pub accent: String,
    pub mode_id: String,
    pub mode_title: String,
    pub score: i64,
    pub score_unit: String,
    pub player_name: String,
    pub player_username: String,
    pub is_daily: bool,
    pub created_at: DateTime<Utc>,
}

/// Data required to render a Game `OpenGraph` card (`GET /api/v1/og/game/{slug}.png`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GameOgData {
    pub slug: String,
    pub title: String,
    pub description: String,
    pub category: String,
    pub accent: String,
    pub mode_titles: Vec<String>,
    pub supports_daily: bool,
    pub supports_multiplayer: bool,
}

/// Data required to render a Player Profile `OpenGraph` card (`GET /api/v1/og/profile/{username}.png`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProfileOgData {
    pub username: String,
    pub display_name: String,
    pub level: i32,
    pub xp: i64,
    pub daily_streak: i32,
}

/// Shared `resvg` renderer initialized once with Cyrillic-capable system fonts.
pub struct OgRenderer {
    font_resolver: usvg::FontdbResolver,
    font_faces: usize,
    sans_family: String,
    mono_family: String,
}

static GLOBAL_RENDERER: OnceLock<Arc<OgRenderer>> = OnceLock::new();

impl OgRenderer {
    /// Returns a process-wide shared [`OgRenderer`] instance (fonts loaded once).
    pub fn global() -> Arc<Self> {
        Arc::clone(GLOBAL_RENDERER.get_or_init(|| Arc::new(Self::from_system_fonts())))
    }

    /// Initializes a new [`OgRenderer`] by loading fonts from `/usr/share/fonts/truetype/dejavu`,
    /// `/app/fonts`, and falling back gracefully to system fonts if those directories are absent.
    pub fn from_system_fonts() -> Self {
        let mut db = fontdb::Database::new();

        for dir in FONT_DIRS {
            let path = Path::new(dir);
            if path.is_dir() {
                db.load_fonts_dir(path);
            }
        }

        if db.is_empty() {
            db.load_system_fonts();
        } else {
            // Also ensure fallback system fonts are available if DejaVu only had a subset.
            let has_sans = PREFERRED_SANS_FAMILIES.iter().any(|name| {
                db.faces()
                    .any(|face| face.families.iter().any(|(fam, _)| fam == name))
            });
            if !has_sans {
                db.load_system_fonts();
            }
        }

        let sans_family = resolve_preferred_family(&db, &PREFERRED_SANS_FAMILIES, "DejaVu Sans");
        let mono_family =
            resolve_preferred_family(&db, &PREFERRED_MONO_FAMILIES, sans_family.as_str());

        db.set_sans_serif_family(sans_family.clone());
        db.set_monospace_family(mono_family.clone());

        let font_faces = db.len();
        tracing::info!(
            faces = font_faces,
            sans_family = %sans_family,
            mono_family = %mono_family,
            "initialized resvg OG card font database"
        );

        let font_resolver = usvg::FontdbResolver::new(move || db);

        Self {
            font_resolver,
            font_faces,
            sans_family,
            mono_family,
        }
    }

    /// Returns the number of font faces loaded in the renderer's font database.
    pub const fn loaded_font_faces(&self) -> usize {
        self.font_faces
    }

    /// Renders a 1200x630 PNG `OpenGraph` card for a verified game run.
    pub fn render_run_card(&self, data: &RunOgData) -> Result<Vec<u8>, OgRenderError> {
        let svg = self.build_run_svg(data);
        self.render_svg_to_png(&svg)
    }

    /// Renders a 1200x630 PNG `OpenGraph` card for a game catalog entry.
    pub fn render_game_card(&self, data: &GameOgData) -> Result<Vec<u8>, OgRenderError> {
        let svg = self.build_game_svg(data);
        self.render_svg_to_png(&svg)
    }

    /// Renders a 1200x630 PNG `OpenGraph` card for a player profile.
    pub fn render_profile_card(&self, data: &ProfileOgData) -> Result<Vec<u8>, OgRenderError> {
        let svg = self.build_profile_svg(data);
        self.render_svg_to_png(&svg)
    }

    /// Builds the escaped SVG markup for a run card.
    pub fn build_run_svg(&self, data: &RunOgData) -> String {
        let (accent_primary, accent_soft) = accent_palette(&data.accent);
        let badge_text = if data.is_daily {
            "DAILY CHALLENGE"
        } else {
            "VERIFIED RUN"
        };
        let game_title = escape_xml(&truncate_chars(&data.game_title, 28));
        let mode_title = escape_xml(&truncate_chars(&data.mode_title, 24));
        let score_display = escape_xml(&format_score(data.score, &data.score_unit));
        let player_name = escape_xml(&truncate_chars(&data.player_name, 30));
        let player_handle = escape_xml(&format!("@{}", truncate_chars(&data.player_username, 24)));
        let date_str = escape_xml(&data.created_at.format("%Y-%m-%d").to_string());
        let sans = escape_xml(&self.sans_family);
        let mono = escape_xml(&self.mono_family);

        format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="{OG_WIDTH}" height="{OG_HEIGHT}" viewBox="0 0 {OG_WIDTH} {OG_HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B0F1A"/>
      <stop offset="100%" stop-color="#111827"/>
    </linearGradient>
    <linearGradient id="rail" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="{accent_primary}"/>
      <stop offset="100%" stop-color="{accent_soft}"/>
    </linearGradient>
  </defs>
  <rect width="{OG_WIDTH}" height="{OG_HEIGHT}" fill="url(#bg)"/>
  <rect x="0" y="0" width="18" height="{OG_HEIGHT}" fill="url(#rail)"/>
  <rect x="54" y="46" width="1096" height="538" rx="24" fill="#131B2E" stroke="#243047" stroke-width="2"/>
  <rect x="92" y="88" width="236" height="40" rx="20" fill="{accent_soft}" opacity="0.22"/>
  <text x="114" y="114" fill="{accent_primary}" font-family="{mono}" font-size="18" font-weight="700">{badge_text}</text>
  <text x="348" y="114" fill="#94A3B8" font-family="{mono}" font-size="18">{date_str}</text>
  <text x="92" y="194" fill="#F8FAFC" font-family="{sans}" font-size="56" font-weight="700">{game_title}</text>
  <text x="92" y="242" fill="#94A3B8" font-family="{sans}" font-size="26">Mode: {mode_title}</text>
  <rect x="92" y="280" width="1016" height="156" rx="18" fill="#0B1120" stroke="#1E293B" stroke-width="2"/>
  <text x="128" y="324" fill="#94A3B8" font-family="{mono}" font-size="20" font-weight="700">SCORE</text>
  <text x="128" y="404" fill="{accent_primary}" font-family="{mono}" font-size="72" font-weight="700">{score_display}</text>
  <text x="92" y="494" fill="#F8FAFC" font-family="{sans}" font-size="30" font-weight="700">{player_name}</text>
  <text x="92" y="532" fill="#94A3B8" font-family="{mono}" font-size="22">{player_handle}</text>
  <text x="1108" y="528" text-anchor="end" fill="#E2E8F0" font-family="{sans}" font-size="28" font-weight="700">GameHub v2</text>
</svg>"##
        )
    }

    /// Builds the escaped SVG markup for a game catalog card.
    pub fn build_game_svg(&self, data: &GameOgData) -> String {
        let (accent_primary, accent_soft) = accent_palette(&data.accent);
        let category = escape_xml(&data.category.to_ascii_uppercase());
        let title = escape_xml(&truncate_chars(&data.title, 26));
        let (desc_line1, desc_line2) = split_two_lines(&data.description, 52);
        let desc1 = escape_xml(&desc_line1);
        let desc2 = escape_xml(&desc_line2);
        let modes_summary = if data.mode_titles.is_empty() {
            "Classic Arcade".to_owned()
        } else {
            data.mode_titles
                .iter()
                .take(4)
                .map(|m| truncate_chars(m, 18))
                .collect::<Vec<_>>()
                .join("  •  ")
        };
        let modes_escaped = escape_xml(&truncate_chars(&modes_summary, 64));

        let mut feature_parts: Vec<&str> = Vec::new();
        if data.supports_daily {
            feature_parts.push("DAILY CHALLENGE");
        }
        if data.supports_multiplayer {
            feature_parts.push("MULTIPLAYER");
        }
        if feature_parts.is_empty() {
            feature_parts.push("WASM ARCADE");
        }
        let feature_label = escape_xml(&feature_parts.join("  •  "));
        let sans = escape_xml(&self.sans_family);
        let mono = escape_xml(&self.mono_family);

        format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="{OG_WIDTH}" height="{OG_HEIGHT}" viewBox="0 0 {OG_WIDTH} {OG_HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B0F1A"/>
      <stop offset="100%" stop-color="#111827"/>
    </linearGradient>
    <linearGradient id="rail" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="{accent_primary}"/>
      <stop offset="100%" stop-color="{accent_soft}"/>
    </linearGradient>
  </defs>
  <rect width="{OG_WIDTH}" height="{OG_HEIGHT}" fill="url(#bg)"/>
  <rect x="0" y="0" width="18" height="{OG_HEIGHT}" fill="url(#rail)"/>
  <rect x="54" y="46" width="1096" height="538" rx="24" fill="#131B2E" stroke="#243047" stroke-width="2"/>
  <rect x="92" y="88" width="196" height="40" rx="20" fill="{accent_soft}" opacity="0.22"/>
  <text x="114" y="114" fill="{accent_primary}" font-family="{mono}" font-size="18" font-weight="700">{category}</text>
  <text x="312" y="114" fill="#94A3B8" font-family="{mono}" font-size="18">{feature_label}</text>
  <text x="92" y="218" fill="#F8FAFC" font-family="{sans}" font-size="72" font-weight="700">{title}</text>
  <text x="92" y="288" fill="#CBD5E1" font-family="{sans}" font-size="28">{desc1}</text>
  <text x="92" y="330" fill="#CBD5E1" font-family="{sans}" font-size="28">{desc2}</text>
  <rect x="92" y="382" width="1016" height="86" rx="16" fill="#0B1120" stroke="#1E293B" stroke-width="2"/>
  <text x="122" y="414" fill="#94A3B8" font-family="{mono}" font-size="16" font-weight="700">MODES</text>
  <text x="122" y="448" fill="{accent_primary}" font-family="{sans}" font-size="24" font-weight="700">{modes_escaped}</text>
  <text x="92" y="528" fill="#94A3B8" font-family="{mono}" font-size="22">PLAY INSTANTLY IN BROWSER &amp; TELEGRAM</text>
  <text x="1108" y="528" text-anchor="end" fill="#E2E8F0" font-family="{sans}" font-size="28" font-weight="700">GameHub v2</text>
</svg>"##
        )
    }

    /// Builds the escaped SVG markup for a player profile card.
    pub fn build_profile_svg(&self, data: &ProfileOgData) -> String {
        let (accent_primary, accent_soft) = accent_palette("indigo");
        let display_name = escape_xml(&truncate_chars(&data.display_name, 26));
        let username = escape_xml(&format!("@{}", truncate_chars(&data.username, 24)));
        let level = data.level.max(1);
        let xp_formatted = escape_xml(&format_grouped_i64(data.xp.max(0)));
        let streak = data.daily_streak.max(0);
        let streak_label = if streak == 1 { "1 day" } else { "days" };
        let streak_display = if streak == 1 {
            "1 day".to_owned()
        } else {
            format!("{streak} {streak_label}")
        };
        let streak_escaped = escape_xml(&streak_display);
        let sans = escape_xml(&self.sans_family);
        let mono = escape_xml(&self.mono_family);

        format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="{OG_WIDTH}" height="{OG_HEIGHT}" viewBox="0 0 {OG_WIDTH} {OG_HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B0F1A"/>
      <stop offset="100%" stop-color="#111827"/>
    </linearGradient>
    <linearGradient id="rail" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="{accent_primary}"/>
      <stop offset="100%" stop-color="{accent_soft}"/>
    </linearGradient>
  </defs>
  <rect width="{OG_WIDTH}" height="{OG_HEIGHT}" fill="url(#bg)"/>
  <rect x="0" y="0" width="18" height="{OG_HEIGHT}" fill="url(#rail)"/>
  <rect x="54" y="46" width="1096" height="538" rx="24" fill="#131B2E" stroke="#243047" stroke-width="2"/>
  <rect x="92" y="88" width="218" height="40" rx="20" fill="{accent_soft}" opacity="0.24"/>
  <text x="114" y="114" fill="{accent_primary}" font-family="{mono}" font-size="18" font-weight="700">PLAYER PROFILE</text>
  <text x="92" y="206" fill="#F8FAFC" font-family="{sans}" font-size="60" font-weight="700">{display_name}</text>
  <text x="92" y="254" fill="#94A3B8" font-family="{mono}" font-size="26">{username}</text>
  <rect x="92" y="304" width="318" height="148" rx="18" fill="#0B1120" stroke="#1E293B" stroke-width="2"/>
  <text x="122" y="346" fill="#94A3B8" font-family="{mono}" font-size="18" font-weight="700">LEVEL</text>
  <text x="122" y="418" fill="{accent_primary}" font-family="{mono}" font-size="56" font-weight="700">{level}</text>
  <rect x="441" y="304" width="318" height="148" rx="18" fill="#0B1120" stroke="#1E293B" stroke-width="2"/>
  <text x="471" y="346" fill="#94A3B8" font-family="{mono}" font-size="18" font-weight="700">TOTAL XP</text>
  <text x="471" y="418" fill="#10B981" font-family="{mono}" font-size="48" font-weight="700">{xp_formatted}</text>
  <rect x="790" y="304" width="318" height="148" rx="18" fill="#0B1120" stroke="#1E293B" stroke-width="2"/>
  <text x="820" y="346" fill="#94A3B8" font-family="{mono}" font-size="18" font-weight="700">DAILY STREAK</text>
  <text x="820" y="418" fill="#F59E0B" font-family="{mono}" font-size="48" font-weight="700">{streak_escaped}</text>
  <text x="92" y="528" fill="#94A3B8" font-family="{mono}" font-size="22">MODERN ARCADE PLATFORM</text>
  <text x="1108" y="528" text-anchor="end" fill="#E2E8F0" font-family="{sans}" font-size="28" font-weight="700">GameHub v2</text>
</svg>"##
        )
    }

    /// Rasterizes an SVG string into a `1200x630` PNG image byte buffer.
    pub fn render_svg_to_png(&self, svg: &str) -> Result<Vec<u8>, OgRenderError> {
        let opt = usvg::Options {
            font_family: self.sans_family.clone(),
            ..usvg::Options::default()
        };
        let resolvers = usvg::Resolvers {
            font: &self.font_resolver,
            ..usvg::Resolvers::default()
        };

        let tree = usvg::Tree::from_str(svg, &opt, &resolvers)?;
        let mut pixmap = Pixmap::new(OG_WIDTH, OG_HEIGHT).ok_or(OgRenderError::PixmapAllocation)?;
        resvg::render(&tree, Transform::default(), &mut pixmap.as_mut());
        pixmap
            .encode_png()
            .map_err(|err| OgRenderError::PngEncode(err.to_string()))
    }
}

/// Escapes untrusted text for safe XML/SVG interpolation and strips illegal XML 1.0 control bytes.
pub fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c.is_control() && c != '\t' && c != '\n' && c != '\r' => {}
            c => out.push(c),
        }
    }
    out
}

/// Truncates a string to at most `max_chars` Unicode scalar values, appending `…` when trimmed.
pub fn truncate_chars(input: &str, max_chars: usize) -> String {
    let trimmed = input.trim();
    let count = trimmed.chars().count();
    if count <= max_chars || max_chars == 0 {
        return trimmed.to_owned();
    }
    let keep = max_chars.saturating_sub(1);
    let mut out: String = trimmed.chars().take(keep).collect();
    out.push('…');
    out
}

fn split_two_lines(input: &str, max_per_line: usize) -> (String, String) {
    let clean = input.trim();
    if clean.chars().count() <= max_per_line {
        return (clean.to_owned(), String::new());
    }

    let mut line1 = String::new();
    let mut line2 = String::new();
    let mut on_second = false;

    for word in clean.split_whitespace() {
        if !on_second {
            let candidate_len = if line1.is_empty() {
                word.chars().count()
            } else {
                line1.chars().count() + 1 + word.chars().count()
            };
            if candidate_len <= max_per_line || line1.is_empty() {
                if !line1.is_empty() {
                    line1.push(' ');
                }
                line1.push_str(word);
                continue;
            }
            on_second = true;
        }
        if !line2.is_empty() {
            line2.push(' ');
        }
        line2.push_str(word);
    }

    (
        truncate_chars(&line1, max_per_line),
        truncate_chars(&line2, max_per_line),
    )
}

fn format_score(score: i64, score_unit: &str) -> String {
    match score_unit {
        "time_ms" => {
            let abs_ms = score.unsigned_abs();
            let secs = abs_ms / 1000;
            let millis = abs_ms % 1000;
            let mins = secs / 60;
            let rem_secs = secs % 60;
            if mins > 0 {
                format!("{mins}:{rem_secs:02}.{millis:03}")
            } else {
                format!("{rem_secs}.{millis:03}s")
            }
        }
        "coins" => format!("{} coins", format_grouped_i64(score)),
        "elements" => format!("{} elements", format_grouped_i64(score)),
        "rating" => format!("{} rating", format_grouped_i64(score)),
        _ => format!("{} pts", format_grouped_i64(score)),
    }
}

fn format_grouped_i64(value: i64) -> String {
    let negative = value < 0;
    let digits = value.unsigned_abs().to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3 + usize::from(negative));
    if negative {
        out.push('-');
    }
    let len = digits.len();
    for (idx, ch) in digits.chars().enumerate() {
        if idx > 0 && (len - idx).is_multiple_of(3) {
            out.push(',');
        }
        let _ = write!(out, "{ch}");
    }
    out
}

fn accent_palette(accent: &str) -> (&'static str, &'static str) {
    match accent.to_ascii_lowercase().as_str() {
        "amber" => ("#F59E0B", "#D97706"),
        "violet" => ("#8B5CF6", "#7C3AED"),
        "indigo" => ("#6366F1", "#4F46E5"),
        "rose" => ("#F43F5E", "#E11D48"),
        "cyan" => ("#06B6D4", "#0891B2"),
        "orange" => ("#F97316", "#EA580C"),
        "sky" => ("#38BDF8", "#0284C7"),
        _ => ("#10B981", "#059669"),
    }
}

fn resolve_preferred_family(db: &fontdb::Database, preferred: &[&str], fallback: &str) -> String {
    for candidate in preferred {
        if db
            .faces()
            .any(|face| face.families.iter().any(|(fam, _)| fam == candidate))
        {
            return (*candidate).to_owned();
        }
    }

    db.faces()
        .find_map(|face| face.families.first().map(|(fam, _)| fam.clone()))
        .unwrap_or_else(|| fallback.to_owned())
}
