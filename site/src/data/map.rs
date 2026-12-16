//! Text-map helpers and pretty URL building.
//! Ports of `app/src/state/project_list.ts` and `app/src/utils/project_site_paths.ts`.

use std::sync::LazyLock;

use regex::Regex;
use unicode_normalization::UnicodeNormalization;

use super::types::{MapNode, NodeInfo, Project, ProjectInfo};

/// Length of the nano-id `uid` on projects and lekhas (`app/src/db/uid.ts`).
pub const UID_LENGTH: usize = 5;

/// Map depth including the leaf level (`get_levels_from_map`).
pub fn levels_from_map(map: &MapNode) -> usize {
    if map.is_shloka() {
        return 1;
    }
    let children = map.children();
    if children.is_empty() {
        return 2;
    }
    1 + children
        .iter()
        .map(levels_from_map)
        .max()
        .unwrap_or(1)
        .max(1)
}

/// Level names lower → higher; index 0 is the leaf (`get_level_names_from_map`).
pub fn level_names_from_map(map: &MapNode) -> Vec<String> {
    fn high_to_low(node: &MapNode) -> Vec<String> {
        let Some(current) = node.list_name() else {
            return Vec::new();
        };
        let children = node.children();
        if children.is_empty() {
            return vec![current.to_owned()];
        }
        // Deepest child (first one on ties) so the names follow the max depth.
        let mut best: Option<&MapNode> = None;
        let mut best_depth = 0;
        for child in children {
            let depth = levels_from_map(child);
            if best.is_none() || depth > best_depth {
                best_depth = depth;
                best = Some(child);
            }
        }
        let mut out = vec![current.to_owned()];
        if let Some(best) = best {
            out.extend(high_to_low(best));
        }
        out
    }
    let mut names = high_to_low(map);
    names.reverse();
    let mut out = vec!["Shloka".to_owned()];
    out.extend(names);
    out
}

pub fn build_project_info(project: &Project, map: &MapNode) -> ProjectInfo {
    ProjectInfo {
        project: project.clone(),
        levels: levels_from_map(map),
        level_names: level_names_from_map(map),
    }
}

/// Node at 1-based `path_params` (higher → lower), or `None` when out of range.
pub fn node_at_path<'a>(map: &'a MapNode, path_params: &[usize]) -> Option<&'a MapNode> {
    let mut node = map;
    for &sel in path_params {
        if !node.is_list() {
            return None;
        }
        let list = node.children();
        if !(sel >= 1 && sel <= list.len()) {
            return None;
        }
        node = &list[sel - 1];
    }
    Some(node)
}

/// List name of the level `index` would select (`get_list_name_for_path_param_index`).
pub fn list_name_for_path_param_index(
    map: &MapNode,
    path_params: &[usize],
    index: usize,
    fallback: &str,
) -> String {
    let mut node = map;
    for i in 0..index {
        if !node.is_list() {
            return fallback.to_owned();
        }
        let list = node.children();
        let Some(&sel) = path_params.get(i) else {
            return fallback.to_owned();
        };
        if !(sel >= 1 && sel <= list.len()) {
            return fallback.to_owned();
        }
        node = &list[sel - 1];
    }
    node.list_name().unwrap_or(fallback).to_owned()
}

/// `selected_text_levels` (lower → higher, nullable) → path params (`get_path_params`).
pub fn path_params_from_selected(selected: &[Option<usize>], levels: usize) -> Vec<usize> {
    let take = levels.saturating_sub(1).min(selected.len());
    let mut params: Vec<Option<usize>> = selected[..take].iter().rev().copied().collect();
    while matches!(params.last(), Some(None)) {
        params.pop();
    }
    if params.iter().any(Option::is_none) {
        return Vec::new();
    }
    params.into_iter().flatten().collect()
}

/// Path params → `selected_text_levels` (lower → higher).
pub fn selected_from_path_params(path_params: &[usize], levels: usize) -> Vec<Option<usize>> {
    let take = levels.saturating_sub(1).min(path_params.len());
    path_params[..take].iter().rev().map(|&p| Some(p)).collect()
}

/// A list node without children (blocked in site navigation).
pub fn is_empty_list_branch(node: &MapNode) -> bool {
    node.is_list() && node.children().is_empty()
}

/// Whether a child is shown as blocked in site nav (`is_child_nav_disabled`).
pub fn is_child_nav_disabled(child: &MapNode, path_params_len: usize, levels: usize) -> bool {
    (path_params_len as isize) < (levels as isize) - 2 && is_empty_list_branch(child)
}

