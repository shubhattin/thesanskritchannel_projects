//! Interactive primitives matching the bits-ui components the Svelte site used.
//!
//! State lives in Topcoat signals (selected value, open flags). Browser behaviour that bits-ui
//! implemented in JS and the platform lacks comes from the client island (`client/`):
//! floating-panel placement with flipping (`data-floating`), listbox keyboard navigation and
//! highlight (`role="listbox"`), scroll lock while a select is open, and modal `<dialog>`
//! sync (`data-modal`). Open/close itself uses the Popover API (light dismiss, Escape) and
//! `showModal()` (focus trap, inert page).

use topcoat::{
    Result,
    context::Cx,
    icon::{icon, iconify::iconify_icon},
    runtime::{Event, Expr, Signal, expr},
    view::{Attributes, Child, View, attributes, class, component, view},
};

use super::ui::{
    DIALOG_CLOSE, DIALOG_CONTENT, POPOVER_CONTENT, SELECT_CONTENT, SELECT_ITEM, SELECT_LABEL, SELECT_TRIGGER,
    SWITCH_ROOT, SWITCH_THUMB,
};

/// `Select.Trigger`: opens the listbox `target`. Children are the shown value.
#[component]
pub async fn select_trigger(
    cx: &Cx,
    target: &str,
    #[default] mut attrs: Attributes,
    #[default] child: Child<'_>,
) -> Result<impl View> {
    let extra = attrs.remove("class");
    let has_width = format!("{extra:?}").split(|c: char| !(c.is_alphanumeric() || c == '-' || c == ':'))
        .any(|token| token.starts_with("w-") || token.contains(":w-"));
    let width = if has_width { "" } else { "w-fit" };
    Ok(view! {
        <button
            type="button"
            popovertarget=(target)
            aria-haspopup="listbox"
            aria-expanded="false"
            data-state="closed"
            data-slot="select-trigger"
            data-size="default"
            class=(class!(SELECT_TRIGGER, width, extra))
            (attrs)
        >
            (child)
            icon(
                data: iconify_icon!("lucide:chevron-down"),
                attrs: attributes! { class="size-4 opacity-50" aria-hidden="true" }
            )
        </button>
    })
}

/// `Select.Content`: a popover listbox placed under its trigger.
#[component]
pub async fn select_content(
    cx: &Cx,
    id: &str,
    #[default] mut attrs: Attributes,
    #[default] child: Child<'_>,
) -> Result<impl View> {
    Ok(view! {
        <div
            id=(id)
            popover="auto"
            role="listbox"
            data-floating=""
            data-side="bottom"
            data-align="start"
            data-scroll-lock=""
            data-state="closed"
            data-slot="select-content"
            tabindex="-1"
            class=(class!(SELECT_CONTENT, attrs.remove("class")))
            (attrs)
        >
            (child)
        </div>
    })
}

/// `Select.Label` heading a group of items.
#[component]
pub async fn select_label(cx: &Cx, #[default] child: Child<'_>) -> Result<impl View> {
    Ok(view! { <div data-slot="select-label" class=(SELECT_LABEL)>(child)</div> })
}

/// `Select.Item`: shows a check when `selected` is true. Pass the click handler that sets
/// the value in `attrs` (`@click`); the island closes the listbox afterwards.
#[component]
pub async fn select_item(
    cx: &Cx,
    value: &str,
    #[into] selected: Expr<bool>,
    #[default] mut attrs: Attributes,
    #[default] child: Child<'_>,
) -> Result<impl View> {
    let checked = selected.clone();
    Ok(view! {
        <div
            role="option"
            tabindex="-1"
            data-value=(value)
            data-slot="select-item"
            :aria-selected=$(if selected { "true" } else { "false" })
            class=(class!(SELECT_ITEM, attrs.remove("class")))
            (attrs)
        >
            <span class="absolute end-2 flex size-3.5 items-center justify-center">
                <span class="contents" :hidden=$(!checked)>
                    icon(data: iconify_icon!("lucide:check"), attrs: attributes! { class="size-4" })
                </span>
            </span>
            (child)
        </div>
    })
}

/// `Popover.Trigger` as a plain button.
#[component]
pub async fn popover_trigger(
    cx: &Cx,
    target: &str,
    #[default] mut attrs: Attributes,
    #[default] child: Child<'_>,
) -> Result<impl View> {
    Ok(view! {
        <button
            type="button"
            popovertarget=(target)
            aria-haspopup="dialog"
            aria-expanded="false"
            data-state="closed"
            class=(class!(attrs.remove("class")))
            (attrs)
        >
            (child)
        </button>
    })
}

/// `Popover.Content`. `side` / `align` follow bits-ui (`bottom` / `center` by default).
#[component]
pub async fn popover_content(
    cx: &Cx,
    id: &str,
    #[default] align: Option<&'static str>,
    #[default] mut attrs: Attributes,
    #[default] child: Child<'_>,
) -> Result<impl View> {
    Ok(view! {
        <div
            id=(id)
            popover="auto"
            role="dialog"
            data-floating=""
            data-side="bottom"
            data-align=(align.unwrap_or("center"))
            data-state="closed"
            data-slot="popover-content"
            tabindex="-1"
            class=(class!(POPOVER_CONTENT, attrs.remove("class")))
            (attrs)
        >
            (child)
        </div>
    })
}

/// A modal dialog (`Dialog.Root` + `Dialog.Content` with its close button).
///
/// `open` drives `showModal()` / `close()` through the island; closing from the browser
/// (Escape, backdrop, the X button) calls `on_close` via the dialog's `close` event.
#[component]
pub async fn modal(
    cx: &Cx,
    open: &Signal<bool>,
    #[default] mut attrs: Attributes,
    #[default] child: Child<'_>,
) -> Result<impl View> {
    let open_attr = expr!(if open.get() { "true" } else { "false" });
    // A display utility on a closed <dialog> would show it: only `open:` variants here.
    let extra = attrs.remove("class");
    let caller_class = format!("{extra:?}");
    let display = if caller_class.contains("open:flex") { "" } else { "open:grid" };
    Ok(view! {
        <dialog
            data-modal=""
            role="dialog"
            aria-modal="true"
            :data-open=(open_attr)
            data-slot="dialog-content"
            class=(class!(DIALOG_CONTENT, display, "m-0 text-foreground", extra))
            @close=$(|_e: Event| open.set(false))
            (attrs)
        >
            (child)
            <button type="button" data-dialog-close="" class=(DIALOG_CLOSE) @click=$(|_e: Event| open.set(false))>
                icon(data: iconify_icon!("lucide:x"))
                <span class="sr-only">"Close"</span>
            </button>
        </dialog>
    })
}

/// `Switch` bound to a boolean signal.
#[component]
pub async fn switch(cx: &Cx, checked: &Signal<bool>, #[default] attrs: Attributes) -> Result<impl View> {
    let state = expr!(if checked.get() { "checked" } else { "unchecked" });
    let thumb_state = state.clone();
    Ok(view! {
        <button
            type="button"
            role="switch"
            data-slot="switch"
            :aria-checked=$(if checked.get() { "true" } else { "false" })
            :data-state=(state)
            class=(SWITCH_ROOT)
            @click=$(|_e: Event| checked.toggle())
            (attrs)
        >
            <span data-slot="switch-thumb" :data-state=(thumb_state) class=(SWITCH_THUMB)></span>
        </button>
    })
}
