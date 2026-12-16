//! Pieces shared by the searchable lists (`/texts`, `/lekha`, the sibling jump dialog):
//! the search input group with the transliteration-typing switch, the server-rendered first
//! pagination state, and the empty state. The island's list engine (`client/list.ts`) takes
//! over filtering, ranking and paging in the browser with the Svelte site's search code.

use serde::Serialize;
use topcoat::{
    Result,
    context::Cx,
    icon::{IconData, icon, iconify::iconify_icon},
    runtime::{Signal, signal},
    view::{Child, Unescaped, View, attributes, component, view},
};

use super::primitives::switch;
use super::ui::{
    BUTTON_BASE, BUTTON_GHOST, BUTTON_OUTLINE, INPUT_GROUP, INPUT_GROUP_ADDON, INPUT_GROUP_ADDON_END,
    INPUT_GROUP_ADDON_START, INPUT_GROUP_INPUT, LABEL,
};

/// One entry of bits-ui's pagination (`siblingCount = 1`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PageItem {
    Page(usize),
    Ellipsis,
}

/// `getPageItems` from bits-ui: first, last, current ± 1, ellipses in between.
pub fn page_items(total_pages: usize, current: usize) -> Vec<PageItem> {
    const SIBLINGS: usize = 1;
    let slots = SIBLINGS * 2 + 5;
    if total_pages <= slots {
        return (1..=total_pages).map(PageItem::Page).collect();
    }
    let left = current.saturating_sub(SIBLINGS).max(1);
    let right = (current + SIBLINGS).min(total_pages);
    let show_left = left > 3;
    let show_right = right < total_pages - 2;
    let mut out = Vec::new();
    match (show_left, show_right) {
        (false, true) => {
            out.extend((1..=3 + 2 * SIBLINGS).map(PageItem::Page));
            out.push(PageItem::Ellipsis);
            out.push(PageItem::Page(total_pages));
        }
        (true, false) => {
            out.push(PageItem::Page(1));
            out.push(PageItem::Ellipsis);
            let count = 3 + 2 * SIBLINGS;
            out.extend((total_pages + 1 - count..=total_pages).map(PageItem::Page));
        }
        _ => {
            out.push(PageItem::Page(1));
            out.push(PageItem::Ellipsis);
            out.extend((left..=right).map(PageItem::Page));
            out.push(PageItem::Ellipsis);
            out.push(PageItem::Page(total_pages));
        }
    }
    out
}

/// Pagination markup (`Pagination.*` from shadcn-svelte). The island re-renders it with
/// the same classes after each change.
#[component]
pub async fn pagination(cx: &Cx, total: usize, per_page: usize, page: usize) -> Result<impl View> {
    let total_pages = total.div_ceil(per_page).max(1);
    let items = page_items(total_pages, page);
    // `buttonVariants({ size: 'default', variant: 'ghost', class: 'gap-1 px-2.5' })` after tailwind-merge.
    let nav_button = format!("{} {BUTTON_GHOST} h-9 py-2 has-[>svg]:px-3 px-2.5", BUTTON_BASE.replace(" gap-2 ", " gap-1 "));
    let page_ghost = format!("{BUTTON_BASE} {BUTTON_GHOST} size-9");
    let page_active = format!("{BUTTON_BASE} {BUTTON_OUTLINE} size-9");
    Ok(view! {
        <nav
            role="navigation"
            aria-label="pagination"
            data-slot="pagination"
            data-list-pagination=""
            class="mx-auto flex w-full justify-center border-t border-border/60 pt-3"
            hidden=(total_pages <= 1)
            data-class-active=(&page_active)
            data-class-idle=(&page_ghost)
        >
            // Templates the island clones when it re-renders the page buttons.
            <template data-page-template="">
                <li data-slot="pagination-item">
                    <button type="button" data-page="" data-slot="pagination-link" data-active="false" class=(&page_ghost)></button>
                </li>
            </template>
            <template data-ellipsis-template="">
                <li data-slot="pagination-item">
                    <span aria-hidden="true" data-slot="pagination-ellipsis" class="flex size-9 items-center justify-center">
                        icon(data: iconify_icon!("lucide:ellipsis"), attrs: attributes! { class="size-4" })
                        <span class="sr-only">"More pages"</span>
                    </span>
                </li>
            </template>
            <ul data-slot="pagination-content" class="flex flex-row items-center gap-1">
                <li data-slot="pagination-item">
                    <button type="button" data-page-prev="" aria-label="Go to previous page" class=(format!("{nav_button} sm:ps-2.5")) disabled=(page <= 1)>
                        icon(data: iconify_icon!("lucide:chevron-left"))
                        <span class="hidden sm:block">"Previous"</span>
                    </button>
                </li>
                for item in &items {
                    <li data-slot="pagination-item">
                        match item {
                            PageItem::Ellipsis => {
                                <span aria-hidden="true" data-slot="pagination-ellipsis" class="flex size-9 items-center justify-center">
                                    icon(data: iconify_icon!("lucide:ellipsis"), attrs: attributes! { class="size-4" })
                                    <span class="sr-only">"More pages"</span>
                                </span>
                            }
                            PageItem::Page(n) => {
                                <button
                                    type="button"
                                    data-page=(n.to_string())
                                    data-slot="pagination-link"
                                    data-active=(if *n == page { "true" } else { "false" })
                                    aria-current=(if *n == page { Some("page") } else { None })
                                    class=(if *n == page { &page_active } else { &page_ghost })
                                >
                                    (n.to_string())
                                </button>
                            }
                        }
                    </li>
                }
                <li data-slot="pagination-item">
                    <button type="button" data-page-next="" aria-label="Go to next page" class=(format!("{nav_button} sm:pe-2.5")) disabled=(page >= total_pages)>
                        <span class="hidden sm:block">"Next"</span>
                        icon(data: iconify_icon!("lucide:chevron-right"))
                    </button>
                </li>
            </ul>
        </nav>
    })
}

