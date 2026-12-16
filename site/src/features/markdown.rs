//! Lekha markdown → HTML. Port of `renderLekhaMarkdownToHtml`
//! (`app/src/lib/carta_markdown/markdown.ts` and its `lipi`, `shloka`, `lipi_shloka`, `video`
//! and `code` modules), in the same order:
//!
//! 1. normalize line endings, drop dangerous tags from the source;
//! 2. expand `<lipi-shloka>` into `<shloka>` + `<lipi>`;
//! 3. transliterate: the whole document (auto mode, `<lipi>` wrappers dropped) or each `<lipi>` span;
//! 4. expand `<shloka>` verses (outside fenced code) into `<br/>` lines;
//! 5. expand `@[youtube](…)` / `@[vimeo](…)` embeds;
//! 6. GFM → HTML with raw HTML kept and fenced code highlighted in Shiki's dual-theme markup
//!    (github-light / github-dark, styled by `styles/shiki-theme.css`);
//! 7. strip stray `<lipi>` / `<shloka>` tags and sanitize (DOMPurify policy → ammonia).

use std::collections::HashSet;
use std::fmt::{self, Write as _};
use std::sync::LazyLock;

use comrak::options::Plugins;
use giallo::{HighlightOptions, Registry, ThemeVariant};
use regex::{Captures, Regex};

use crate::lipi::{BASE_SCRIPT, transliterate_custom};

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).expect("valid regex")
}

// ---------- 1. source cleanup (`removeDangerousTagsFromMarkdownSource`) ----------

static SCRIPT_BLOCK: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*script\b[^>]*>[\s\S]*?<\s*/\s*script\s*>"));
static STYLE_BLOCK: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*style\b[^>]*>[\s\S]*?<\s*/\s*style\s*>"));
static NOSCRIPT_BLOCK: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)<\s*noscript\b[^>]*>[\s\S]*?<\s*/\s*noscript\s*>"));
/// `<(iframe|object|embed|link|meta|base)>…</\1>`: no backreferences in `regex`, one per tag.
static PAIRED_EMBEDS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    ["iframe", "object", "embed", "link", "meta", "base"]
        .iter()
        .map(|tag| re(&format!(r"(?i)<\s*{tag}\b[^>]*>[\s\S]*?<\s*/\s*{tag}\s*>")))
        .collect()
});
static SINGLE_EMBED: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)<\s*(iframe|object|embed|link|meta|base)\b[^>]*/?>"));
static CLOSING_EMBED: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*/\s*(iframe|object|embed)\s*>"));
static JS_LINK: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\]\(\s*javascript:"));
static DATA_LINK: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\]\(\s*data:"));

pub fn remove_dangerous_tags_from_markdown_source(md: &str) -> String {
    let mut out = SCRIPT_BLOCK.replace_all(md, "").into_owned();
    out = STYLE_BLOCK.replace_all(&out, "").into_owned();
    out = NOSCRIPT_BLOCK.replace_all(&out, "").into_owned();
    // JS applies the paired pattern as one alternation, leftmost match first.
    out = replace_leftmost_any(&out, &PAIRED_EMBEDS);
    out = SINGLE_EMBED.replace_all(&out, "").into_owned();
    out = CLOSING_EMBED.replace_all(&out, "").into_owned();
    out = JS_LINK.replace_all(&out, "](").into_owned();
    DATA_LINK.replace_all(&out, "](").into_owned()
}

/// Removes matches of any pattern, scanning left to right like one JS alternation regex.
fn replace_leftmost_any(text: &str, patterns: &[Regex]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut pos = 0;
    while pos <= text.len() {
        let next = patterns
            .iter()
            .filter_map(|p| p.find_at(text, pos))
            .min_by_key(|m| (m.start(), std::cmp::Reverse(m.end())));
        let Some(m) = next else { break };
        out.push_str(&text[pos..m.start()]);
        if m.end() == m.start() {
            break;
        }
        pos = m.end();
    }
    out.push_str(&text[pos.min(text.len())..]);
    out
}

// ---------- 2. `<lipi-shloka>` ----------

static LIPI_SHLOKA_OPEN: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*lipi-shloka\b[^>]*>"));
static LIPI_SHLOKA_CLOSE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*/\s*lipi-shloka\s*>"));

pub fn expand_lipi_shloka_compound_tags(md: &str) -> String {
    let opened = LIPI_SHLOKA_OPEN.replace_all(md, "<shloka>\n<lipi>");
    LIPI_SHLOKA_CLOSE.replace_all(&opened, "</lipi>\n</shloka>").into_owned()
}

// ---------- 3. `<lipi>` ----------

static LIPI_TAG: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*lipi\b[^>]*>([\s\S]*?)</\s*lipi\s*>"));
/// `<\s*lipi(?![\w-])[^>]*>`: the lookahead is checked on the captured rest.
static LIPI_OPEN_CANDIDATE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*lipi([^>]*)>"));
static LIPI_CLOSE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)</\s*lipi\s*>"));
static LIPI_BLOCK_HINT: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\n\s*\n|<\s*shloka\b"));
static LIPI_HTML_OPEN: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*lipi\b[^>]*\s*/?>"));

