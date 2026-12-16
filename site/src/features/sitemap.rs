//! Sitemaps. Port of `app/src/effect/sitemap_cache.ts`: `sitemap-0.xml` lists the static
//! pages, `sitemap-1.xml`… hold up to 1000 project paths and lekha posts each (cached 3 days).

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};

use crate::data::DataError;
use crate::data::cache::{CacheSpec, cached, keys};
use crate::data::map::{build_project_path, is_empty_list_branch};
use crate::data::types::MapNode;
use crate::state::AppState;

pub const PUBLIC_SITE_ORIGIN: &str = "https://thesanskritchannel.org";
pub const SITEMAP_URL_LIMIT: usize = 1000;
const SITEMAP_TTL_S: u64 = 3 * 24 * 60 * 60;
pub const STATIC_SITEMAP_PATHS: &[&str] = &["/", "/texts", "/lekha", "/support"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UrlEntry {
    pub loc: String,
    pub lastmod: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SitemapCacheValue {
    pub sitemaps: Vec<String>,
}

pub fn escape_xml(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn join_url(base: &str, pathname: &str) -> String {
    let base = base.trim_end_matches('/');
    if pathname.starts_with('/') { format!("{base}{pathname}") } else { format!("{base}/{pathname}") }
}

/// `Date.toISOString()` (millisecond precision, `Z`).
fn iso(date: DateTime<Utc>) -> String {
    date.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn build_urlset_xml(entries: &[UrlEntry]) -> String {
    let urls: String = entries
        .iter()
        .map(|e| {
            let lastmod = e.lastmod.map(|d| format!("<lastmod>{}</lastmod>", iso(d))).unwrap_or_default();
            format!("<url><loc>{}</loc>{lastmod}</url>", escape_xml(&e.loc))
        })
        .collect();
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>"#
    )
}

pub fn build_sitemap_index_xml(dynamic_count: usize) -> String {
    let body: String = std::iter::once("sitemap-0.xml".to_owned())
        .chain((1..=dynamic_count).map(|i| format!("sitemap-{i}.xml")))
        .map(|name| format!("<sitemap><loc>{}</loc></sitemap>", escape_xml(&join_url(PUBLIC_SITE_ORIGIN, &format!("/{name}")))))
        .collect();
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}</sitemapindex>"#
    )
}

pub fn build_static_sitemap_xml() -> String {
    let entries: Vec<UrlEntry> = STATIC_SITEMAP_PATHS
        .iter()
        .map(|p| UrlEntry { loc: join_url(PUBLIC_SITE_ORIGIN, p), lastmod: None })
        .collect();
    build_urlset_xml(&entries)
}

/// Canonical public paths of a listed project, skipping childless list nodes.
pub fn collect_project_sitemap_paths(project_key: &str, map: &MapNode) -> Vec<String> {
    fn walk(key: &str, map: &MapNode, node: &MapNode, params: &mut Vec<usize>, out: &mut Vec<String>) {
        if is_empty_list_branch(node) {
            return;
        }
        if let Some(path) = build_project_path(key, map, params) {
            out.push(path);
        }
        if !node.is_list() {
            return;
        }
        for (i, child) in node.children().iter().enumerate() {
            params.push(i + 1);
            walk(key, map, child, params, out);
            params.pop();
        }
    }
    let mut out = Vec::new();
    walk(project_key, map, map, &mut Vec::new(), &mut out);
    out
}

/// `"12"` → 12; rejects leading zeros and non-digits.
pub fn parse_sitemap_number(raw: &str) -> Option<usize> {
    let ok = raw == "0" || (!raw.is_empty() && !raw.starts_with('0') && raw.bytes().all(|b| b.is_ascii_digit()));
    if ok { raw.parse().ok() } else { None }
}

async fn sitemap_chunks(state: &AppState) -> Result<SitemapCacheValue, DataError> {
    let db = state.db.clone();
    cached(&state.redis, CacheSpec::new(keys::SITEMAP).ttl(SITEMAP_TTL_S).single_flight(), |_| true, || {
        let db = db.clone();
        async move {
            let projects: Vec<(String, serde_json::Value)> =
                sqlx::query_as("SELECT key, map FROM projects WHERE listed = true ORDER BY id ASC").fetch_all(&db).await?;
            let lekhas: Vec<(String, Option<DateTime<Utc>>, Option<DateTime<Utc>>, DateTime<Utc>)> = sqlx::query_as(
                "SELECT url_slug, updated_at, published_at, created_at FROM site_lekhas \
                 WHERE draft = false AND listed = true ORDER BY published_at DESC",
            )
            .fetch_all(&db)
            .await?;
            let mut entries = Vec::new();
            for (key, map) in projects {
                let map: MapNode = serde_json::from_value(map).map_err(DataError::from_display)?;
                entries.extend(
                    collect_project_sitemap_paths(&key, &map)
                        .into_iter()
                        .map(|p| UrlEntry { loc: join_url(PUBLIC_SITE_ORIGIN, &p), lastmod: None }),
                );
            }
            entries.extend(lekhas.into_iter().map(|(slug, updated, published, created)| UrlEntry {
                loc: join_url(PUBLIC_SITE_ORIGIN, &format!("/lekha/{}", urlencoding::encode(&slug))),
                lastmod: Some(updated.or(published).unwrap_or(created)),
            }));
            Ok(SitemapCacheValue {
                sitemaps: entries.chunks(SITEMAP_URL_LIMIT).map(build_urlset_xml).collect(),
            })
        }
    })
    .await
}

pub async fn sitemap_index_xml(state: &AppState) -> Result<String, DataError> {
    Ok(build_sitemap_index_xml(sitemap_chunks(state).await?.sitemaps.len()))
}

/// `None` for a sitemap number past the last chunk.
pub async fn sitemap_xml(state: &AppState, n: usize) -> Result<Option<String>, DataError> {
    if n == 0 {
        return Ok(Some(build_static_sitemap_xml()));
    }
    Ok(sitemap_chunks(state).await?.sitemaps.get(n - 1).cloned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xml_builders() {
        assert_eq!(escape_xml(r#"a&b<"'>"#), "a&amp;b&lt;&quot;&apos;&gt;");
        let index = build_sitemap_index_xml(2);
        assert!(index.contains("<loc>https://thesanskritchannel.org/sitemap-0.xml</loc>"));
        assert!(index.contains("sitemap-2.xml"));
        let lastmod = DateTime::parse_from_rfc3339("2024-05-01T10:00:00Z").unwrap().with_timezone(&Utc);
        let xml = build_urlset_xml(&[UrlEntry { loc: "https://x/a".into(), lastmod: Some(lastmod) }]);
        assert!(xml.contains("<url><loc>https://x/a</loc><lastmod>2024-05-01T10:00:00.000Z</lastmod></url>"));
        assert_eq!(parse_sitemap_number("0"), Some(0));
        assert_eq!(parse_sitemap_number("12"), Some(12));
        assert_eq!(parse_sitemap_number("012"), None);
        assert_eq!(parse_sitemap_number("x"), None);
    }
}
