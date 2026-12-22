use std::fmt::Write as _;
use std::path::PathBuf;
use std::sync::Arc;

use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http::header::{CACHE_CONTROL, CONTENT_TYPE, USER_AGENT, VARY};
use http::{HeaderValue, Method, StatusCode};

use crate::modules::og::OgServices;

/// Known social and link-preview crawler User-Agent tokens (matched case-insensitively).
pub const CRAWLER_USER_AGENTS: [&str; 8] = [
    "TelegramBot",
    "Twitterbot",
    "Discordbot",
    "facebookexternalhit",
    "Slackbot",
    "WhatsApp",
    "vkShare",
    "LinkedInBot",
];

/// State passed to [`crawler_meta_middleware`] for dynamic `OpenGraph` HTML injection.
#[derive(Clone)]
pub struct CrawlerMetaState {
    pub static_dir: PathBuf,
    pub public_origin: String,
    pub og: Arc<OgServices>,
}

/// Resolved `OpenGraph` & Twitter Card metadata to inject into `index.html`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OgPageMeta {
    pub title: String,
    pub description: String,
    pub url: String,
    pub image_url: Option<String>,
}

/// Matched SPA route eligible for crawler `OpenGraph` metadata injection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CrawlerRoute<'a> {
    Game(&'a str),
    Profile(&'a str),
    Daily,
    Join(&'a str),
}

/// Returns `true` when `user_agent` belongs to a known social/link-preview crawler.
pub fn is_crawler_user_agent(user_agent: &str) -> bool {
    let lower = user_agent.to_ascii_lowercase();
    CRAWLER_USER_AGENTS
        .iter()
        .any(|token| lower.contains(&token.to_ascii_lowercase()))
}

/// Parses a request path into a supported [`CrawlerRoute`], if eligible for OG meta injection.
pub fn match_crawler_route(path: &str) -> Option<CrawlerRoute<'_>> {
    let trimmed = path.trim_end_matches('/');
    if trimmed == "/daily" {
        return Some(CrawlerRoute::Daily);
    }
    if let Some(slug) = trimmed.strip_prefix("/games/")
        && !slug.is_empty()
        && !slug.contains('/')
    {
        return Some(CrawlerRoute::Game(slug));
    }
    if let Some(username) = trimmed.strip_prefix("/u/")
        && !username.is_empty()
        && !username.contains('/')
    {
        return Some(CrawlerRoute::Profile(username));
    }
    if let Some(code) = trimmed.strip_prefix("/join/")
        && !code.is_empty()
        && !code.contains('/')
    {
        return Some(CrawlerRoute::Join(code));
    }
    None
}

/// Axum middleware wrapping the static SPA service.
///
/// For known social crawlers requesting `/games/{slug}`, `/u/{username}`, `/daily`, or
/// `/join/{code}`, reads `index.html` and injects dynamic `<title>`, `og:*`, and `twitter:*`
/// meta tags. Non-crawler browsers pass through untouched to the pre-compressed static service.
pub async fn crawler_meta_middleware(
    State(state): State<CrawlerMetaState>,
    request: Request,
    next: Next,
) -> Response {
    let method = request.method().clone();
    if method != Method::GET && method != Method::HEAD {
        return next.run(request).await;
    }

    let user_agent = request
        .headers()
        .get(USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();

    if !is_crawler_user_agent(user_agent) {
        return next.run(request).await;
    }

    let path = request.uri().path().to_owned();
    let Some(route) = match_crawler_route(&path) else {
        return next.run(request).await;
    };

    let index_path = state.static_dir.join("index.html");
    let Ok(base_html) = tokio::fs::read_to_string(&index_path).await else {
        return next.run(request).await;
    };

    let meta = resolve_crawler_meta(&state, route).await;
    let rendered_html = inject_og_meta_tags(&base_html, &meta);

    let mut response = if method == Method::HEAD {
        StatusCode::OK.into_response()
    } else {
        (StatusCode::OK, rendered_html).into_response()
    };

    response.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    response
        .headers_mut()
        .insert(VARY, HeaderValue::from_static("User-Agent"));
    response
}

async fn resolve_crawler_meta(state: &CrawlerMetaState, route: CrawlerRoute<'_>) -> OgPageMeta {
    let origin = state.public_origin.trim_end_matches('/');

    match route {
        CrawlerRoute::Game(slug) => match state.og.repo.get_game_card_data(slug).await {
            Ok(Some(game)) => OgPageMeta {
                title: format!("{} — GameHub v2", game.title),
                description: game.description,
                url: format!("{origin}/games/{}", game.slug),
                image_url: Some(format!("{origin}/api/v1/og/game/{}.png", game.slug)),
            },
            Ok(None) | Err(_) => default_meta(origin, &format!("/games/{slug}")),
        },
        CrawlerRoute::Profile(username) => match state.og.repo.get_profile_card_data(username).await
        {
            Ok(Some(profile)) => OgPageMeta {
                title: format!("{} (@{}) — GameHub v2", profile.display_name, profile.username),
                description: format!(
                    "Level {} • {} XP • {}-day Daily streak on GameHub v2",
                    profile.level.max(1),
                    profile.xp.max(0),
                    profile.daily_streak.max(0)
                ),
                url: format!("{origin}/u/{}", profile.username),
                image_url: Some(format!("{origin}/api/v1/og/profile/{}.png", profile.username)),
            },
            Ok(None) | Err(_) => default_meta(origin, &format!("/u/{username}")),
        },
        CrawlerRoute::Daily => OgPageMeta {
            title: "Daily Challenge — GameHub v2".to_owned(),
            description:
                "Play today's deterministic Daily Challenge seed and keep your streak alive on GameHub v2."
                    .to_owned(),
            url: format!("{origin}/daily"),
            image_url: None,
        },
        CrawlerRoute::Join(code) => {
            let safe_code: String = code
                .chars()
                .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_')
                .take(24)
                .collect();
            let display_code = if safe_code.is_empty() {
                "ROOM".to_owned()
            } else {
                safe_code
            };
            OgPageMeta {
                title: format!("Join Room {display_code} — GameHub v2"),
                description: format!(
                    "You've been invited to join multiplayer room {display_code} on GameHub v2."
                ),
                url: format!("{origin}/join/{display_code}"),
                image_url: None,
            }
        }
    }
}

fn default_meta(origin: &str, path: &str) -> OgPageMeta {
    OgPageMeta {
        title: "GameHub v2 — Modern Arcade".to_owned(),
        description:
            "GameHub v2 — Modern Arcade platform with deterministic WASM engines, Daily Challenges, and real-time PvP."
                .to_owned(),
        url: format!("{origin}{path}"),
        image_url: None,
    }
}

/// Injects HTML-escaped `<title>`, `OpenGraph` (`og:*`), and Twitter Card (`twitter:*`) tags into
/// an `index.html` document.
pub fn inject_og_meta_tags(html: &str, meta: &OgPageMeta) -> String {
    let title = escape_html(&meta.title);
    let description = escape_html(&meta.description);
    let url = escape_html(&meta.url);

    let mut og_block = format!(
        concat!(
            "    <meta property=\"og:type\" content=\"website\" />\n",
            "    <meta property=\"og:site_name\" content=\"GameHub v2\" />\n",
            "    <meta property=\"og:title\" content=\"{title}\" />\n",
            "    <meta property=\"og:description\" content=\"{description}\" />\n",
            "    <meta property=\"og:url\" content=\"{url}\" />\n",
            "    <meta name=\"twitter:card\" content=\"summary_large_image\" />\n",
            "    <meta name=\"twitter:title\" content=\"{title}\" />\n",
            "    <meta name=\"twitter:description\" content=\"{description}\" />\n",
        ),
        title = title,
        description = description,
        url = url,
    );

    if let Some(image_url) = &meta.image_url {
        let escaped_img = escape_html(image_url);
        let _ = write!(
            og_block,
            concat!(
                "    <meta property=\"og:image\" content=\"{img}\" />\n",
                "    <meta property=\"og:image:width\" content=\"1200\" />\n",
                "    <meta property=\"og:image:height\" content=\"630\" />\n",
                "    <meta name=\"twitter:image\" content=\"{img}\" />\n",
            ),
            img = escaped_img
        );
    }

    let with_title = replace_or_keep_title(html, &title);

    if let Some(head_close_idx) = find_ascii_case_insensitive(&with_title, "</head>") {
        let mut output = String::with_capacity(with_title.len() + og_block.len() + 64);
        output.push_str(&with_title[..head_close_idx]);
        if !with_title[..head_close_idx].ends_with('\n') {
            output.push('\n');
        }
        output.push_str(&og_block);
        output.push_str(&with_title[head_close_idx..]);
        output
    } else {
        format!("{with_title}\n{og_block}")
    }
}

/// Escapes untrusted text for safe HTML text/attribute interpolation.
pub fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#x27;"),
            c if c.is_control() && c != '\t' && c != '\n' && c != '\r' => {}
            c => out.push(c),
        }
    }
    out
}

