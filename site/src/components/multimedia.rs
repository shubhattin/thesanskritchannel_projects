//! "Multimedia Resources" panel. Port of `MultimediaAttachments.svelte` and the helpers in
//! `multimedia_lib.ts`. Filtering is all Topcoat: signals for the open state, the type tab and
//! the language tab, and per-item `:hidden` expressions.

use std::collections::BTreeMap;
use std::sync::LazyLock;

use regex::Regex;
use topcoat::{
    Result,
    context::Cx,
    icon::{icon, iconify::iconify_icon},
    runtime::{Event, Expr, Signal, expr, signal},
    view::{View, attributes, component, view},
};

use crate::data::types::MediaLink;
use crate::lipi;

static YOUTUBE_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^.*(youtu.be/|v/|u/\w/|embed/|watch\?v=|&v=)([^#&?]*).*").unwrap());

/// `getYoutubeId`: the 11-character id, or `None`.
pub fn youtube_id(url: &str) -> Option<String> {
    let caps = YOUTUBE_ID.captures(url)?;
    let id = caps.get(2)?.as_str();
    (id.chars().count() == 11).then(|| id.to_owned())
}

const TYPE_TABS: [(&str, &str); 5] = [("all", "All"), ("video", "Videos"), ("audio", "Audio"), ("pdf", "PDFs"), ("text", "Text")];

fn lang_name(id: i32) -> String {
    lipi::lang_from_id(id).map_or_else(|| format!("Lang {id}"), str::to_owned)
}

/// `media_lang_tabs_list` for rows of one type tab: `[]` when fewer than two languages.
fn lang_tabs(rows: &[&MediaLink]) -> Vec<(String, String, usize)> {
    let mut by_lang: BTreeMap<i32, usize> = BTreeMap::new();
    for row in rows {
        if let Some(lang) = row.lang_id {
            *by_lang.entry(lang).or_default() += 1;
        }
    }
    if by_lang.len() <= 1 {
        return Vec::new();
    }
    let mut tabs: Vec<(String, String, usize)> =
        by_lang.into_iter().map(|(id, count)| (id.to_string(), lang_name(id), count)).collect();
    tabs.sort_by(|a, b| a.1.cmp(&b.1));
    let mut out = vec![("all".to_owned(), "All".to_owned(), rows.len())];
    out.extend(tabs);
    out
}

/// The language tab follows the translation choice; pass that signal as `lang_tab`.
#[component]
pub async fn multimedia(cx: &Cx, media_links: &[MediaLink], lang_tab: &Signal<String>) -> Result<impl View> {
    let open = signal(cx, || false);
    let type_tab = signal(cx, || "all".to_owned());
    let active_videos: Vec<Signal<bool>> = media_links.iter().map(|_| signal(cx, || false)).collect();

    let count_of = |t: &str| media_links.iter().filter(|r| t == "all" || r.media_type == t).count();
    let langs_for = |t: &str| -> String {
        let langs: Vec<String> = media_links
            .iter()
            .filter(|r| t == "all" || r.media_type == t)
            .filter_map(|r| r.lang_id.map(|l| l.to_string()))
            .collect();
        format!(",{},", langs.join(","))
    };
    // (id, label, count, ",lang,ids," of that type)
    let type_tabs: Vec<(&str, &str, usize, String)> = TYPE_TABS
        .iter()
        .map(|(id, label)| (*id, *label, count_of(id), langs_for(id)))
        .filter(|(_, _, c, _)| *c > 0)
        .collect();
    // Language tabs (and the language ids they hold) for every type tab.
    let per_type: Vec<(String, Vec<(String, String, usize)>)> = TYPE_TABS
        .iter()
        .map(|(id, _)| {
            let rows: Vec<&MediaLink> = media_links.iter().filter(|r| *id == "all" || r.media_type == *id).collect();
            ((*id).to_owned(), lang_tabs(&rows))
        })
        .collect();
    // "type|lang" pairs that have at least one (YouTube / other) item.
    let mut any_pairs = Vec::new();
    let mut yt_pairs = Vec::new();
    let mut other_pairs = Vec::new();
    for row in media_links {
        let is_yt = row.media_type == "video" && youtube_id(&row.link).is_some();
        let lang = row.lang_id.map(|l| l.to_string());
        for t in ["all", row.media_type.as_str()] {
            for l in std::iter::once("all".to_owned()).chain(lang.clone()) {
                let pair = format!("{t}|{l}");
                any_pairs.push(pair.clone());
                if is_yt { yt_pairs.push(pair) } else { other_pairs.push(pair) }
            }
        }
    }
    let filter_key = expr!({
        let t = type_tab.get();
        let l = lang_tab.get();
        raw!("new (${t}.constructor)(${t}.toString() + '|' + ${l}.toString())", format!("{t}|{l}"))
    });
    let pair_has = |pairs: &[String]| {
        let wrapped = format!(",{},", pairs.join(","));
        let key = filter_key.clone();
        expr!({
            let k = key;
            let hit = raw!(
                "new (${k}.constructor)(${wrapped}.toString().includes(',' + ${k}.toString() + ',') ? 'y' : '')",
                if wrapped.contains(&format!(",{k},")) { "y".to_owned() } else { String::new() }
            );
            !hit.is_empty()
        })
    };
    let any_visible = pair_has(&any_pairs);
    let yt_visible = pair_has(&yt_pairs);
    let other_visible = pair_has(&other_pairs);
    // Item order matches the Svelte page: YouTube videos first, then the other links.
    let yt_items: Vec<(usize, &MediaLink, String)> = media_links
        .iter()
        .enumerate()
        .filter_map(|(i, r)| (r.media_type == "video").then(|| youtube_id(&r.link)).flatten().map(|id| (i, r, id)))
        .collect();
    let other_items: Vec<&MediaLink> =
        media_links.iter().filter(|r| !(r.media_type == "video" && youtube_id(&r.link).is_some())).collect();
    let total = media_links.len().to_string();

    Ok(view! {
        if !media_links.is_empty() {
            <div class="w-full rounded-2xl border border-border/60 bg-card/40 p-5 shadow-sm backdrop-blur-md transition-all duration-300">
                <button
                    type="button"
                    @click=$(|_e: Event| open.toggle())
                    class="flex w-full items-center justify-between gap-4 rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                    <div class="flex items-center gap-2">
                        <div class="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            icon(data: iconify_icon!("lucide:play"), attrs: attributes! { class="size-4 fill-primary/10" })
                        </div>
                        <h3 class="text-base font-semibold tracking-tight text-foreground">"Multimedia Resources"</h3>
                        <span class="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">(&total)</span>
                    </div>
                    <div class="flex items-center gap-2 text-muted-foreground transition-colors hover:text-foreground">
                        <span class="text-xs font-medium">$(if open.get() { "Hide" } else { "Show" })</span>
                        icon(
                            data: iconify_icon!("lucide:chevron-down"),
                            attrs: attributes! {
                                :class=$(if open.get() { "size-4 transition-transform duration-250 rotate-180" } else { "size-4 transition-transform duration-250" })
                            }
                        )
                    </div>
                </button>

                // `transition:slide` (250ms) as a grid-rows transition.
                <div
                    class="grid transition-[grid-template-rows,opacity] duration-250 ease-out"
                    :style=$(if open.get() { "grid-template-rows: 1fr; opacity: 1;" } else { "grid-template-rows: 0fr; opacity: 0;" })
                    :inert=$(!open.get())
                >
                    <div class="min-h-0 overflow-hidden">
                        <div class="mt-4 space-y-4">
                            if type_tabs.len() > 1 {
                                <div class="flex flex-wrap items-center gap-2">
                                    <span class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
                                        icon(data: iconify_icon!("lucide:layout-grid"), attrs: attributes! { class="size-3.5" })
                                        "Type"
                                    </span>
                                    <div class="flex w-fit flex-wrap gap-1.5 rounded-lg bg-muted/50 p-1">
                                        for (tab_id, label, count, langs) in type_tabs.clone() {
                                            <button
                                                type="button"
                                                @click=$(|_e: Event| {
                                                    // A language this type has no items in falls back to "All".
                                                    let current = lang_tab.get();
                                                    let hit = raw!(
                                                        "new (${current}.constructor)(${langs}.toString().includes(',' + ${current}.toString() + ',') ? 'y' : '')",
                                                        String::new()
                                                    );
                                                    type_tab.set(tab_id.to_owned());
                                                    if current != "all" {
                                                        if hit.is_empty() {
                                                            lang_tab.set("all".to_owned());
                                                        }
                                                    }
                                                })
                                                :class=$(if type_tab.get() == tab_id {
                                                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-all duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none bg-background text-foreground shadow-sm"
                                                } else {
                                                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-all duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none text-muted-foreground hover:bg-background/40 hover:text-foreground"
                                                })
                                            >
                                                (label)
                                                <span :class=$(if type_tab.get() == tab_id {
                                                    "rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold bg-muted/70 text-foreground"
                                                } else {
                                                    "rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground"
                                                })>
                                                    (count.to_string())
                                                </span>
                                            </button>
                                        }
                                    </div>
                                </div>
                            }

                            for (tab_id, tabs) in per_type.clone() {
                                if tabs.len() > 1 {
                                    <div class="flex flex-wrap items-center gap-2" :hidden=$(type_tab.get() != tab_id)>
                                        <span class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
                                            icon(data: iconify_icon!("lucide:languages"), attrs: attributes! { class="size-3.5" })
                                            "Language"
                                        </span>
                                        <div class="flex w-fit flex-wrap gap-1.5 rounded-lg bg-muted/50 p-1">
                                            for (lang_id, label, count) in tabs.clone() {
                                                <button
                                                    type="button"
                                                    @click=$(|_e: Event| lang_tab.set(lang_id.to_owned()))
                                                    :class=$(if lang_tab.get() == lang_id {
                                                        "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-all duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none bg-background text-foreground shadow-sm"
                                                    } else {
                                                        "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-all duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none text-muted-foreground hover:bg-background/40 hover:text-foreground"
                                                    })
                                                >
                                                    (label)
                                                    <span :class=$(if lang_tab.get() == lang_id {
                                                        "rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold bg-muted/70 text-foreground"
                                                    } else {
                                                        "rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground"
                                                    })>
                                                        (count.to_string())
                                                    </span>
                                                </button>
                                            }
                                        </div>
                                    </div>
                                }
                            }

                            <div class="max-h-120 scrollbar-thin space-y-4 overflow-y-auto pr-1.5">
                                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2" :hidden=$(!yt_visible)>
                                    for (i, video, ytid) in yt_items.iter().map(|(i, v, id)| (*i, (*v).clone(), id.clone())) {
                                        <div
                                            class="group flex flex-col gap-2 rounded-xl border border-border bg-card p-3 shadow-sm transition-all hover:border-primary/20"
                                            :hidden=(media_item_hidden(&type_tab, lang_tab, &video))
                                        >
                                            <div class="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
                                                media_video(video: &video, ytid: &ytid, active: &active_videos[i])
                                            </div>
                                            <div class="flex items-start justify-between gap-2 px-1 py-0.5">
                                                <div class="min-w-0 flex-1">
                                                    <p class="truncate text-sm font-medium text-foreground" title=(&video.name)>(&video.name)</p>
                                                    if let Some(lang) = video.lang_id.and_then(lipi::lang_from_id) {
                                                        <span class="mt-1 inline-block rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">(lang)</span>
                                                    }
                                                </div>
                                            </div>
                                        </div>
                                    }
                                </div>
                                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2" :hidden=$(!other_visible)>
                                    for item in other_items.iter().map(|r| (*r).clone()) {
                                        <a
                                            href=(&item.link)
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            class="group flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-card p-3.5 shadow-sm transition-all duration-300 hover:border-primary/30 hover:bg-accent/10 hover:shadow-md"
                                            :hidden=(media_item_hidden(&type_tab, lang_tab, &item))
                                        >
                                            <div class="flex min-w-0 items-center gap-3">
                                                <div class=(format!("flex size-10 shrink-0 items-center justify-center rounded-lg transition-transform duration-300 group-hover:scale-105 {}", match item.media_type.as_str() {
                                                    "video" => "bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400",
                                                    "audio" => "bg-sky-50 text-sky-600 dark:bg-sky-950/30 dark:text-sky-400",
                                                    "pdf" => "bg-rose-50 text-rose-600 dark:bg-rose-950/30 dark:text-rose-400",
                                                    "text" => "bg-amber-50 text-amber-600 dark:bg-amber-950/30 dark:text-amber-400",
                                                    _ => "",
                                                }))>
                                                    match item.media_type.as_str() {
                                                        "video" => { icon(data: iconify_icon!("lucide:video"), attrs: attributes! { class="size-5" }) }
                                                        "audio" => { icon(data: iconify_icon!("lucide:headphones"), attrs: attributes! { class="size-5" }) }
                                                        "pdf" => { icon(data: iconify_icon!("lucide:file-text"), attrs: attributes! { class="size-5" }) }
                                                        _ => { icon(data: iconify_icon!("lucide:link"), attrs: attributes! { class="size-5" }) }
                                                    }
                                                </div>
                                                <div class="min-w-0 flex-1 space-y-0.5">
                                                    <p class="truncate text-sm font-medium text-foreground transition-colors duration-150 group-hover:text-primary">(&item.name)</p>
                                                    <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                                        <span class="capitalize">(&item.media_type)</span>
                                                        if let Some(lang) = item.lang_id.and_then(lipi::lang_from_id) {
                                                            <span class="h-1 w-1 rounded-full bg-muted-foreground/30"></span>
                                                            <span class="py-0.2 rounded bg-muted px-1.5 text-[10px] font-semibold text-muted-foreground">(lang)</span>
                                                        }
                                                    </div>
                                                </div>
                                            </div>
                                            <div class="text-muted-foreground transition-colors duration-150 group-hover:text-primary">
                                                icon(data: iconify_icon!("lucide:external-link"), attrs: attributes! { class="size-4" })
                                            </div>
                                        </a>
                                    }
                                </div>
                                <p class="text-sm text-muted-foreground" :hidden=$(any_visible)>
                                    "No multimedia links match the current filters."
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        }
    })
}

/// Hidden unless the item matches the type tab and the language tab.
fn media_item_hidden(type_tab: &Signal<String>, lang_tab: &Signal<String>, item: &MediaLink) -> Expr<bool> {
    let item_type = item.media_type.clone();
    let item_lang = item.lang_id.map(|l| l.to_string()).unwrap_or_default();
    expr!({
        let type_ok = if type_tab.get() == "all" { true } else { type_tab.get() == item_type };
        let lang_ok = if lang_tab.get() == "all" { true } else { lang_tab.get() == item_lang };
        if type_ok { !lang_ok } else { true }
    })
}

/// YouTube thumbnail that turns into the embedded player when clicked.
#[component]
async fn media_video(cx: &Cx, video: &MediaLink, ytid: &str, active: &Signal<bool>) -> Result<impl View> {
    let embed = format!("https://www.youtube.com/embed/{ytid}?autoplay=1");
    let thumb = format!("https://img.youtube.com/vi/{ytid}/hqdefault.jpg");
    let label = format!("Play video: {}", video.name);
    Ok(view! {
        <div class="contents" :hidden=$(!active.get())>
            <iframe
                :src=$(if active.get() { embed.clone() } else { "about:blank".to_owned() })
                title=(&video.name)
                class="absolute inset-0 h-full w-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowfullscreen=""
            ></iframe>
        </div>
        <button
            type="button"
            @click=$(|_e: Event| active.set(true))
            :hidden=$(active.get())
            class="absolute inset-0 flex h-full w-full cursor-pointer items-center justify-center border-0 p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label=(&label)
        >
            <img src=(&thumb) alt=(&video.name) class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy">
            <div class="absolute inset-0 bg-black/10 transition-colors duration-250 group-hover:bg-black/30"></div>
            <div class="absolute flex size-12 items-center justify-center rounded-full bg-red-600 text-white shadow-md transition-all duration-300 group-hover:scale-110 group-hover:bg-red-700">
                icon(data: iconify_icon!("lucide:play"), attrs: attributes! { class="size-6 fill-white" })
            </div>
        </button>
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn youtube_ids() {
        assert_eq!(youtube_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(youtube_id("https://youtu.be/dQw4w9WgXcQ?t=3").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(youtube_id("https://example.com/a.pdf"), None);
    }
}