/// Search input with the "Typing" switch (`InputGroup` in the browsers).
#[component]
pub async fn search_group(
    cx: &Cx,
    id: &str,
    placeholder: &str,
    aria_label: &str,
    typing: &Signal<bool>,
    /// Script name for the switch title.
    script_name: &str,
    #[default] group_class: &str,
    /// Shows the "Typing" label next to the switch (list pages, not the jump dialog).
    #[default] show_label: bool,
) -> Result<impl View> {
    let switch_id = format!("{id}-typing-switch");
    let title = format!("{script_name} transliteration typing (Alt+X)");
    Ok(view! {
        <div data-slot="input-group" role="group" class=(format!("{INPUT_GROUP} {}", if group_class.is_empty() { "h-9" } else { group_class }))>
            <div role="group" data-slot="input-group-addon" data-align="inline-start" data-addon-focus="" class=(format!("{INPUT_GROUP_ADDON} {INPUT_GROUP_ADDON_START} pl-2.5"))>
                icon(data: iconify_icon!("lucide:search"), attrs: attributes! { class="size-4 text-muted-foreground" aria-hidden="true" })
            </div>
            <input
                id=(id)
                data-slot="input-group-control"
                data-list-search=""
                data-typing-switch=(&switch_id)
                class=(INPUT_GROUP_INPUT)
                placeholder=(placeholder)
                aria-label=(aria_label)
                autocomplete="off"
            >
            <div
                role="group"
                data-slot="input-group-addon"
                data-align="inline-end"
                class=(format!("{INPUT_GROUP_ADDON} {INPUT_GROUP_ADDON_END} cursor-default gap-2 border-s border-border/50 ps-3 pe-2.5"))
                title=(if show_label { None } else { Some(title.as_str()) })
                data-script-title=(if show_label { None } else { Some("transliteration typing (Alt+X)") })
            >
                if show_label {
                    <label for=(&switch_id) data-slot="label" class=(format!("{LABEL} flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground select-none"))>
                        icon(data: iconify_icon!("lucide:keyboard"), attrs: attributes! { class="size-3.5" aria-hidden="true" })
                        "Typing"
                    </label>
                } else {
                    icon(data: iconify_icon!("lucide:keyboard"), attrs: attributes! { class="size-3.5 text-muted-foreground" aria-hidden="true" })
                }
                switch(
                    checked: typing,
                    attrs: attributes! {
                        id=(&switch_id)
                        title=(&title)
                        data-script-title="transliteration typing (Alt+X)"
                        aria-label=(if show_label { None } else { Some("Transliteration typing") })
                    }
                )
            </div>
        </div>
    })
}

/// Fresh "typing off" signal for a list (Typing is off by default, like the Svelte site).
#[track_caller]
pub fn typing_signal(cx: &Cx) -> Signal<bool> {
    signal(cx, || false)
}

/// `Empty` block with an icon, title and description.
#[component]
pub async fn empty_state(
    cx: &Cx,
    title: &str,
    icon_data: IconData,
    #[default] attrs: topcoat::view::Attributes,
    #[default] child: Child<'_>,
) -> Result<impl View> {
    use super::ui::{EMPTY, EMPTY_DESCRIPTION, EMPTY_HEADER, EMPTY_MEDIA_ICON, EMPTY_TITLE};
    Ok(view! {
        <div data-slot="empty" class=(format!("{EMPTY} border border-dashed border-border/60 bg-muted/20 py-12")) (attrs)>
            <div data-slot="empty-header" class=(EMPTY_HEADER)>
                <div data-slot="empty-icon" data-variant="icon" class=(EMPTY_MEDIA_ICON)>
                    icon(data: icon_data, attrs: attributes! { aria-hidden="true" })
                </div>
                <div data-slot="empty-title" class=(EMPTY_TITLE)>(title)</div>
                <div data-slot="empty-description" class=(EMPTY_DESCRIPTION)>(child)</div>
            </div>
        </div>
    })
}

/// Serializes island data for `<script type="application/json">` (escapes `<`).
pub fn json_script<T: Serialize>(value: &T) -> Unescaped<String> {
    let json = serde_json::to_string(value).unwrap_or_else(|_| "null".to_owned());
    Unescaped::new_unchecked(json.replace('<', "\\u003c"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use PageItem::*;

    #[test]
    fn page_items_match_bits_ui() {
        assert_eq!(page_items(3, 1), vec![Page(1), Page(2), Page(3)]);
        assert_eq!(page_items(10, 1), vec![Page(1), Page(2), Page(3), Page(4), Page(5), Ellipsis, Page(10)]);
        assert_eq!(page_items(10, 5), vec![Page(1), Ellipsis, Page(4), Page(5), Page(6), Ellipsis, Page(10)]);
        assert_eq!(page_items(10, 10), vec![Page(1), Ellipsis, Page(6), Page(7), Page(8), Page(9), Page(10)]);
        assert_eq!(page_items(10, 4), vec![Page(1), Page(2), Page(3), Page(4), Page(5), Ellipsis, Page(10)]);
    }
}
