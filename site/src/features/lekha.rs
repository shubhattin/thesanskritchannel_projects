//! Lekha (blog) data. Port of `site/src/lib/lekha/{load-lekha.server,transliterate-lekha-fields,lekha-script-indicator}.ts`.

use std::sync::LazyLock;

use chrono::{DateTime, Utc};
use regex::Regex;

use super::markdown::render_lekha_markdown_to_html;
use crate::data::types::{Lekha, LekhaListRow};
use crate::data::{DataError, loaders, or_fallback};
use crate::lipi::{display_script, maybe_transliterate_list};
use crate::state::AppState;

/// A post in the lekha list / home page.
#[derive(Debug, Clone)]
pub struct LekhaListPost {
    pub id: i32,
    pub title: String,
    pub description: Option<String>,
    pub title_transliterated: Option<String>,
    pub description_transliterated: Option<String>,
    pub auto_transliterate_title: bool,
    pub auto_transliterate_description: bool,
    pub tags: Vec<String>,
    pub url_slug: String,
    pub published_at: Option<DateTime<Utc>>,
}

/// Title/description to transliterate (`LekhaTransliterationSource`).
pub struct FieldSource<'a> {
    pub title: &'a str,
    pub description: &'a str,
    pub auto_title: bool,
    pub auto_description: bool,
}

/// `transliterate_lekha_fields`: one list pass; `None` when unchanged, off or Devanagari.
pub fn transliterate_lekha_fields(rows: &[FieldSource<'_>], script_id: i32) -> Vec<(Option<String>, Option<String>)> {
    let mut jobs = Vec::new();
    let mut slots = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        if row.auto_title && !row.title.is_empty() {
            jobs.push(row.title.to_owned());
            slots.push((i, true));
        }
        if row.auto_description && !row.description.is_empty() {
            jobs.push(row.description.to_owned());
            slots.push((i, false));
        }
    }
    let mut out = vec![(None, None); rows.len()];
    if let Some(translated) = maybe_transliterate_list(&jobs, script_id) {
        for ((index, is_title), value) in slots.into_iter().zip(translated) {
            let source = if is_title { rows[index].title } else { rows[index].description };
            if value == source {
                continue;
            }
            if is_title {
                out[index].0 = Some(value);
            } else {
                out[index].1 = Some(value);
            }
        }
    }
    out
}

static DEVANAGARI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ऀ-ॿ]").unwrap());

pub fn contains_devanagari(text: &str) -> bool {
    DEVANAGARI.is_match(text)
}

/// `lekha_has_script_selector`: whether a post offers the script selector.
pub fn has_script_selector(lekha: &Lekha) -> bool {
    if lekha.auto_transliterate_title && contains_devanagari(&lekha.title) {
        return true;
    }
    if lekha.auto_transliterate_description && contains_devanagari(&lekha.description) {
        return true;
    }
    if lekha.auto_transliterate_content {
        return contains_devanagari(&lekha.content);
    }
    ["<lipi>", "<lipi-shloka>"].iter().any(|i| lekha.content.contains(i))
}

async fn listed_lekhas(state: &AppState) -> Vec<LekhaListRow> {
    or_fallback(loaders::site_lekha_list(state).await, Vec::new(), "site_lekha_list")
        .into_iter()
        .filter(|row| !row.draft)
        .collect()
}

fn to_list_posts(rows: &[LekhaListRow], script_id: i32) -> Vec<LekhaListPost> {
    let sources: Vec<FieldSource<'_>> = rows
        .iter()
        .map(|r| FieldSource {
            title: &r.title,
            description: &r.description,
            auto_title: r.auto_transliterate_title,
            auto_description: r.auto_transliterate_description,
        })
        .collect();
    let fields = transliterate_lekha_fields(&sources, script_id);
    rows.iter()
        .zip(fields)
        .map(|(row, (title_t, description_t))| LekhaListPost {
            id: row.id,
            title: row.title.clone(),
            description: Some(row.description.clone()).filter(|d| !d.is_empty()),
            title_transliterated: title_t,
            description_transliterated: description_t,
            auto_transliterate_title: row.auto_transliterate_title,
            auto_transliterate_description: row.auto_transliterate_description,
            tags: row.tags.clone(),
            url_slug: row.url_slug.clone(),
            published_at: row.published_at,
        })
        .collect()
}

pub async fn load_lekha_list(state: &AppState, script_id: i32) -> Vec<LekhaListPost> {
    to_list_posts(&listed_lekhas(state).await, script_id)
}

