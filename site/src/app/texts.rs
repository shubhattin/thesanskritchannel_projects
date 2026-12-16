//! `/texts`: searchable, paginated text list. Port of `routes/texts` + `TextsBrowser.svelte`.

use serde::Serialize;
use topcoat::{
    Result,
    context::Cx,
    icon::{icon, iconify::iconify_icon},
    router::page,
    view::{View, attributes, view},
};

use crate::components::list_parts::{empty_state, json_script, pagination, search_group, typing_signal};
use crate::components::script_select::main_text_script_selector;
use crate::components::shell::LINK;
use crate::data::or_fallback;
use crate::data::registry::{self, Listed};
use crate::lipi;
use crate::meta::{Meta, PageMeta};
use crate::prefs;
use crate::state::state;

const PAGE_SIZE: usize = 16;

fn meta() -> Meta {
    Meta::new("Texts — The Sanskrit Channel").description(
        "Browse classical Sanskrit texts. Read in a clean interface and switch between multiple Indian scripts.",
    )
}

/// What the island's list engine needs per text.
#[derive(Serialize)]
struct TextItem<'a> {
    id: i32,
    name: &'a str,
    name_dev: &'a str,
    description: Option<&'a str>,
}

#[page(with(PageMeta::fixed(meta)))]
pub async fn texts(cx: &Cx) -> Result<impl View> {
    let state = state(cx);
    let script_id = prefs::script_id(cx);
    let script_name = lipi::display_script(script_id);
    let script_font = lipi::script_font_class(script_id);
    let script = prefs::script_signal(cx);
    let typing = typing_signal(cx);
    let projects = or_fallback(registry::project_list(state, Listed::Only).await, Vec::new(), "project_list");
    let names_shown: Vec<String> = projects.iter().map(|p| lipi::for_display(&p.name_dev, script_id)).collect();
    let items: Vec<TextItem<'_>> = projects
        .iter()
        .map(|p| TextItem { id: p.id, name: &p.name, name_dev: &p.name_dev, description: p.description.as_deref() })
        .collect();
    let data = json_script(&items);
    let total = projects.len();
    let shown_end = total.min(PAGE_SIZE);
    let total_pages = total.div_ceil(PAGE_SIZE).max(1);

    Ok(view! {
        <div class="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
            <header class="mb-10 border-b border-border/50 pb-8">
                <div class="mb-3 inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-xs font-semibold tracking-wide text-primary">
                    icon(data: iconify_icon!("lucide:book-open"), attrs: attributes! { class="size-3" })
                    "Sanskrit Library"
                </div>
                <h1 class="font-heading text-4xl font-extrabold tracking-tight text-foreground sm:text-5xl">"Texts"</h1>
                <p class="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground">
                    "Read classical Sanskrit texts in a clean, distraction-free interface. Switch between multiple Indian scripts effortlessly."
                </p>
            </header>

            <div class="flex flex-col gap-6" data-list="texts" data-page-size=(PAGE_SIZE.to_string()) data-noun="text">
                <script type="application/json" data-list-data="">(data)</script>
                <div class="flex flex-col items-center gap-3 lg:flex-row lg:items-center lg:gap-4">
                    search_group(
                        id: "texts-search",
                        placeholder: "Search by English or Sanskrit name…",
                        aria_label: "Search texts",
                        typing: &typing,
                        script_name: script_name,
                        group_class: "h-10 w-full lg:min-w-0 lg:flex-1",
                        show_label: true
                    )
                    <div class="flex w-full justify-center lg:w-auto lg:shrink-0">
                        main_text_script_selector(script: &script, compact: true)
                    </div>
                </div>

                <p class="text-xs text-muted-foreground" data-list-summary="" hidden=(total == 0)>
                    (format!("Showing 1–{shown_end} of {total} text{}", if total == 1 { "" } else { "s" }))
                    if total_pages > 1 {
                        (format!(" · Page 1 of {total_pages}"))
                    }
                </p>

                <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" data-list-items="" hidden=(total == 0)>
                    for (i, (project, shown)) in projects.iter().zip(&names_shown).enumerate() {
                        <a
                            href=(format!("/{}", project.key))
                            data-topcoat-link=(LINK)
                            data-list-item=(project.id.to_string())
                            hidden=(i >= PAGE_SIZE)
                            class="group relative flex flex-col justify-between rounded-2xl border border-border bg-card/40 p-5 shadow-2xs backdrop-blur-xs transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:bg-card/85 hover:shadow-sm"
                        >
                            <div class="pointer-events-none absolute inset-0 rounded-2xl bg-linear-to-br from-primary/5 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100"></div>
                            <div class="relative flex flex-col gap-2">
                                <p
                                    data-lipi=(&project.name_dev)
                                    data-lipi-font="dev-if-same"
                                    class=(format!(
                                        "text-xl font-medium tracking-wide text-foreground transition-colors duration-300 group-hover:text-primary {}",
                                        if *shown == project.name_dev { "font-devanagari" } else { script_font }
                                    ))
                                >
                                    (shown)
                                </p>
                                <p class="text-sm font-semibold text-muted-foreground/90">(&project.name)</p>
                                if let Some(description) = &project.description {
                                    <p class="line-clamp-2 text-sm leading-relaxed text-muted-foreground/75">(description)</p>
                                }
                            </div>
                            <div class="relative mt-5 flex items-center gap-1 text-xs font-semibold text-primary/80 transition-colors duration-300 group-hover:text-primary">
                                <span>"Read Text"</span>
                                icon(
                                    data: iconify_icon!("lucide:arrow-right"),
                                    attrs: attributes! { class="size-3.5 transition-transform duration-300 group-hover:translate-x-0.5" aria-hidden="true" }
                                )
                            </div>
                        </a>
                    }
                </div>

                empty_state(
                    title: "No texts found",
                    attrs: attributes! { data-list-empty="" hidden=(total > 0) },
                    icon_data: iconify_icon!("lucide:book-open"),
                    "Try a different search term, or turn on Typing to search in "
                    <span data-script-name="">(script_name)</span>
                    "."
                )

                pagination(total: total, per_page: PAGE_SIZE, page: 1)
            </div>
        </div>
    })
}
