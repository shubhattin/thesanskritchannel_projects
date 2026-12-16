//! The text reader (`/{key}/…`). Port of `TextRoutePage.svelte`, `TextSiblingNavigation.svelte`,
//! `TextSiblingJumpDialog.svelte` and `load-text-route.server.ts`.
//!
//! Script-dependent text carries `data-lipi` (its Devanagari source) so the island can
//! transliterate it in the browser when the script changes; the server renders it in the
//! cookie's script. Translations come from the [`text_lines`] shard, which re-renders when
//! the language signal changes.

use std::collections::HashMap;
use std::sync::Arc;

use serde::Serialize;
use topcoat::{
    Result,
    context::{Cx, memoize},
    icon::{icon, iconify::iconify_icon},
    router::error::{not_found, redirect_permanent},
    runtime::{Event, Signal, shard, signal},
    view::{View, attributes, component, view},
};

use crate::components::list_parts::{json_script, search_group, typing_signal};
use crate::components::multimedia::multimedia;
use crate::components::primitives::modal;
use crate::components::script_select::{language_select, main_text_script_selector};
use crate::components::shell::LINK;
use crate::components::ui::cx_join;
use crate::data::map::{build_project_path, is_sibling_nav_disabled, node_at_path};
use crate::data::types::{MapNode, Shloka};
use crate::data::{DataError, loaders, or_fallback};
use crate::features::text_route::{TextRouteData, TextRouteOutcome, load_text_route, resolve_text_route};
use crate::lipi::{self, DEFAULT_SCRIPT_ID, NONE_LANG_ID};
use crate::meta::Meta;
use crate::prefs;
use crate::state::state;

pub enum Loaded {
    Page(Arc<TextRouteData>),
    Redirect(String),
    NotFound,
    Error(String),
}

#[memoize]
pub async fn load(cx: &Cx, key: &str, slug: &[String]) -> Loaded {
    let path = topcoat::router::request::original_uri(cx).path().to_owned();
    match load_text_route(state(cx), key, slug, &path, prefs::lang_id(cx)).await {
        Ok(TextRouteOutcome::Page(data)) => Loaded::Page(Arc::from(data)),
        Ok(TextRouteOutcome::Redirect(to)) => Loaded::Redirect(to),
        Ok(TextRouteOutcome::NotFound) => Loaded::NotFound,
        Err(error) => Loaded::Error(error.to_string()),
    }
}

/// Heading / title strings for the viewing script.
struct Headings {
    heading: String,
    heading_dev: String,
    heading_is_devanagari: bool,
    project_script_name: String,
    is_project_root: bool,
}

fn headings(data: &TextRouteData, script_id: i32) -> Headings {
    let r = &data.resolved;
    let project_name_dev = r.map.name_dev.clone();
    let project_script_name = if project_name_dev.is_empty() {
        r.project_name.clone()
    } else {
        lipi::for_display(&project_name_dev, script_id)
    };
    let is_project_root = r.path_names.is_empty();
    let level_dev = r.path_names.last().cloned();
    let level_script = level_dev.as_ref().map(|d| lipi::for_display(d, script_id));
    let heading = if is_project_root {
        project_script_name.clone()
    } else {
        level_script.or_else(|| level_dev.clone()).unwrap_or_else(|| project_script_name.clone())
    };
    let heading_dev = if is_project_root { project_name_dev } else { level_dev.unwrap_or(project_name_dev) };
    let heading_is_devanagari = script_id == DEFAULT_SCRIPT_ID || heading == heading_dev;
    Headings { heading, heading_dev, heading_is_devanagari, project_script_name, is_project_root }
}

pub fn page_meta(data: &TextRouteData, script_id: i32) -> Meta {
    let r = &data.resolved;
    let h = headings(data, script_id);
    let title = if !h.is_project_root && !h.project_script_name.is_empty() && h.heading != h.project_script_name {
        format!("{} | {}", h.heading, h.project_script_name)
    } else {
        h.heading.clone()
    };
    let description = if r.path_names.is_empty() {
        format!("Browse {}", r.project_name)
    } else {
        format!("Browse {} — {}", r.project_name, r.path_names.join(" / "))
    };
    Meta::new(title).description(description).noindex(!r.listed)
}