pub async fn load_latest_lekhas(state: &AppState, script_id: i32, limit: usize) -> Vec<LekhaListPost> {
    let rows = listed_lekhas(state).await;
    to_list_posts(&rows[..rows.len().min(limit)], script_id)
}

/// One post, ready to render in the viewing script.
#[derive(Debug, Clone)]
pub struct LekhaEntry {
    pub title: String,
    pub description: Option<String>,
    pub title_in_script: bool,
    pub description_in_script: bool,
    pub published_at: Option<DateTime<Utc>>,
    pub tags: Vec<String>,
    pub has_script_indicator: bool,
    pub listed: bool,
    pub html: String,
}

pub enum LekhaOutcome {
    NotFound,
    Redirect(String),
    Entry(Box<LekhaEntry>),
}

fn build_entry(row: &Lekha, script_id: i32) -> LekhaEntry {
    let fields = transliterate_lekha_fields(
        &[FieldSource {
            title: &row.title,
            description: &row.description,
            auto_title: row.auto_transliterate_title,
            auto_description: row.auto_transliterate_description,
        }],
        script_id,
    );
    let (title_t, description_t) = fields.into_iter().next().unwrap_or((None, None));
    LekhaEntry {
        title_in_script: title_t.is_some(),
        description_in_script: description_t.is_some(),
        title: title_t.unwrap_or_else(|| row.title.clone()),
        // `description_transliterated ?? row.description ?? null` keeps an empty string.
        description: description_t.or_else(|| Some(row.description.clone())),
        published_at: row.published_at,
        tags: row.tags.clone(),
        has_script_indicator: has_script_selector(row),
        listed: row.listed,
        html: render_lekha_markdown_to_html(&row.content, display_script(script_id), row.auto_transliterate_content),
    }
}

/// `load_lekha_entry`: drafts 404; old slugs redirect to the live one.
pub async fn load_lekha_entry(state: &AppState, slug: &str, script_id: i32) -> Result<LekhaOutcome, DataError> {
    if let Some(row) = loaders::site_lekha(state, slug).await?
        && !row.draft
    {
        return Ok(LekhaOutcome::Entry(Box::new(build_entry(&row, script_id))));
    }
    let slug_map = loaders::site_lekha_slug_map(state).await?;
    if slug_map.live.contains(slug) {
        return Ok(LekhaOutcome::NotFound);
    }
    let Some(target) = slug_map.redirect_to.get(slug) else {
        return Ok(LekhaOutcome::NotFound);
    };
    match loaders::site_lekha(state, target).await {
        Ok(Some(row)) if !row.draft => Ok(LekhaOutcome::Redirect(format!("/lekha/{}", urlencoding::encode(&row.url_slug)))),
        _ => Ok(LekhaOutcome::NotFound),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fields_follow_flags() {
        // transliterate-lekha-fields.test.ts
        let rows = [
            FieldSource { title: "राम", description: "", auto_title: true, auto_description: true },
            FieldSource { title: "Hello", description: "सीता", auto_title: false, auto_description: true },
        ];
        assert_eq!(transliterate_lekha_fields(&rows, 1), vec![(None, None), (None, None)]);
        let out = transliterate_lekha_fields(&rows, 2);
        assert_eq!(out[0], (Some("రామ".into()), None));
        assert_eq!(out[1], (None, Some("సీతా".into())));
        // English stays unchanged → None.
        let en = [FieldSource { title: "Plain", description: "", auto_title: true, auto_description: false }];
        assert_eq!(transliterate_lekha_fields(&en, 2), vec![(None, None)]);
    }

    #[test]
    fn script_indicator() {
        let mut lekha = Lekha {
            id: 1,
            title: "T".into(),
            description: "D".into(),
            tags: vec![],
            url_slug: "s".into(),
            uid: "u".into(),
            content: "plain".into(),
            created_at: Utc::now(),
            published_at: None,
            updated_at: None,
            draft: false,
            listed: true,
            auto_transliterate_title: true,
            auto_transliterate_description: true,
            auto_transliterate_content: true,
        };
        assert!(!has_script_selector(&lekha));
        lekha.content = "राम".into();
        assert!(has_script_selector(&lekha));
        lekha.auto_transliterate_content = false;
        assert!(!has_script_selector(&lekha));
        lekha.content = "x <lipi>राम</lipi>".into();
        assert!(has_script_selector(&lekha));
    }
}