/// Whether prev/next sibling navigation to `sibling` is disabled (`is_sibling_nav_disabled`).
pub fn is_sibling_nav_disabled(
    sibling: &MapNode,
    sibling_path_params: &[usize],
    levels: usize,
) -> bool {
    match &sibling.info {
        NodeInfo::List { .. } => {
            is_child_nav_disabled(sibling, sibling_path_params.len().saturating_sub(1), levels)
        }
        NodeInfo::Shloka { total, .. } => *total == 0,
    }
}

static COMBINING_MARKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[̀-ͯ]").unwrap());
static NON_SLUG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-z0-9]+").unwrap());
static NUMERIC_SEGMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[1-9]\d*$").unwrap());
static PRETTY_SEGMENT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?<level>.+)-(?<num>[1-9]\d*)$").unwrap());
static UID_SUFFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z0-9_-]+$").unwrap());

/// De-accented URL slug for a level name: `"Bhāga"` → `"bhaga"`.
pub fn normalize_level_name_for_url(name: &str) -> String {
    let decomposed: String = name.trim().nfd().collect();
    let stripped = COMBINING_MARKS.replace_all(&decomposed, "");
    // JS `toLowerCase` on the de-accented text; non `[a-z0-9]` runs become `-`.
    let lower = stripped.to_lowercase();
    let dashed = NON_SLUG.replace_all(&lower, "-");
    dashed.trim_matches('-').to_owned()
}

pub fn build_pretty_route_segment(level_name: &str, num: usize) -> String {
    format!("{}-{num}", normalize_level_name_for_url(level_name))
}

/// `"sarga-5"` → `("sarga", 5)`.
pub fn parse_pretty_route_segment(segment: &str) -> Option<(String, usize)> {
    let caps = PRETTY_SEGMENT.captures(segment)?;
    let num: usize = caps.name("num")?.as_str().parse().ok()?;
    if num < 1 {
        return None;
    }
    Some((caps.name("level")?.as_str().to_owned(), num))
}

pub fn is_numeric_route(segments: &[String]) -> bool {
    !segments.is_empty() && segments.iter().all(|s| NUMERIC_SEGMENT.is_match(s))
}

pub fn pretty_segments_for_path_params(
    map: &MapNode,
    path_params: &[usize],
) -> Option<Vec<String>> {
    let mut segments = Vec::with_capacity(path_params.len());
    for (i, &num) in path_params.iter().enumerate() {
        let level_name = list_name_for_path_param_index(map, path_params, i, "Level");
        let parent = if i == 0 {
            Some(map)
        } else {
            node_at_path(map, &path_params[..i])
        };
        let parent = parent.filter(|p| p.is_list())?;
        if !(num >= 1 && num <= parent.children().len()) {
            return None;
        }
        segments.push(build_pretty_route_segment(&level_name, num));
    }
    Some(segments)
}

/// `/{key}` or `/{key}/{level-n}/…`, or `None` for an invalid path.
pub fn build_project_path(
    project_key: &str,
    map: &MapNode,
    path_params: &[usize],
) -> Option<String> {
    let segments = pretty_segments_for_path_params(map, path_params)?;
    Some(if segments.is_empty() {
        format!("/{project_key}")
    } else {
        format!("/{project_key}/{}", segments.join("/"))
    })
}

/// Splits a `{project_key}-{uid}` share key when `is_match(key, uid)` confirms it.
pub fn split_project_key_uid(
    raw_key: &str,
    is_match: impl Fn(&str, &str) -> bool,
) -> Option<(String, String)> {
    let chars: Vec<char> = raw_key.chars().collect();
    if chars.len() <= UID_LENGTH + 1 {
        return None;
    }
    if chars[chars.len() - UID_LENGTH - 1] != '-' {
        return None;
    }
    let uid: String = chars[chars.len() - UID_LENGTH..].iter().collect();
    if !UID_SUFFIX.is_match(&uid) {
        return None;
    }
    let key: String = chars[..chars.len() - UID_LENGTH - 1].iter().collect();
    if key.is_empty() || !is_match(&key, &uid) {
        return None;
    }
    Some((key, uid))
}

/// Key for in-site links: unlisted projects previewed via `{key}-{uid}` keep that form.
pub fn resolve_text_route_link_key(
    project_key: &str,
    uid: Option<&str>,
    preview_via_uid: bool,
    listed: bool,
) -> String {
    match uid {
        Some(uid) if preview_via_uid && !listed => format!("{project_key}-{uid}"),
        _ => project_key.to_owned(),
    }
}

