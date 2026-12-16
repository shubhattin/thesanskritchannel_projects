//! `/lekha`: post list with search, date sort and tag filter. Port of `routes/lekha` +
//! `LekhaListBrowser.svelte`.

pub mod slug;

use std::collections::BTreeMap;

use serde::Serialize;
use topcoat::{
    Result,
    context::Cx,
    icon::{icon, iconify::iconify_icon},
    router::page,
    runtime::{Event, signal},
    view::{View, attributes, element_id, view},
};

use crate::components::list_parts::{empty_state, json_script, pagination, search_group, typing_signal};
use crate::components::primitives::{popover_content, popover_trigger, select_content, select_item, select_trigger};
use crate::components::script_select::main_text_script_selector;
use crate::components::shell::LINK;
use crate::components::ui::{BADGE_BASE, BADGE_DEFAULT, BADGE_SECONDARY, BUTTON_BASE, BUTTON_GHOST, BUTTON_OUTLINE, CHECKBOX, INPUT, LABEL};
use crate::features::lekha::{LekhaListPost, load_lekha_list};
use crate::lipi;
use crate::meta::{Meta, PageMeta};
use crate::pages::format::{format_date, iso_date};
use crate::prefs;
use crate::state::state;

const PAGE_SIZE: usize = 10;

fn meta() -> Meta {
    Meta::new("Lekha — The Sanskrit Channel")
        .description("Notes and articles from The Sanskrit Channel.")
        .keywords(["Lekha", "Sanskrit articles", "Sanskrit notes", "The Sanskrit Channel"])
}

#[derive(Serialize)]
struct PostItem<'a> {
    id: i32,
    title: &'a str,
    description: Option<&'a str>,
    title_transliterated: Option<&'a str>,
    description_transliterated: Option<&'a str>,
    auto_transliterate_title: bool,
    auto_transliterate_description: bool,
    tags: &'a [String],
    published_at: Option<String>,
}

/// Tags with post counts, sorted case-insensitively (`localeCompare` with `sensitivity: 'base'`).
fn available_tags(posts: &[LekhaListPost]) -> Vec<(String, usize)> {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for post in posts {
        for tag in &post.tags {
            let t = tag.trim();
            if !t.is_empty() {
                *counts.entry(t.to_owned()).or_default() += 1;
            }
        }
    }
    let mut out: Vec<_> = counts.into_iter().collect();
    out.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()).then_with(|| a.0.cmp(&b.0)));
    out
}

