//! Shapes shared with the admin app. Field names match the Drizzle columns and the
//! JSON the app stores in Redis (`app/src/db/redis_shared.ts`), so cache entries
//! written by either side read back on the other.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// A node of a project's text map (`recursive_list_schema` in `app/src/state/data_types.ts`).
/// The root node's `name_dev` is the project's own name.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MapNode {
    pub name_dev: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<Vec<MapNode>>,
    pub info: NodeInfo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum NodeInfo {
    /// Leaf level holding the text lines.
    Shloka {
        shloka_count: i64,
        total: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        shloka_count_expected: Option<i64>,
    },
    /// A list level such as Kanda or Sarga.
    List {
        list_name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        list_count_expected: Option<i64>,
    },
}

impl MapNode {
    pub fn is_list(&self) -> bool {
        matches!(self.info, NodeInfo::List { .. })
    }

    pub fn is_shloka(&self) -> bool {
        matches!(self.info, NodeInfo::Shloka { .. })
    }

    /// Children of a list node (empty for leaves and childless lists).
    pub fn children(&self) -> &[MapNode] {
        self.list.as_deref().unwrap_or(&[])
    }

    pub fn list_name(&self) -> Option<&str> {
        match &self.info {
            NodeInfo::List { list_name, .. } => Some(list_name),
            NodeInfo::Shloka { .. } => None,
        }
    }
}

/// `project_type` (public project metadata).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Project {
    pub id: i32,
    pub name: String,
    pub name_dev: String,
    #[serde(default)]
    pub description: Option<String>,
    pub key: String,
    pub uid: Option<String>,
    pub listed: bool,
}

/// `project_info_type`: a project plus the depth and level names of its map.
#[derive(Debug, Clone, PartialEq)]
pub struct ProjectInfo {
    pub project: Project,
    /// Includes the leaf (shloka) level.
    pub levels: usize,
    /// Lower → higher; index 0 is the leaf level.
    pub level_names: Vec<String>,
}

/// One text line (`shloka_schema`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
pub struct Shloka {
    pub text: String,
    pub index: i32,
    pub shloka_num: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
pub struct TranslationRow {
    pub index: i32,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
pub struct MediaLink {
    pub id: i32,
    pub lang_id: Option<i32>,
    pub media_type: String,
    pub link: String,
    pub name: String,
    pub order: i32,
}

/// A full `site_lekhas` row (`site_lekha_data` cache).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
pub struct Lekha {
    pub id: i32,
    pub title: String,
    pub description: String,
    pub tags: Vec<String>,
    pub url_slug: String,
    pub uid: String,
    pub content: String,
    pub created_at: DateTime<Utc>,
    pub published_at: Option<DateTime<Utc>>,
    pub updated_at: Option<DateTime<Utc>>,
    pub draft: bool,
    pub listed: bool,
    pub auto_transliterate_title: bool,
    pub auto_transliterate_description: bool,
    pub auto_transliterate_content: bool,
}

/// A `site_lekhas` row without `content` (`site_lekha_list` cache).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
pub struct LekhaListRow {
    pub id: i32,
    pub title: String,
    pub description: String,
    pub tags: Vec<String>,
    pub created_at: DateTime<Utc>,
    pub published_at: Option<DateTime<Utc>>,
    pub updated_at: Option<DateTime<Utc>>,
    pub draft: bool,
    pub listed: bool,
    pub url_slug: String,
    pub uid: String,
    pub auto_transliterate_title: bool,
    pub auto_transliterate_description: bool,
    pub auto_transliterate_content: bool,
}

/// Old project key → live key.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
pub struct ProjectRedirectRow {
    pub key: String,
    pub target: String,
}

/// Live lekha slugs and old slug → live slug (`site_lekha_slug_map` cache).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct LekhaSlugMapPayload {
    pub live: Vec<String>,
    pub redirects: Vec<LekhaSlugRedirect>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
pub struct LekhaSlugRedirect {
    pub slug: String,
    pub target: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_node_round_trips_app_json() {
        let json = r#"{"name_dev":"रामायणम्","info":{"type":"list","list_name":"Kanda"},
            "list":[{"name_dev":"बालकाण्डः","info":{"type":"shloka","shloka_count":3,"total":3,"shloka_count_expected":null}}]}"#;
        let node: MapNode = serde_json::from_str(json).unwrap();
        assert_eq!(node.list_name(), Some("Kanda"));
        assert!(node.children()[0].is_shloka());
    }
}
