//! `/{key}/{…segments}` resolution and page data.
//! Ports of `site/src/utils/text-routes.ts` and `site/src/lib/main_text/load-text-route.server.ts`.

use std::collections::HashMap;
use std::sync::Arc;

use crate::data::map::{
    build_project_path, decide_text_route_redirect, is_child_nav_disabled, is_numeric_route,
    list_name_for_path_param_index, node_at_path, normalize_level_name_for_url, parse_pretty_route_segment,
    resolve_text_route_link_key, selected_from_path_params, split_project_key_uid,
};
use crate::data::registry::{self, Listed};
use crate::data::types::{MapNode, MediaLink, Shloka};
use crate::data::{DataError, loaders, or_fallback};
use crate::lipi::{self, NONE_LANG_ID};
use crate::state::AppState;

#[derive(Debug, Clone)]
pub struct ResolvedTextRoute {
    pub project_id: i32,
    pub project_key: String,
    pub project_name: String,
    pub levels: usize,
    pub map: Arc<MapNode>,
    pub path_params: Vec<usize>,
    pub path_names: Vec<String>,
    pub path_level_names: Vec<String>,
    pub canonical_path: String,
    pub redirect_to: Option<String>,
    /// Key for in-site links (uid form when previewing an unlisted project).
    pub link_key: String,
    pub listed: bool,
}

impl ResolvedTextRoute {
    pub fn node(&self) -> &MapNode {
        node_at_path(&self.map, &self.path_params).unwrap_or(&self.map)
    }
}

/// `resolve_text_route`: `None` for unknown keys or invalid segments (404).
pub async fn resolve_text_route(
    state: &AppState,
    raw_key: &str,
    raw_segments: &[String],
) -> Result<Option<ResolvedTextRoute>, DataError> {
    let (project, was_redirect, preview_via_uid) =
        match registry::resolve_project_by_key(state, raw_key, Listed::Only).await? {
            Some(direct) => (direct.project, direct.was_redirect, false),
            None => {
                // `{key}-{uid}` share URL: opens unlisted projects when the uid matches.
                let all = registry::project_registry(state, Listed::All).await?;
                let Some((key, _)) =
                    split_project_key_uid(raw_key, |k, uid| all.by_key(k).and_then(|p| p.uid.as_deref()) == Some(uid))
                else {
                    return Ok(None);
                };
                let Some(project) = all.by_key(&key).cloned() else {
                    return Ok(None);
                };
                (project, false, true)
            }
        };

    let link_key = resolve_text_route_link_key(&project.key, project.uid.as_deref(), preview_via_uid, project.listed);
    let info = registry::project_info_by_key(state, &project.key).await?;
    let map = registry::project_map_by_key(state, &project.key).await?;
    let segments: Vec<String> = raw_segments.iter().filter(|s| !s.is_empty()).cloned().collect();

    if segments.len() > info.levels.saturating_sub(1) {
        return Ok(None);
    }

    let base = |path_params: Vec<usize>, path_names, path_level_names, canonical_path: String, numeric| {
        let redirect_to =
            decide_text_route_redirect(was_redirect, preview_via_uid, project.listed, numeric, &canonical_path);
        ResolvedTextRoute {
            project_id: project.id,
            project_key: project.key.clone(),
            project_name: project.name.clone(),
            levels: info.levels,
            map: map.clone(),
            path_params,
            path_names,
            path_level_names,
            canonical_path,
            redirect_to,
            link_key: link_key.clone(),
            listed: project.listed,
        }
    };

    if is_numeric_route(&segments) {
        let path_params: Vec<usize> = segments.iter().filter_map(|s| s.parse().ok()).collect();
        let Some(canonical) = build_project_path(&project.key, &map, &path_params) else {
            return Ok(None);
        };
        return Ok(Some(base(path_params, Vec::new(), Vec::new(), canonical, true)));
    }

    let mut path_params = Vec::new();
    let mut path_names = Vec::new();
    let mut path_level_names = Vec::new();
    let mut node: &MapNode = &map;
    for segment in &segments {
        if !node.is_list() {
            return Ok(None);
        }
        let Some((level_slug, num)) = parse_pretty_route_segment(segment) else {
            return Ok(None);
        };
        let mut probe = path_params.clone();
        probe.push(num);
        let expected_level = list_name_for_path_param_index(&map, &probe, path_params.len(), "Level");
        if level_slug != normalize_level_name_for_url(&expected_level) {
            return Ok(None);
        }
        let list = node.children();
        if !(num >= 1 && num <= list.len()) {
            return Ok(None);
        }
        node = &list[num - 1];
        path_params.push(num);
        path_names.push(node.name_dev.clone());
        path_level_names.push(expected_level);
    }

    let Some(canonical) = build_project_path(&project.key, &map, &path_params) else {
        return Ok(None);
    };
    Ok(Some(base(path_params, path_names, path_level_names, canonical, false)))
}