#[page(with(PageMeta::fixed(meta)))]
pub async fn lekha(cx: &Cx) -> Result<impl View> {
    let state = state(cx);
    let script_id = prefs::script_id(cx);
    let script_name = lipi::display_script(script_id);
    let script_font = lipi::script_font_class(script_id);
    let script = prefs::script_signal(cx);
    let typing = typing_signal(cx);
    let sort = signal(cx, || "newest".to_owned());
    let mut posts = load_lekha_list(state, script_id).await;
    // Empty query: newest first by published date (nulls count as 0).
    posts.sort_by_key(|p| std::cmp::Reverse(p.published_at.map(|d| d.timestamp_millis()).unwrap_or(0)));
    let items: Vec<PostItem<'_>> = posts
        .iter()
        .map(|p| PostItem {
            id: p.id,
            title: &p.title,
            description: p.description.as_deref(),
            title_transliterated: p.title_transliterated.as_deref(),
            description_transliterated: p.description_transliterated.as_deref(),
            auto_transliterate_title: p.auto_transliterate_title,
            auto_transliterate_description: p.auto_transliterate_description,
            tags: &p.tags,
            published_at: p.published_at.map(iso_date),
        })
        .collect();
    let data = json_script(&items);
    let tags = available_tags(&posts);
    let total = posts.len();
    let total_pages = total.div_ceil(PAGE_SIZE).max(1);
    let sort_id = element_id(cx);
    let tag_popover = element_id(cx);
    let badge_secondary = format!("{BADGE_BASE} {BADGE_SECONDARY} font-normal");
    // `Button` (outline, sm) + overrides, merged the way tailwind-merge resolved them.
    let base_between = BUTTON_BASE.replace(" justify-center gap-2 ", " justify-between gap-2 ");
    let outline_sm = format!("{base_between} {BUTTON_OUTLINE} h-8 rounded-md px-3 has-[>svg]:px-2.5 min-w-0 flex-1 font-normal");
    let ghost_icon = format!("{BUTTON_BASE} {BUTTON_GHOST} size-8 shrink-0");
    let ghost_sm = format!("{} {BUTTON_GHOST} h-7 rounded-md px-3 has-[>svg]:px-2.5 w-full text-xs", BUTTON_BASE.replace(" gap-2 ", " gap-1.5 "));

    Ok(view! {
        <div class="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
            <header class="mb-10 border-b border-border pb-8">
                <div class="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <h1 class="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">"Lekha"</h1>
                        <p class="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground">
                            "Notes and articles from The Sanskrit Channel."
                        </p>
                    </div>
                    main_text_script_selector(script: &script)
                </div>
            </header>

            <div
                class="flex flex-col gap-6"
                data-list="lekha"
                data-page-size=(PAGE_SIZE.to_string())
                data-noun="post"
                data-badge-default=(format!("{BADGE_BASE} {BADGE_DEFAULT} font-normal"))
                data-badge-secondary=(&badge_secondary)
                data-script-font=(script_font)
            >
                <script type="application/json" data-list-data="">(data)</script>
                <div class="flex flex-col gap-3 sm:gap-4">
                    search_group(
                        id: "lekha-list-search",
                        placeholder: "Search titles, descriptions, and tags…",
                        aria_label: "Search lekha posts",
                        typing: &typing,
                        script_name: script_name,
                        group_class: "h-10 w-full",
                        show_label: true
                    )

                    <div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-center sm:gap-4">
                        <div class="flex w-full flex-col gap-1.5 sm:w-40">
                            <label for="lekha-sort-order" data-slot="label" class=(format!("{LABEL} text-xs font-medium text-muted-foreground"))>"Sort by date"</label>
                            select_trigger(
                                target: &sort_id,
                                attrs: attributes! {
                                    id="lekha-sort-order"
                                    class="h-8 w-full"
                                    data-list-sort=""
                                    :data-value=$(sort.get())
                                },
                                <span class="flex min-w-0 items-center gap-2">
                                    <span class="contents" :hidden=$(sort.get() != "newest")>
                                        icon(data: iconify_icon!("lucide:arrow-down-wide-narrow"), attrs: attributes! { class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" })
                                        <span class="truncate">"Latest"</span>
                                    </span>
                                    <span class="contents" :hidden=$(sort.get() != "oldest")>
                                        icon(data: iconify_icon!("lucide:arrow-up-narrow-wide"), attrs: attributes! { class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" })
                                        <span class="truncate">"Oldest"</span>
                                    </span>
                                </span>
                            )
                            select_content(
                                id: &sort_id,
                                select_item(
                                    value: "newest",
                                    selected: $(sort.get() == "newest"),
                                    attrs: attributes! { @click=$(|_e: Event| sort.set("newest".to_owned())) },
                                    <span class="flex items-center gap-2">
                                        icon(data: iconify_icon!("lucide:arrow-down-wide-narrow"), attrs: attributes! { class="size-3.5 text-muted-foreground" aria-hidden="true" })
                                        "Latest"
                                    </span>
                                )
                                select_item(
                                    value: "oldest",
                                    selected: $(sort.get() == "oldest"),
                                    attrs: attributes! { @click=$(|_e: Event| sort.set("oldest".to_owned())) },
                                    <span class="flex items-center gap-2">
                                        icon(data: iconify_icon!("lucide:arrow-up-narrow-wide"), attrs: attributes! { class="size-3.5 text-muted-foreground" aria-hidden="true" })
                                        "Oldest"
                                    </span>
                                )
                            )
                        </div>

                        if !tags.is_empty() {
                            <div class="flex w-full min-w-0 flex-col gap-1.5 sm:w-56">
                                <label for="lekha-tag-filter" data-slot="label" class=(format!("{LABEL} text-xs font-medium text-muted-foreground"))>"Filter by tags"</label>
                                <div class="flex h-8 items-center gap-2">
                                    popover_trigger(
                                        target: &tag_popover,
                                        attrs: attributes! {
                                            id="lekha-tag-filter"
                                            data-slot="button"
                                            class=(&outline_sm)
                                            aria-label="Filter by tags"
                                        },
                                        <span class="flex min-w-0 items-center gap-2">
                                            icon(data: iconify_icon!("lucide:tags"), attrs: attributes! { class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" })
                                            <span class="truncate" data-tag-trigger-label="">"All tags"</span>
                                        </span>
                                        icon(data: iconify_icon!("lucide:chevron-down"), attrs: attributes! { class="size-4 shrink-0 opacity-50" aria-hidden="true" })
                                    )
                                    popover_content(
                                        id: &tag_popover,
                                        align: Some("start"),
                                        attrs: attributes! {
                                            class="w-(--anchor-width) border-border bg-card p-2 text-card-foreground shadow-md"
                                            data-autofocus="[data-tag-query]"
                                        },
                                        <div class="relative mb-2">
                                            icon(
                                                data: iconify_icon!("lucide:search"),
                                                attrs: attributes! { class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" }
                                            )
                                            <input data-slot="input" data-tag-query="" placeholder="Search tags…" class=(format!("{INPUT} h-8 pl-8")) aria-label="Search tags">
                                        </div>
                                        <div class="max-h-64 overflow-y-auto">
                                            <p class="px-2 py-3 text-center text-sm text-muted-foreground" data-tag-none="" hidden="">"No matching tags"</p>
                                            <ul class="flex flex-col gap-0.5">
                                                for (tag, count) in &tags {
                                                    <li data-tag-row=(tag)>
                                                        <label class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent">
                                                            <button type="button" role="checkbox" data-slot="checkbox" data-tag-check=(tag) data-state="unchecked" aria-checked="false" class=(CHECKBOX)>
                                                                <div data-slot="checkbox-indicator" class="text-current transition-none">
                                                                    <span class="contents" hidden="" data-check-icon="">
                                                                        icon(data: iconify_icon!("lucide:check"), attrs: attributes! { class="size-3.5" })
                                                                    </span>
                                                                </div>
                                                            </button>
                                                            <span class="min-w-0 flex-1 truncate text-sm">(tag)</span>
                                                            <span class="text-xs text-muted-foreground tabular-nums">(count.to_string())</span>
                                                        </label>
                                                    </li>
                                                }
                                            </ul>
                                        </div>
                                        <div class="mt-2 border-t border-border/60 pt-2" data-tag-clear-wrap="" hidden="">
                                            <button type="button" data-slot="button" data-tag-clear="" class=(&ghost_sm)>"Clear selection"</button>
                                        </div>
                                    )
                                    <button
                                        type="button"
                                        data-slot="button"
                                        data-tag-clear=""
                                        hidden=""
                                        class=(&ghost_icon)
                                        aria-label="Clear tag filters"
                                        title="Clear tag filters"
                                    >
                                        icon(data: iconify_icon!("lucide:x"), attrs: attributes! { aria-hidden="true" })
                                    </button>
                                </div>
                            </div>
                        }
                    </div>
                </div>

                <div class="flex flex-wrap items-center gap-1.5" data-active-tags="" hidden="">
                    <span class="text-xs text-muted-foreground">"Active tags:"</span>
                    <template data-active-tag-template="">
                        <button type="button" class="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <span data-slot="badge" class=(format!("{BADGE_BASE} {BADGE_DEFAULT} gap-1 font-normal"))>
                                <span data-tag-text=""></span>
                                icon(data: iconify_icon!("lucide:x"), attrs: attributes! { class="size-3 opacity-80" aria-hidden="true" })
                            </span>
                        </button>
                    </template>
                </div>

                <p class="text-xs text-muted-foreground" data-list-summary="" hidden=(total == 0)>
                    (format!("Showing 1–{} of {total} post{}", total.min(PAGE_SIZE), if total == 1 { "" } else { "s" }))
                    if total_pages > 1 {
                        (format!(" · Page 1 of {total_pages}"))
                    }
                </p>

                <ul class="grid grid-cols-1 gap-4 lg:grid-cols-2" data-list-items="" hidden=(total == 0)>
                    for (i, post) in posts.iter().enumerate() {
                        <li class="min-w-0" data-list-item=(post.id.to_string()) hidden=(i >= PAGE_SIZE)>
                            <a
                                href=(format!("/lekha/{}", post.url_slug))
                                data-topcoat-link=(LINK)
                                class="group flex h-full flex-col rounded-lg border border-border/60 bg-card/40 px-5 py-4 transition-colors hover:border-primary/40 hover:bg-accent/30"
                            >
                                <h2
                                    data-lekha-field="title"
                                    class=(format!("text-lg font-semibold tracking-tight group-hover:text-primary {}", if post.title_transliterated.is_some() { script_font } else { "" }))
                                >
                                    (post.title_transliterated.as_deref().unwrap_or(&post.title))
                                </h2>
                                if let Some(description) = post.description_transliterated.as_deref().or(post.description.as_deref()) {
                                    <p
                                        data-lekha-field="description"
                                        class=(format!("mt-2 line-clamp-2 text-sm leading-relaxed text-muted-foreground {}", if post.description_transliterated.is_some() { script_font } else { "" }))
                                    >
                                        (description)
                                    </p>
                                }
                                if !post.tags.is_empty() {
                                    <div class="mt-3 flex flex-wrap gap-1.5">
                                        for tag in &post.tags {
                                            <button
                                                type="button"
                                                data-card-tag=(tag)
                                                class="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                                title=(format!("Add tag “{tag}” to filter"))
                                            >
                                                <span data-slot="badge" class=(&badge_secondary)>(tag)</span>
                                            </button>
                                        }
                                    </div>
                                }
                                <time class="mt-auto block pt-3 text-xs text-muted-foreground" datetime=(post.published_at.map(iso_date).unwrap_or_default())>
                                    (post.published_at.map(format_date).unwrap_or_default())
                                </time>
                            </a>
                        </li>
                    }
                </ul>

                if total == 0 {
                    empty_state(
                        title: "No published posts yet",
                        icon_data: iconify_icon!("lucide:book-open"),
                        "Add listed, non-draft lekhas in the app; they will appear here when synced to the database."
                    )
                } else {
                    empty_state(
                        title: "No posts found",
                        icon_data: iconify_icon!("lucide:search"),
                        attrs: attributes! { data-list-empty="" hidden="" },
                        "Try a different search term, clear tag filters, or turn on Typing for "
                        <span data-script-name="">(script_name)</span>
                        "."
                    )
                }

                pagination(total: total, per_page: PAGE_SIZE, page: 1)
            </div>
        </div>
    })
}