pub async fn meta_for(cx: &Cx, key: &str, slug: &[String]) -> Meta {
    match load(cx, key, slug).await {
        Loaded::Page(data) => page_meta(data, prefs::script_id(cx)),
        Loaded::Error(_) => Meta::error(false),
        _ => Meta::error(true),
    }
}

struct NavItem {
    href: String,
    name_dev: String,
    name_display: String,
    disabled: bool,
}

#[derive(Serialize)]
struct JumpItem<'a> {
    position: usize,
    name_dev: &'a str,
}

/// `<span data-lipi>` text whose font is the viewing script's (`scriptFontClass`).
fn lipi_class(base: &str, script_font: &str) -> String {
    cx_join(&[base, script_font])
}

/// The reader page for `/{key}` and `/{key}/{*slug}`.
pub async fn reader_page(cx: &Cx, key: &str, slug: &[String]) -> Result<Arc<TextRouteData>> {
    match load(cx, key, slug).await {
        Loaded::Page(data) => Ok(data.clone()),
        Loaded::Redirect(to) => Err(redirect_permanent(to.as_str()).into()),
        Loaded::NotFound => Err(not_found().into()),
        Loaded::Error(error) => Err(DataError::new(error.clone()).into()),
    }
}

#[component]
pub async fn reader_view(cx: &Cx, data: &TextRouteData, script_id: i32) -> Result<impl View> {
    let r = &data.resolved;
    let script_font = lipi::script_font_class(script_id);
    let h = headings(data, script_id);
    let display = |dev: &str| lipi::for_display(dev, script_id);
    let script = prefs::script_signal(cx);

    let display_path_names: Vec<String> = r.path_names.iter().map(|n| display(n)).collect();
    let breadcrumb: Vec<(String, String, Option<String>, String)> = r
        .path_names
        .iter()
        .enumerate()
        .map(|(i, dev)| {
            let href = (i + 1 < r.path_names.len()).then(|| {
                let parts: Vec<&str> = r.canonical_path.split('/').collect();
                format!("/{}/{}", r.link_key, parts[2.min(parts.len())..(i + 3).min(parts.len())].join("/"))
            });
            (dev.clone(), display_path_names[i].clone(), href, r.path_level_names.get(i).cloned().unwrap_or_default())
        })
        .collect();

    // Parent / back links.
    let parent_params = &r.path_params[..r.path_params.len().saturating_sub(1)];
    let parent_href = if parent_params.is_empty() {
        format!("/{}", r.link_key)
    } else {
        build_project_path(&r.link_key, &r.map, parent_params).unwrap_or_else(|| format!("/{}", r.link_key))
    };
    let parent_name_dev = if parent_params.is_empty() {
        r.map.name_dev.clone()
    } else {
        r.path_names.iter().rev().nth(1).cloned().unwrap_or_else(|| r.map.name_dev.clone())
    };
    let parent_name_display = if r.path_params.len() >= 2 {
        display_path_names.iter().rev().nth(1).cloned().unwrap_or_else(|| display(&parent_name_dev))
    } else {
        display(&parent_name_dev)
    };
    let show_parent_back = !r.path_params.is_empty() && !parent_name_display.is_empty();
    let show_root_back = r.path_params.len() > 1;

    let node = r.node();
    let is_leaf = node.is_shloka();

    // Siblings (leaf pages only).
    let sibling_parent: Option<&MapNode> = if is_leaf && !r.path_params.is_empty() {
        if parent_params.is_empty() { Some(&r.map) } else { node_at_path(&r.map, parent_params) }
    } else {
        None
    };
    let siblings: &[MapNode] = sibling_parent.filter(|p| p.is_list()).map(MapNode::children).unwrap_or(&[]);
    let current_position = r.path_params.last().copied();
    let sibling_item = |position: usize| -> NavItem {
        let mut params = parent_params.to_vec();
        params.push(position);
        let sibling = &siblings[position - 1];
        NavItem {
            href: build_project_path(&r.link_key, &r.map, &params).unwrap_or_else(|| r.canonical_path.clone()),
            name_dev: sibling.name_dev.clone(),
            name_display: display(&sibling.name_dev),
            disabled: is_sibling_nav_disabled(sibling, &params, r.levels),
        }
    };
    let jump_items: Vec<NavItem> = (1..=siblings.len()).map(sibling_item).collect();
    let previous = current_position.filter(|&p| p > 1).map(|p| sibling_item(p - 1));
    let next = current_position.filter(|&p| p < siblings.len()).map(|p| sibling_item(p + 1));
    let level_label = sibling_parent
        .and_then(MapNode::list_name)
        .filter(|n| !n.is_empty())
        .map_or_else(|| "Sections".to_owned(), |n| format!("{n}s"));
    let jump_data = json_script(
        &jump_items.iter().enumerate().map(|(i, it)| JumpItem { position: i + 1, name_dev: &it.name_dev }).collect::<Vec<_>>(),
    );

    // Language state.
    let lang = {
        let initial = data.effective_lang_id.to_string();
        signal(cx, move || initial)
    };
    let cookie_lang = prefs::lang_id(cx);
    let media_lang_ids: Vec<i32> = data.media_links.iter().filter_map(|m| m.lang_id).collect();
    let media_lang = {
        let initial = if is_leaf && cookie_lang != NONE_LANG_ID && media_lang_ids.contains(&cookie_lang) {
            cookie_lang.to_string()
        } else {
            "all".to_owned()
        };
        signal(cx, move || initial)
    };
    let jump_open = signal(cx, || false);
    let jump_typing = typing_signal(cx);

    let child_items: Vec<(crate::features::text_route::ChildRouteItem, String)> =
        data.child_items.iter().map(|c| (c.clone(), display(&c.name_dev))).collect();
    let is_empty_list = node.is_list() && node.children().is_empty();
    let segments = r.canonical_path.split('/').skip(2).collect::<Vec<_>>().join("/");
    let title_data = serde_json::json!({
        "heading_dev": h.heading_dev,
        "project_dev": r.map.name_dev,
        "project_name": r.project_name,
        "is_root": h.is_project_root,
    })
    .to_string();
    let heading_font = if h.heading_is_devanagari { "font-devanagari" } else { script_font };
    let show_devline = !h.is_project_root && !h.heading_is_devanagari && h.heading_dev != h.heading;
    let project_name = r.project_name.clone();
    let link_key = r.link_key.clone();
    let project_href = format!("/{}", r.link_key);
    let project_dev = r.map.name_dev.clone();
    let available_lang_ids = data.available_lang_ids.clone();
    let media_links = data.media_links.clone();
    let heading = h.heading.clone();
    let heading_dev = h.heading_dev.clone();
    let project_script_name = h.project_script_name.clone();
    let jump_count = jump_items.len();
    let parent_display = parent_name_display.clone();
    let jump_placeholder = format!("Search {}…", level_label.to_lowercase());
    let jump_aria = format!("Search {}", level_label.to_lowercase());

    Ok(view! {
        <div class="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10">
            <span hidden="" data-lipi-title=(&title_data)></span>
            <div class="flex flex-col gap-3">
                <h1
                    data-lipi=(if project_dev.is_empty() && h.is_project_root { None } else { Some(heading_dev.as_str()) })
                    data-lipi-font="dev-if-same"
                    class=(format!("text-3xl font-bold tracking-tight sm:text-4xl {heading_font}"))
                >
                    (&heading)
                </h1>
                if h.is_project_root {
                    <p class="text-sm text-muted-foreground">(&project_name)</p>
                } else {
                    <p class="font-devanagari text-sm text-muted-foreground" data-lipi-devline="" hidden=(!show_devline)>(&heading_dev)</p>
                }
            </div>

            <nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                <a
                    class="inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                    href="/texts"
                    data-topcoat-link=(LINK)
                >
                    icon(data: iconify_icon!("lucide:book-open"), attrs: attributes! { class="size-3.5" })
                    "Texts"
                </a>
                icon(data: iconify_icon!("lucide:chevron-right"), attrs: attributes! { class="size-3" })
                <a
                    class="rounded-md px-2 py-1 transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                    href=(&project_href)
                    data-topcoat-link=(LINK)
                >
                    <span data-lipi=(if project_dev.is_empty() { None } else { Some(project_dev.as_str()) }) data-lipi-font="heading" class=(heading_font)>
                        (&project_script_name)
                    </span>
                </a>
                for (dev, shown, href, level_name) in &breadcrumb {
                    icon(data: iconify_icon!("lucide:chevron-right"), attrs: attributes! { class="size-3" })
                    if let Some(href) = href {
                        <a
                            class="rounded-md px-2 py-1 transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                            href=(href)
                            data-topcoat-link=(LINK)
                        >
                            <span class="text-xs text-muted-foreground/70">(format!("{level_name}:"))</span>
                            " "
                            <span data-lipi=(dev) data-lipi-font="script" class=(script_font)>(shown)</span>
                        </a>
                    } else {
                        <span class="rounded-md px-2 py-1 font-medium text-foreground" aria-current="page">
                            <span class="text-xs text-muted-foreground/70">(format!("{level_name}:"))</span>
                            " "
                            <span data-lipi=(dev) data-lipi-font="script" class=(script_font)>(shown)</span>
                        </span>
                    }
                }
            </nav>

            <section class="flex flex-col gap-5">
                if show_parent_back || show_root_back {
                    <div class="flex flex-wrap items-center gap-x-6 gap-y-1 sm:gap-x-8">
                        if show_parent_back {
                            <a
                                class=(if is_leaf {
                                    "inline-flex items-center justify-center gap-1.5 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                                } else {
                                    "inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                                })
                                href=(&parent_href)
                                data-topcoat-link=(LINK)
                            >
                                icon(data: iconify_icon!("lucide:chevron-left"), attrs: attributes! { class="size-3.5" })
                                "Back to "
                                <span data-lipi=(&parent_name_dev) data-lipi-font="script" class=(lipi_class("font-medium text-foreground", script_font))>
                                    (&parent_display)
                                </span>
                            </a>
                        }
                        if show_root_back {
                            <a
                                class=(if is_leaf {
                                    "inline-flex items-center justify-center gap-1.5 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                                } else {
                                    "inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                                })
                                href=(&project_href)
                                data-topcoat-link=(LINK)
                            >
                                icon(data: iconify_icon!("lucide:chevron-left"), attrs: attributes! { class="size-3.5" })
                                "Back to "
                                <span
                                    data-lipi=(if project_dev.is_empty() { None } else { Some(project_dev.as_str()) })
                                    data-lipi-font="heading"
                                    class=(lipi_class("font-medium text-foreground", heading_font))
                                >
                                    (&project_script_name)
                                </span>
                            </a>
                        }
                    </div>
                }

                if is_leaf {
                    <div class="flex flex-wrap gap-4">
                        main_text_script_selector(script: &script)
                        if !available_lang_ids.is_empty() {
                            language_select(
                                available_lang_ids: &available_lang_ids,
                                lang: &lang,
                                script: &script,
                                media_lang: &media_lang,
                                media_lang_ids: &media_lang_ids
                            )
                        }
                    </div>
                    sibling_navigation(
                        previous: previous.as_ref(),
                        next: next.as_ref(),
                        script_font: script_font,
                        jump_count: jump_count,
                        level_label: &level_label,
                        jump_open: &jump_open,
                        jump_button_first: false
                    )
                    multimedia(media_links: &media_links, lang_tab: &media_lang)
                    text_lines(link_key: link_key.clone(), segments: segments.clone(), lang: $(lang.get()))
                    sibling_navigation(
                        previous: previous.as_ref(),
                        next: next.as_ref(),
                        script_font: script_font,
                        jump_count: jump_count,
                        level_label: &level_label,
                        jump_open: &jump_open,
                        jump_button_first: true
                    )
                    if jump_count > 1 {
                        modal(
                            open: &jump_open,
                            attrs: attributes! {
                                class="max-h-[85vh] max-w-lg open:flex flex-col"
                                aria-labelledby="jump-title"
                                data-autofocus-wide="[data-list-search]"
                            },
                            <div class="flex min-h-0 flex-1 flex-col gap-4" data-list="jump" data-noun="item">
                                <script type="application/json" data-list-data="">(jump_data)</script>
                                <div data-slot="dialog-header" class="flex flex-col gap-2 text-center sm:text-start">
                                    <h2 id="jump-title" data-slot="dialog-title" data-lipi=(&parent_name_dev) data-lipi-font="script" class=(lipi_class("text-lg leading-none font-semibold", script_font))>
                                        (&parent_display)
                                    </h2>
                                    <p data-slot="dialog-description" class="text-sm text-muted-foreground">
                                        (format!("{} {} — jump to any section", jump_count, level_label.to_lowercase()))
                                    </p>
                                </div>
                                <div class="shrink-0 px-6">
                                    search_group(
                                        id: "jump-search",
                                        placeholder: &jump_placeholder,
                                        aria_label: &jump_aria,
                                        typing: &jump_typing,
                                        script_name: lipi::display_script(script_id)
                                    )
                                </div>
                                <div class="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
                                    <div class="space-y-1 py-8 text-center" data-list-empty="" hidden="">
                                        <p class="text-sm text-muted-foreground">"No matches for “" <span data-list-query=""></span> "”."</p>
                                        <p class="text-xs text-muted-foreground/70">
                                            "Try a different term, or enable transliteration typing to search in "
                                            <span data-script-name="">(lipi::display_script(script_id))</span>
                                            "."
                                        </p>
                                    </div>
                                    <ul class="flex flex-col gap-1.5" data-list-items="">
                                        for (i, item) in jump_items.iter().enumerate() {
                                            <li data-list-item=((i + 1).to_string())>
                                                jump_entry(item: item, position: i + 1, current: current_position == Some(i + 1), script_font: script_font)
                                            </li>
                                        }
                                    </ul>
                                </div>
                            </div>
                        )
                    }
                } else {
                    main_text_script_selector(script: &script)
                    multimedia(media_links: &media_links, lang_tab: &media_lang)
                    if is_empty_list {
                        <p class="rounded-xl border border-dashed bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">"No list data here."</p>
                    } else {
                        <div class="grid gap-3 sm:grid-cols-2">
                            for (item, shown) in &child_items {
                                if item.is_disabled {
                                    <div
                                        class="group flex min-w-0 cursor-not-allowed items-center gap-4 rounded-xl border border-dashed bg-muted/30 p-4 opacity-70"
                                        aria-disabled="true"
                                        title="No sub-sections available for this item"
                                    >
                                        <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground" style="font-variant-numeric: tabular-nums;">(item.index.to_string())</span>
                                        <div class="min-w-0 flex-1 space-y-0.5">
                                            <p data-lipi=(&item.name_dev) data-lipi-font="script" class=(lipi_class("truncate text-base font-medium", script_font))>(shown)</p>
                                        </div>
                                        <div class="shrink-0 text-muted-foreground">
                                            icon(data: iconify_icon!("lucide:ban"), attrs: attributes! { class="size-4 text-muted-foreground/80" })
                                        </div>
                                    </div>
                                } else {
                                    <a
                                        class="card-hover-glow group flex min-w-0 items-center gap-4 rounded-xl border bg-card p-4 transition-colors duration-150 hover:border-primary/30"
                                        href=(&item.href)
                                        data-topcoat-link=(LINK)
                                    >
                                        <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground" style="font-variant-numeric: tabular-nums;">(item.index.to_string())</span>
                                        <div class="min-w-0 flex-1 space-y-0.5">
                                            <p data-lipi=(&item.name_dev) data-lipi-font="script" class=(lipi_class("truncate text-base font-medium", script_font))>(shown)</p>
                                        </div>
                                        <div class="shrink-0 text-muted-foreground transition-colors duration-150 group-hover:text-primary">
                                            if item.is_leaf {
                                                icon(data: iconify_icon!("lucide:book-open"), attrs: attributes! { class="size-4" })
                                            } else {
                                                icon(data: iconify_icon!("lucide:chevron-right"), attrs: attributes! { class="size-4 transition-transform duration-150 group-hover:translate-x-0.5" })
                                            }
                                        </div>
                                    </a>
                                }
                            }
                        </div>
                    }
                }
            </section>
        </div>
    })
}

/// Previous / next cards and the "All N …" button.
#[component]
async fn sibling_navigation(
    cx: &Cx,
    previous: Option<&NavItem>,
    next: Option<&NavItem>,
    script_font: &'static str,
    jump_count: usize,
    level_label: &str,
    jump_open: &Signal<bool>,
    jump_button_first: bool,
) -> Result<impl View> {
    let has_navigation = previous.is_some() || next.is_some();
    let card_label = "text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase";
    let name_class = lipi_class("truncate text-base font-medium", script_font);
    let label_lower = level_label.to_lowercase();
    let jump_title = format!("Browse all {jump_count} {label_lower}");
    let jump_text = format!("All {jump_count} {label_lower}");
    Ok(view! {
        if has_navigation {
            <nav aria-label="Previous and next texts" class="flex flex-wrap items-center gap-3">
                if jump_button_first {
                    if jump_count > 1 {
                        jump_button(title: &jump_title, text: &jump_text, open: jump_open)
                    }
                }
                if let Some(item) = previous {
                    if item.disabled {
                        <div class="flex w-full min-w-0 cursor-not-allowed items-center gap-4 rounded-xl border border-dashed bg-muted/30 p-4 opacity-70 sm:w-[calc(50%-0.375rem)]" aria-disabled="true" title="No text available for this section">
                            <div class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                                icon(data: iconify_icon!("lucide:ban"), attrs: attributes! { class="size-4 text-muted-foreground/80" })
                            </div>
                            <div class="min-w-0 flex-1 space-y-0.5">
                                <p class=(card_label)>"Previous"</p>
                                <p data-lipi=(&item.name_dev) data-lipi-font="script" class=(&name_class)>(&item.name_display)</p>
                            </div>
                        </div>
                    } else {
                        <a class="card-hover-glow group flex w-full min-w-0 items-center gap-4 rounded-xl border bg-card p-4 transition-colors duration-150 hover:border-primary/30 sm:w-[calc(50%-0.375rem)]" href=(&item.href) data-topcoat-link=(LINK)>
                            <div class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground transition-colors duration-150 group-hover:bg-primary/10 group-hover:text-primary">
                                icon(data: iconify_icon!("lucide:chevron-left"), attrs: attributes! { class="size-4" })
                            </div>
                            <div class="min-w-0 flex-1 space-y-0.5">
                                <p class=(card_label)>"Previous"</p>
                                <p data-lipi=(&item.name_dev) data-lipi-font="script" class=(&name_class)>(&item.name_display)</p>
                            </div>
                        </a>
                    }
                }
                if let Some(item) = next {
                    if item.disabled {
                        <div class="flex w-full min-w-0 cursor-not-allowed items-center gap-4 rounded-xl border border-dashed bg-muted/30 p-4 text-left opacity-70 sm:ml-auto sm:w-[calc(50%-0.375rem)] sm:text-right" aria-disabled="true" title="No text available for this section">
                            <div class="min-w-0 flex-1 space-y-0.5">
                                <p class=(card_label)>"Next"</p>
                                <p data-lipi=(&item.name_dev) data-lipi-font="script" class=(&name_class)>(&item.name_display)</p>
                            </div>
                            <div class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                                icon(data: iconify_icon!("lucide:ban"), attrs: attributes! { class="size-4 text-muted-foreground/80" })
                            </div>
                        </div>
                    } else {
                        <a class="card-hover-glow group flex w-full min-w-0 items-center gap-4 rounded-xl border bg-card p-4 text-left transition-colors duration-150 hover:border-primary/30 sm:ml-auto sm:w-[calc(50%-0.375rem)] sm:text-right" href=(&item.href) data-topcoat-link=(LINK)>
                            <div class="min-w-0 flex-1 space-y-0.5">
                                <p class=(card_label)>"Next"</p>
                                <p data-lipi=(&item.name_dev) data-lipi-font="script" class=(&name_class)>(&item.name_display)</p>
                            </div>
                            <div class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground transition-colors duration-150 group-hover:bg-primary/10 group-hover:text-primary">
                                icon(data: iconify_icon!("lucide:chevron-right"), attrs: attributes! { class="size-4 transition-transform duration-150 group-hover:translate-x-0.5" })
                            </div>
                        </a>
                    }
                }
                if !jump_button_first {
                    if jump_count > 1 {
                        jump_button(title: &jump_title, text: &jump_text, open: jump_open)
                    }
                }
            </nav>
        }
    })
}

#[component]
async fn jump_button(cx: &Cx, title: &str, text: &str, open: &Signal<bool>) -> Result<impl View> {
    Ok(view! {
        <div class="flex w-full justify-center">
            <button
                type="button"
                data-jump-open=""
                @click=$(|_e: Event| open.set(true))
                title=(title)
                class="inline-flex items-center gap-1.5 rounded-full border bg-card px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:border-primary/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
                icon(data: iconify_icon!("lucide:layout-grid"), attrs: attributes! { class="size-3.5" aria-hidden="true" })
                (text)
            </button>
        </div>
    })
}

#[component]
async fn jump_entry(cx: &Cx, item: &NavItem, position: usize, current: bool, script_font: &'static str) -> Result<impl View> {
    let name_class = lipi_class("min-w-0 flex-1 truncate text-sm font-medium", script_font);
    let number = position.to_string();
    Ok(view! {
        if current {
            <span class="flex items-center gap-3 rounded-xl border border-primary/50 bg-primary/5 p-3" aria-current="page">
                <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-semibold text-primary" style="font-variant-numeric: tabular-nums;">(&number)</span>
                <span data-lipi=(&item.name_dev) data-lipi-font="script" class=(&name_class)>(&item.name_display)</span>
            </span>
        } else if item.disabled {
            <span class="flex cursor-not-allowed items-center gap-3 rounded-xl border border-dashed bg-muted/30 p-3 opacity-70" aria-disabled="true" title="No text available for this section">
                <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground" style="font-variant-numeric: tabular-nums;">(&number)</span>
                <span data-lipi=(&item.name_dev) data-lipi-font="script" class=(&name_class)>(&item.name_display)</span>
            </span>
        } else {
            <a class="group flex items-center gap-3 rounded-xl border bg-card p-3 transition-colors duration-150 hover:border-primary/30" href=(&item.href) data-topcoat-link=(LINK)>
                <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground transition-colors duration-150 group-hover:bg-primary/10 group-hover:text-primary" style="font-variant-numeric: tabular-nums;">(&number)</span>
                <span data-lipi=(&item.name_dev) data-lipi-font="script" class=(&name_class)>(&item.name_display)</span>
            </a>
        }
    })
}

/// The text lines with the chosen translation. Re-renders on the server when `lang` changes.
///
/// Arguments come from the browser: the route is resolved again (listed or `{key}-{uid}`
/// only) and the language is checked against the path's available translations.
#[shard("/_shard/text-lines")]
pub async fn text_lines(cx: &Cx, link_key: String, segments: String, lang: String) -> Result<impl View> {
    let state = state(cx);
    let script_id = prefs::script_id(cx);
    let script_font = lipi::script_font_class(script_id);
    let parts: Vec<String> = segments.split('/').filter(|s| !s.is_empty()).map(str::to_owned).collect();
    let resolved = resolve_text_route(state, &link_key, &parts).await?.ok_or_else(not_found)?;
    let lines: Vec<Shloka> = if resolved.node().is_shloka() {
        or_fallback(loaders::text_data(state, &resolved.project_key, &resolved.path_params).await, Vec::new(), "text_data")
    } else {
        Vec::new()
    };
    let lang_id: i32 = lang.parse().unwrap_or(NONE_LANG_ID);
    let available = or_fallback(
        loaders::available_translation_langs(state, resolved.project_id, &resolved.path_params).await,
        Vec::new(),
        "available_translation_langs",
    );
    let translation: HashMap<i32, String> = if lang_id != NONE_LANG_ID && available.contains(&lang_id) {
        crate::features::text_route::translation_for(state, resolved.project_id, &resolved.path_params, lang_id)
            .await
            .unwrap_or_default()
    } else {
        HashMap::new()
    };
    let translation_font = lipi::script_for_lang_id(lang_id).map(lipi::font_class).unwrap_or("");
    let text_class = lipi_class("text-base leading-8 whitespace-pre-line sm:text-lg", script_font);
    let translation_class = cx_join(&[
        "border-t border-border/30 pt-2 text-sm leading-7 whitespace-pre-line text-yellow-700 dark:text-yellow-400",
        translation_font,
    ]);
    let shown: Vec<(Shloka, String, Option<String>)> = lines
        .into_iter()
        .map(|line| {
            let display = lipi::for_display(&line.text, script_id);
            let tr = translation.get(&line.index).filter(|t| !t.is_empty()).cloned();
            (line, display, tr)
        })
        .collect();
    Ok(view! {
        <div class="space-y-4">
            for (line, display, tr) in &shown {
                <div id=(format!("L-{}", line.index)) class="rounded-lg border bg-card/50 p-4 sm:p-5">
                    <div class="flex gap-3">
                        <div class="min-w-0 flex-1 space-y-2">
                            <div data-lipi=(&line.text) data-lipi-font="script" class=(&text_class)>(display)</div>
                            if let Some(tr) = tr {
                                <div class=(&translation_class)>(tr)</div>
                            }
                        </div>
                    </div>
                </div>
            }
        </div>
    })
}