/// A child entry of a list node.
#[derive(Debug, Clone)]
pub struct ChildRouteItem {
    pub index: usize,
    pub href: String,
    pub name_dev: String,
    pub is_leaf: bool,
    pub is_disabled: bool,
}

pub fn child_route_items(link_key: &str, map: &MapNode, path_params: &[usize], levels: usize) -> Vec<ChildRouteItem> {
    let Some(node) = node_at_path(map, path_params).filter(|n| n.is_list()) else {
        return Vec::new();
    };
    node.children()
        .iter()
        .enumerate()
        .map(|(i, child)| {
            let mut next = path_params.to_vec();
            next.push(i + 1);
            ChildRouteItem {
                index: i + 1,
                href: build_project_path(link_key, map, &next).unwrap_or_else(|| format!("/{link_key}")),
                name_dev: child.name_dev.clone(),
                is_leaf: child.is_shloka(),
                is_disabled: is_child_nav_disabled(child, path_params.len(), levels),
            }
        })
        .collect()
}

/// Everything the text page renders.
pub struct TextRouteData {
    pub resolved: ResolvedTextRoute,
    pub child_items: Vec<ChildRouteItem>,
    /// Devanagari text lines (leaf nodes only).
    pub text: Option<Vec<Shloka>>,
    pub available_lang_ids: Vec<i32>,
    /// The cookie language when this path has it, else none.
    pub effective_lang_id: i32,
    pub translation: Option<HashMap<i32, String>>,
    pub media_links: Vec<MediaLink>,
}

pub enum TextRouteOutcome {
    NotFound,
    Redirect(String),
    Page(Box<TextRouteData>),
}

pub async fn load_text_route(
    state: &AppState,
    key: &str,
    slug: &[String],
    pathname: &str,
    lang_id: i32,
) -> Result<TextRouteOutcome, DataError> {
    let Some(resolved) = resolve_text_route(state, key, slug).await? else {
        return Ok(TextRouteOutcome::NotFound);
    };
    if let Some(target) = &resolved.redirect_to
        && target != pathname
    {
        return Ok(TextRouteOutcome::Redirect(target.clone()));
    }

    let is_leaf = resolved.node().is_shloka();
    let available_lang_ids = if is_leaf {
        or_fallback(
            loaders::available_translation_langs(state, resolved.project_id, &resolved.path_params).await,
            Vec::new(),
            "available_translation_langs",
        )
    } else {
        Vec::new()
    };
    let effective_lang_id = if available_lang_ids.contains(&lang_id) { lang_id } else { NONE_LANG_ID };

    let text = if is_leaf {
        or_fallback(
            loaders::text_data(state, &resolved.project_key, &resolved.path_params).await.map(Some),
            None,
            "text_data",
        )
    } else {
        None
    };

    let translation = if is_leaf && effective_lang_id != NONE_LANG_ID {
        let selected = selected_from_path_params(&resolved.path_params, resolved.levels);
        or_fallback(
            loaders::translation(state, resolved.project_id, effective_lang_id, &selected).await.map(Some),
            None,
            "translation",
        )
    } else {
        None
    };

    let child_items = child_route_items(&resolved.link_key, &resolved.map, &resolved.path_params, resolved.levels);
    let media_links = or_fallback(
        loaders::media_links(state, resolved.project_id, &resolved.path_params).await,
        Vec::new(),
        "media_links",
    );

    Ok(TextRouteOutcome::Page(Box::new(TextRouteData {
        resolved,
        child_items,
        text,
        available_lang_ids,
        effective_lang_id,
        translation,
        media_links,
    })))
}

/// Translation for a leaf path; `None` for no language or when unavailable.
pub async fn translation_for(
    state: &AppState,
    project_id: i32,
    path_params: &[usize],
    lang_id: i32,
) -> Option<HashMap<i32, String>> {
    if lang_id == NONE_LANG_ID {
        return None;
    }
    let info = registry::project_info_by_id(state, project_id).await.ok()?;
    let selected = selected_from_path_params(path_params, info.levels);
    loaders::translation(state, project_id, lang_id, &selected).await.ok()
}

/// Devanagari → viewing script; returns the input for Devanagari.
pub fn display_list(texts: &[String], script_id: i32) -> Vec<String> {
    lipi::maybe_transliterate_list(texts, script_id).unwrap_or_else(|| texts.to_vec())
}