pub const LIPI_SPAN_CLASS: &str = "site_lipi_text_md";

fn wrap_lipi_html(text: &str) -> String {
    if LIPI_BLOCK_HINT.is_match(text) {
        format!(r#"<div class="{LIPI_SPAN_CLASS}">{text}</div>"#)
    } else {
        format!(r#"<span class="{LIPI_SPAN_CLASS}">{text}</span>"#)
    }
}

/// Drops `<lipi>` / `</lipi>` (not `<lipi-shloka>`) from markdown source.
pub fn strip_lipi_tags_from_markdown(md: &str) -> String {
    let opened = LIPI_OPEN_CANDIDATE.replace_all(md, |caps: &Captures| {
        let rest = &caps[1];
        let blocked = rest.chars().next().is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '-');
        if blocked { caps[0].to_owned() } else { String::new() }
    });
    LIPI_CLOSE.replace_all(&opened, "").into_owned()
}

pub fn transliterate_whole_markdown(md: &str, script: &str) -> String {
    let stripped = strip_lipi_tags_from_markdown(md);
    transliterate_custom(&stripped, BASE_SCRIPT, script).into_owned()
}

pub fn transliterate_lipi_spans_in_markdown(md: &str, script: &str) -> String {
    if !LIPI_TAG.is_match(md) {
        return md.to_owned();
    }
    LIPI_TAG
        .replace_all(md, |caps: &Captures| wrap_lipi_html(&transliterate_custom(&caps[1], BASE_SCRIPT, script)))
        .into_owned()
}

pub fn strip_lipi_tags_from_html(html: &str) -> String {
    let opened = LIPI_HTML_OPEN.replace_all(html, "");
    LIPI_CLOSE.replace_all(&opened, "").into_owned()
}

// ---------- 4. `<shloka>` ----------

static FENCE: LazyLock<Regex> = LazyLock::new(|| re(r"```[\s\S]*?```"));
static SHLOKA_TAG: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*shloka\b[^>]*>([\s\S]*?)</\s*shloka\s*>"));
static SHLOKA_STRAY: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)<\s*shloka\b[^>]*\s*/?>"));
static SHLOKA_CLOSE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)</\s*shloka\s*>"));

fn expand_shloka_in_plain(md: &str) -> String {
    SHLOKA_TAG
        .replace_all(md, |caps: &Captures| {
            let normalized = caps[1].replace("\r\n", "\n");
            let core = normalized.trim_matches('\n');
            if core.is_empty() { String::new() } else { core.split('\n').collect::<Vec<_>>().join("<br/>\n") }
        })
        .into_owned()
}

/// Expands `<shloka>` blocks outside ``` fences.
pub fn expand_shloka_spans_in_markdown(md: &str) -> String {
    let mut out = String::with_capacity(md.len());
    let mut last = 0;
    for fence in FENCE.find_iter(md) {
        out.push_str(&expand_shloka_in_plain(&md[last..fence.start()]));
        out.push_str(fence.as_str());
        last = fence.end();
    }
    out.push_str(&expand_shloka_in_plain(&md[last..]));
    out
}

pub fn strip_shloka_tags_from_html(html: &str) -> String {
    let mut out = html.to_owned();
    loop {
        let next = SHLOKA_TAG.replace_all(&out, "$1").into_owned();
        if next == out {
            break;
        }
        out = next;
    }
    let out = SHLOKA_STRAY.replace_all(&out, "");
    SHLOKA_CLOSE.replace_all(&out, "").into_owned()
}