/// 301 target for a resolved text route (`decide_text_route_redirect`).
pub fn decide_text_route_redirect(
    was_redirect: bool,
    preview_via_uid: bool,
    listed: bool,
    numeric_route: bool,
    canonical_path: &str,
) -> Option<String> {
    if numeric_route {
        return if preview_via_uid && !listed {
            None
        } else {
            Some(canonical_path.to_owned())
        };
    }
    if was_redirect || (preview_via_uid && listed) {
        return Some(canonical_path.to_owned());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::types::NodeInfo;

    fn leaf(name: &str, total: i64) -> MapNode {
        MapNode {
            name_dev: name.into(),
            list: None,
            info: NodeInfo::Shloka {
                shloka_count: total,
                total,
                shloka_count_expected: None,
            },
        }
    }

    fn list(name: &str, list_name: &str, children: Vec<MapNode>) -> MapNode {
        MapNode {
            name_dev: name.into(),
            list: Some(children),
            info: NodeInfo::List {
                list_name: list_name.into(),
                list_count_expected: None,
            },
        }
    }

    fn sample() -> MapNode {
        list(
            "रामायणम्",
            "Kāṇḍa",
            vec![
                list(
                    "बालकाण्डः",
                    "Sarga",
                    vec![leaf("प्रथमः सर्गः", 10), leaf("द्वितीयः", 0)],
                ),
                list("अयोध्याकाण्डः", "Sarga", vec![]),
            ],
        )
    }

    #[test]
    fn levels_and_names() {
        let map = sample();
        assert_eq!(levels_from_map(&map), 3);
        assert_eq!(level_names_from_map(&map), vec!["Shloka", "Sarga", "Kāṇḍa"]);
    }

    #[test]
    fn slugs_drop_accents() {
        assert_eq!(normalize_level_name_for_url("Bhāga"), "bhaga");
        assert_eq!(normalize_level_name_for_url(" Kāṇḍa  Two "), "kanda-two");
        assert_eq!(build_pretty_route_segment("Sarga", 5), "sarga-5");
        assert_eq!(
            parse_pretty_route_segment("kanda-two-12"),
            Some(("kanda-two".into(), 12))
        );
        assert_eq!(parse_pretty_route_segment("sarga-0"), None);
        assert_eq!(parse_pretty_route_segment("sarga"), None);
    }

    #[test]
    fn project_paths() {
        let map = sample();
        assert_eq!(
            build_project_path("ramayanam", &map, &[]).unwrap(),
            "/ramayanam"
        );
        assert_eq!(
            build_project_path("ramayanam", &map, &[1, 2]).unwrap(),
            "/ramayanam/kanda-1/sarga-2"
        );
        assert_eq!(build_project_path("ramayanam", &map, &[3]), None);
        assert!(is_numeric_route(&["1".into(), "22".into()]));
        assert!(!is_numeric_route(&["01".into()]));
    }

    #[test]
    fn nav_disabled_rules() {
        let map = sample();
        let empty_kanda = &map.children()[1];
        assert!(is_child_nav_disabled(empty_kanda, 0, 3));
        assert!(!is_child_nav_disabled(empty_kanda, 1, 3));
        let empty_leaf = &map.children()[0].children()[1];
        assert!(is_sibling_nav_disabled(empty_leaf, &[1, 2], 3));
    }

    #[test]
    fn selected_levels_round_trip() {
        assert_eq!(
            selected_from_path_params(&[1, 2], 3),
            vec![Some(2), Some(1)]
        );
        assert_eq!(
            path_params_from_selected(&[Some(2), Some(1)], 3),
            vec![1, 2]
        );
        assert_eq!(path_params_from_selected(&[None, Some(1)], 3), vec![1]);
        assert!(path_params_from_selected(&[Some(2), None], 3).is_empty());
    }

    #[test]
    fn key_uid_split_and_redirects() {
        let ok = |k: &str, u: &str| k == "my-text" && u == "aB3_x";
        assert_eq!(
            split_project_key_uid("my-text-aB3_x", ok),
            Some(("my-text".into(), "aB3_x".into()))
        );
        assert_eq!(split_project_key_uid("my-text-aB3_y", ok), None);
        assert_eq!(split_project_key_uid("ab", ok), None);
        assert_eq!(
            resolve_text_route_link_key("k", Some("abcde"), true, false),
            "k-abcde"
        );
        assert_eq!(
            resolve_text_route_link_key("k", Some("abcde"), true, true),
            "k"
        );
        assert_eq!(
            decide_text_route_redirect(false, true, false, true, "/k"),
            None
        );
        assert_eq!(
            decide_text_route_redirect(false, false, true, true, "/k").as_deref(),
            Some("/k")
        );
        assert_eq!(
            decide_text_route_redirect(true, false, true, false, "/k").as_deref(),
            Some("/k")
        );
        assert_eq!(
            decide_text_route_redirect(false, true, true, false, "/k").as_deref(),
            Some("/k")
        );
        assert_eq!(
            decide_text_route_redirect(false, false, true, false, "/k"),
            None
        );
    }
}