fn replace_or_keep_title(html: &str, escaped_title: &str) -> String {
    if let Some(start) = find_ascii_case_insensitive(html, "<title>")
        && let Some(rel_end) = find_ascii_case_insensitive(&html[start..], "</title>")
    {
        let end = start + rel_end + "</title>".len();
        let mut out = String::with_capacity(html.len() + escaped_title.len());
        out.push_str(&html[..start]);
        out.push_str("<title>");
        out.push_str(escaped_title);
        out.push_str("</title>");
        out.push_str(&html[end..]);
        return out;
    }

    if let Some(head_close_idx) = find_ascii_case_insensitive(html, "</head>") {
        let mut out = String::with_capacity(html.len() + escaped_title.len() + 32);
        out.push_str(&html[..head_close_idx]);
        out.push_str("    <title>");
        out.push_str(escaped_title);
        out.push_str("</title>\n");
        out.push_str(&html[head_close_idx..]);
        return out;
    }

    html.to_owned()
}

fn find_ascii_case_insensitive(haystack: &str, needle: &str) -> Option<usize> {
    let haystack_bytes = haystack.as_bytes();
    let needle_bytes = needle.as_bytes();
    if needle_bytes.is_empty() || needle_bytes.len() > haystack_bytes.len() {
        return None;
    }
    haystack_bytes
        .windows(needle_bytes.len())
        .position(|window| window.eq_ignore_ascii_case(needle_bytes))
}