// ---------- 5. video embeds (`cartaVideoEmbeds.ts`) ----------

static FENCE_LINE: LazyLock<Regex> = LazyLock::new(|| re(r"^\s*```"));
static YOUTUBE_EMBED: LazyLock<Regex> = LazyLock::new(|| re(r"@\[youtube\]\(([^)]+)\)"));
static VIMEO_EMBED: LazyLock<Regex> = LazyLock::new(|| re(r"@\[vimeo\]\(([^)]+)\)"));
static YOUTUBE_ID: LazyLock<Regex> =
    LazyLock::new(|| re(r"^.*((youtu.be/)|(v/)|(/u/\w/)|(embed/)|(watch\?))\??v?=?([^#&?]*).*"));
static VIMEO_ID: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?:https?:)?//(?:www\.|player\.)?vimeo.com/(?:channels/(?:\w+/)?|groups/[^/]*/videos/|album/\d+/video/|video/|)(\d+)")
});
static T_MINUTES_SECONDS: LazyLock<Regex> = LazyLock::new(|| re(r"^(?:(\d+)m)?(\d+)s$"));
static T_SECONDS: LazyLock<Regex> = LazyLock::new(|| re(r"^(\d+)$"));

pub fn expand_video_embeds_in_markdown(md: &str) -> String {
    let mut in_fence = false;
    md.split('\n')
        .map(|line| {
            if FENCE_LINE.is_match(line) {
                in_fence = !in_fence;
                return line.to_owned();
            }
            if in_fence {
                return line.to_owned();
            }
            let line = YOUTUBE_EMBED.replace_all(line, |c: &Captures| format!("\n\n{}\n\n", youtube_block(&c[1])));
            VIMEO_EMBED
                .replace_all(&line, |c: &Captures| format!("\n\n{}\n\n", vimeo_block(&c[1])))
                .into_owned()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn youtube_id(raw: &str) -> String {
    YOUTUBE_ID
        .captures(raw)
        .and_then(|c| c.get(7))
        .map(|m| m.as_str())
        .filter(|id| id.chars().count() == 11)
        .unwrap_or(raw)
        .to_owned()
}

/// `new URL(url).searchParams` for absolute http(s) URLs, in order.
fn search_params(raw: &str) -> Vec<(String, String)> {
    if !(raw.starts_with("http://") || raw.starts_with("https://")) {
        return Vec::new();
    }
    url::Url::parse(raw).map(|u| u.query_pairs().into_owned().collect()).unwrap_or_default()
}

fn set_param(params: &mut Vec<(String, String)>, key: &str, value: String) {
    if let Some(slot) = params.iter_mut().find(|(k, _)| k == key) {
        slot.1 = value;
        params.retain({
            let mut seen = false;
            move |(k, _)| {
                if k != key {
                    return true;
                }
                let keep = !seen;
                seen = true;
                keep
            }
        });
    } else {
        params.push((key.to_owned(), value));
    }
}

fn youtube_block(raw: &str) -> String {
    let id = youtube_id(raw.trim());
    // `Map` semantics: the last value of a repeated key wins, first position kept.
    let mut params: Vec<(String, String)> = Vec::new();
    for (k, v) in search_params(raw) {
        set_param(&mut params, &k, v);
    }
    if let Some(t) = params.iter().find(|(k, _)| k == "t").map(|(_, v)| v.clone()) {
        if let Some(c) = T_MINUTES_SECONDS.captures(&t) {
            let minutes: u64 = c.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
            let seconds: u64 = c.get(2).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
            set_param(&mut params, "start", (minutes * 60 + seconds).to_string());
        } else if let Some(c) = T_SECONDS.captures(&t) {
            set_param(&mut params, "start", c[1].to_owned());
        }
    }
    params.retain(|(k, _)| !matches!(k.as_str(), "t" | "v" | "feature" | "origin"));
    let query = url::form_urlencoded::Serializer::new(String::new()).extend_pairs(&params).finish();
    let src = format!(
        "https://www.youtube.com/embed/{id}{}",
        if query.is_empty() { String::new() } else { format!("?{query}") }
    );
    video_iframe_block(&src)
}

fn vimeo_block(raw: &str) -> String {
    let trimmed = raw.trim();
    let id = VIMEO_ID.captures(trimmed).and_then(|c| c.get(1)).map_or(trimmed, |m| m.as_str());
    video_iframe_block(&format!("https://player.vimeo.com/video/{id}"))
}

fn video_iframe_block(src: &str) -> String {
    let allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
    format!(
        r#"<div class="video-container center"><iframe src="{src}" width="640" height="360" allowfullscreen frameborder="0" allow="{allow}"></iframe></div>"#
    )
}

// ---------- 6. GFM + Shiki-format highlighting ----------

/// Languages bundled with the lekha highlighter (`LEKHA_SHIKI_LANGS`); others fall back to markdown.
const SHIKI_LANGS: &[&str] = &[
    "astro", "bash", "bat", "c", "cpp", "csharp", "css", "diff", "dockerfile", "go", "graphql", "html", "ini",
    "java", "javascript", "json", "jsonc", "jsx", "kotlin", "lua", "markdown", "mdx", "php", "powershell",
    "python", "ruby", "rust", "scss", "shellsession", "shellscript", "sql", "svelte", "swift", "toml", "tsx",
    "typescript", "vue", "xml", "yaml", "zig",
];

/// Common aliases Shiki resolves for the bundled languages.
fn resolve_lang(lang: &str) -> &'static str {
    let lower = lang.to_lowercase();
    let alias = match lower.as_str() {
        "js" | "cjs" | "mjs" => "javascript",
        "ts" | "cts" | "mts" => "typescript",
        "sh" | "shell" | "zsh" => "shellscript",
        "console" => "shellsession",
        "py" => "python",
        "rb" => "ruby",
        "rs" => "rust",
        "md" => "markdown",
        "yml" => "yaml",
        "c++" => "cpp",
        "c#" | "cs" => "csharp",
        "batch" | "cmd" => "bat",
        "gql" => "graphql",
        "kt" | "kts" => "kotlin",
        "ps" | "ps1" => "powershell",
        "properties" => "ini",
        "docker" => "dockerfile",
        other => other,
    };
    SHIKI_LANGS.iter().find(|l| **l == alias).copied().unwrap_or("markdown")
}

static HIGHLIGHTER: LazyLock<Option<Registry>> = LazyLock::new(|| {
    let mut registry = Registry::builtin().ok()?;
    registry.link_grammars();
    Some(registry)
});

const LIGHT_THEME: &str = "github-light";
const DARK_THEME: &str = "github-dark";

fn escape_html(text: &str, out: &mut dyn fmt::Write) -> fmt::Result {
    for ch in text.chars() {
        match ch {
            '&' => out.write_str("&#x26;")?,
            '<' => out.write_str("&#x3C;")?,
            c => out.write_char(c)?,
        }
    }
    Ok(())
}

fn font_style_css(prefix: &str, style: giallo::FontStyle, out: &mut String) {
    if style.contains(giallo::FontStyle::ITALIC) {
        let _ = write!(out, ";{prefix}font-style:italic");
    }
    if style.contains(giallo::FontStyle::BOLD) {
        let _ = write!(out, ";{prefix}font-weight:bold");
    }
    let underline = style.contains(giallo::FontStyle::UNDERLINE);
    let strike = style.contains(giallo::FontStyle::STRIKETHROUGH);
    if underline || strike {
        let value = match (underline, strike) {
            (true, true) => "underline line-through",
            (true, false) => "underline",
            _ => "line-through",
        };
        let _ = write!(out, ";{prefix}text-decoration:{value}");
    }
}

/// Shiki `codeToHast` dual-theme markup for one fenced block (text escaped like hast: `&` and `<`).
fn shiki_html(code: &str, lang: &str) -> Option<String> {
    let registry = HIGHLIGHTER.as_ref()?;
    let options = HighlightOptions::new(resolve_lang(lang), ThemeVariant::Dual { light: LIGHT_THEME, dark: DARK_THEME })
        .fallback_to_plain(true);
    let code = code.strip_suffix('\n').unwrap_or(code);
    let highlighted = registry.highlight(code, &options).ok()?;
    let ThemeVariant::Dual { light, dark } = highlighted.theme else {
        return None;
    };
    let mut out = String::new();
    let _ = write!(
        out,
        r#"<pre class="shiki shiki-themes {LIGHT_THEME} {DARK_THEME}" style="background-color:{};--shiki-dark-bg:{};color:{};--shiki-dark:{}" tabindex="0"><code>"#,
        light.default_style.background.as_hex(),
        dark.default_style.background.as_hex(),
        light.default_style.foreground.as_hex(),
        dark.default_style.foreground.as_hex(),
    );
    for (i, line) in highlighted.tokens.iter().enumerate() {
        if i > 0 {
            out.push('\n');
        }
        out.push_str(r#"<span class="line">"#);
        for token in line {
            let (l, d) = match token.style {
                ThemeVariant::Dual { light, dark } => (light, dark),
                ThemeVariant::Single(s) => (s, s),
            };
            let mut style = format!("color:{};--shiki-dark:{}", l.foreground.as_hex(), d.foreground.as_hex());
            font_style_css("", l.font_style, &mut style);
            font_style_css("--shiki-dark-", d.font_style, &mut style);
            let _ = write!(out, r#"<span style="{style}">"#);
            let _ = escape_html(&token.text, &mut out);
            out.push_str("</span>");
        }
        out.push_str("</span>");
    }
    out.push_str("</code></pre>");
    Some(out)
}

fn comrak_options() -> comrak::Options<'static> {
    let mut options = comrak::Options::default();
    options.extension.strikethrough = true;
    options.extension.table = true;
    options.extension.autolink = true;
    options.extension.tasklist = true;
    options.extension.footnotes = true;
    options.render.r#unsafe = true;
    options
}

/// Fenced blocks with a language become Shiki markup; others stay `<pre><code>`.
fn render_gfm(md: &str) -> String {
    let arena = comrak::Arena::new();
    let options = comrak_options();
    let root = comrak::parse_document(&arena, md, &options);
    for node in root.descendants() {
        let mut data = node.data_mut();
        let replacement = if let comrak::nodes::NodeValue::CodeBlock(block) = &data.value
            && block.fenced
        {
            let lang = block.info.split_whitespace().next().unwrap_or("");
            if lang.is_empty() { None } else { shiki_html(&block.literal, lang) }
        } else {
            None
        };
        if let Some(html) = replacement {
            data.value = comrak::nodes::NodeValue::HtmlBlock(comrak::nodes::NodeHtmlBlock::new(format!("{html}\n")));
        }
    }
    let mut html = String::new();
    let plugins = Plugins::default();
    comrak::format_html_with_plugins(root, &options, &mut html, &plugins).expect("format html");
    html
}

// ---------- 7. sanitize (DOMPurify `PREVIEW_HTML_PURIFY`) ----------

static SANITIZER: LazyLock<ammonia::Builder<'static>> = LazyLock::new(|| {
    let mut builder = ammonia::Builder::default();
    let extra_tags: HashSet<&str> = [
        "lipi", "iframe", "u", "div", "span", "input", "pre", "code", "section", "figure", "figcaption", "mark",
        "details", "summary", "sup", "sub", "small", "abbr", "kbd", "s", "del", "ins", "hr", "br",
    ]
    .into_iter()
    .collect();
    builder.add_tags(extra_tags);
    builder.add_generic_attributes(["style", "class", "title", "id", "dir", "lang", "tabindex", "align"]);
    builder.add_tag_attributes("a", ["href", "target", "rel"]);
    builder.add_tag_attributes("img", ["src", "alt", "width", "height", "loading", "title"]);
    builder.add_tag_attributes("iframe", [
        "src",
        "width",
        "height",
        "frameborder",
        "allow",
        "allowfullscreen",
        "loading",
        "referrerpolicy",
    ]);
    builder.add_tag_attributes("td", ["colspan", "rowspan"]);
    builder.add_tag_attributes("th", ["colspan", "rowspan"]);
    builder.add_tag_attributes("input", ["type", "checked", "disabled"]);
    builder.add_tag_attributes("ol", ["start"]);
    builder.link_rel(None);
    builder
});

pub fn sanitize_rendered_html(html: &str) -> String {
    SANITIZER.clean(html).to_string()
}

/// `renderLekhaMarkdownToHtml(markdown, { script, autoTransliterateContent })`.
pub fn render_lekha_markdown_to_html(markdown: &str, script: &str, auto_transliterate_content: bool) -> String {
    let normalized = markdown.replace("\r\n", "\n");
    let md = remove_dangerous_tags_from_markdown_source(&normalized);
    let after_lipi_shloka = expand_lipi_shloka_compound_tags(&md);
    let after_lipi = if auto_transliterate_content {
        transliterate_whole_markdown(&after_lipi_shloka, script)
    } else {
        transliterate_lipi_spans_in_markdown(&after_lipi_shloka, script)
    };
    let with_shloka = expand_shloka_spans_in_markdown(&after_lipi);
    let with_videos = expand_video_embeds_in_markdown(&with_shloka);
    let raw_html = render_gfm(&with_videos);
    let after_custom_tags = strip_shloka_tags_from_html(&strip_lipi_tags_from_html(&raw_html));
    sanitize_rendered_html(&after_custom_tags)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_cleanup() {
        let md = "a<script>x</script>b<iframe src=x></iframe>c<link rel=x>[l](javascript:alert(1))";
        assert_eq!(remove_dangerous_tags_from_markdown_source(md), "abc[l](alert(1))");
    }

    #[test]
    fn lipi_shloka_expands() {
        assert_eq!(expand_lipi_shloka_compound_tags("<lipi-shloka>x</lipi-shloka>"), "<shloka>\n<lipi>x</lipi>\n</shloka>");
    }

    #[test]
    fn lipi_spans_transliterate_and_wrap() {
        let out = transliterate_lipi_spans_in_markdown("a <lipi>राम</lipi> b", "Telugu");
        assert_eq!(out, r#"a <span class="site_lipi_text_md">రామ</span> b"#);
        let block = transliterate_lipi_spans_in_markdown("<lipi>राम\n\nसीता</lipi>", "Devanagari");
        assert!(block.starts_with(r#"<div class="site_lipi_text_md">"#));
    }

    #[test]
    fn strip_lipi_keeps_lipi_shloka() {
        assert_eq!(strip_lipi_tags_from_markdown("<lipi>a</lipi><lipi-shloka>"), "a<lipi-shloka>");
        assert_eq!(strip_lipi_tags_from_markdown("<LIPI class=x>a</ lipi >"), "a");
    }

    #[test]
    fn shloka_expands_outside_fences() {
        let md = "<shloka>\nline one\nline two\n</shloka>\n```\n<shloka>\nkeep\n</shloka>\n```";
        let out = expand_shloka_spans_in_markdown(md);
        assert!(out.starts_with("line one<br/>\nline two\n```"));
        assert!(out.contains("<shloka>\nkeep\n</shloka>"));
        assert_eq!(expand_shloka_spans_in_markdown("<shloka>\n\n</shloka>"), "");
    }

    #[test]
    fn video_embeds() {
        let out = expand_video_embeds_in_markdown("@[youtube](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m5s)");
        assert!(out.contains(r#"src="https://www.youtube.com/embed/dQw4w9WgXcQ?start=65""#), "{out}");
        let vimeo = expand_video_embeds_in_markdown("@[vimeo](https://vimeo.com/123456)");
        assert!(vimeo.contains("https://player.vimeo.com/video/123456"));
        let fenced = expand_video_embeds_in_markdown("```\n@[youtube](abc)\n```");
        assert!(!fenced.contains("iframe"));
    }

    #[test]
    fn full_pipeline() {
        let md = "# Title\n\n<lipi>राम</lipi> and **bold**\n\n<shloka>\nएक\nद्वे\n</shloka>\n\n```rust\nlet x = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>";
        let html = render_lekha_markdown_to_html(md, "Telugu", false);
        assert!(html.contains("<h1>Title</h1>"), "{html}");
        assert!(html.contains(r#"<span class="site_lipi_text_md">రామ</span>"#), "{html}");
        assert!(html.contains("<strong>bold</strong>"));
        assert!(html.contains("एक<br>"), "{html}");
        assert!(html.contains(r#"<pre class="shiki shiki-themes github-light github-dark""#), "{html}");
        assert!(html.contains("--shiki-dark:"), "{html}");
        assert!(html.contains("<table>"));
        assert!(!html.contains("script"));
    }

    #[test]
    fn auto_mode_transliterates_everything() {
        let html = render_lekha_markdown_to_html("राम <lipi>सीता</lipi>", "Normal", true);
        assert!(html.contains("rAma sItA"), "{html}");
    }
}
