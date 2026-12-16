//! Script and translation-language selectors. Ports of `ScriptSelector.svelte`,
//! `MainTextScriptSelector.svelte` and `LanguageSelect.svelte`.
//!
//! The selected script lives in a `Signal<String>`; choosing one also calls the island
//! (`window.tscSite.setScript`), which writes the `site_script_id` cookie and transliterates
//! the page's `[data-lipi]` text in the browser, like the Svelte site did with lipilekhika.

use topcoat::{
    Result,
    context::Cx,
    icon::{icon, iconify::iconify_icon},
    runtime::{Event, Signal},
    view::{View, attributes, component, element_id, view},
};

use super::primitives::{select_content, select_item, select_label, select_trigger};
use crate::lipi::{self, LANGS, SCRIPT_CATEGORIES};

/// Avatar circle with the script's first letter (`Avatar.Root` + `Avatar.Fallback`).
fn avatar_class() -> &'static str {
    "relative flex size-8 shrink-0 overflow-hidden rounded-full"
}

/// The script dropdown (`ScriptSelector.svelte`).
#[component]
pub async fn script_selector(cx: &Cx, script: &Signal<String>) -> Result<impl View> {
    let id = element_id(cx);
    Ok(view! {
        select_trigger(
            target: &id,
            attrs: attributes! {
                class="h-8 w-48 gap-x-0 space-x-0 border-border/50 bg-background/50 text-sm"
                aria-label="Script"
            },
            <span data-slot="avatar" class=(avatar_class())>
                <span data-slot="avatar-fallback" class="flex size-full items-center justify-center rounded-full bg-muted">
                    for (name, _) in lipi::SCRIPTS.iter().copied() {
                        <span class="contents" :hidden=$(script.get() != name)>(lipi::script_avatar(name))</span>
                    }
                </span>
            </span>
            $(script.get())
        )
        select_content(
            id: &id,
            attrs: attributes! { class="max-h-96" },
            for (category, scripts) in SCRIPT_CATEGORIES.iter().copied() {
                <div role="group" data-slot="select-group">
                    select_label((category))
                    for name in scripts.iter().copied() {
                        select_item(
                            value: name,
                            selected: $(script.get() == name),
                            attrs: attributes! {
                                aria-label=(name)
                                @click=$(|_e: Event| {
                                    let next = name.to_owned();
                                    if script.get() != next {
                                        // Cookie first: a server rerun triggered by the signal must see it.
                                        let _js = raw!("window.tscSite?.setScript(${next}.toString())", ());
                                        script.set(next);
                                    }
                                })
                            },
                            <span data-slot="avatar" class=(avatar_class())>
                                <span data-slot="avatar-fallback" class="flex size-full items-center justify-center rounded-full bg-muted">
                                    (lipi::script_avatar(name))
                                </span>
                            </span>
                            (name)
                        )
                    }
                </div>
            }
        )
    })
}

/// "Script" label + selector (`MainTextScriptSelector.svelte`). `compact` drops the label.
#[component]
pub async fn main_text_script_selector(cx: &Cx, script: &Signal<String>, #[default] compact: bool) -> Result<impl View> {
    Ok(view! {
        <div class=(if compact { "" } else { "flex flex-col gap-2" })>
            if !compact {
                <div class="flex items-center gap-2">
                    icon(data: iconify_icon!("lucide:pen-line"), attrs: attributes! { class="size-4 text-muted-foreground" aria-hidden="true" })
                    <p class="text-sm text-muted-foreground">"Script"</p>
                </div>
            }
            script_selector(script: script)
        </div>
    })
}

/// Translation dropdown (`LanguageSelect.svelte`). Choosing a language writes the
/// `site_lang_id` cookie, switches to that language's script (if it has one) and sets `lang`,
/// which re-renders the text shard with the translation.
#[component]
pub async fn language_select(
    cx: &Cx,
    available_lang_ids: &[i32],
    lang: &Signal<String>,
    script: &Signal<String>,
    /// Multimedia language tab: follows the translation when the media has that language.
    media_lang: &Signal<String>,
    media_lang_ids: &[i32],
) -> Result<impl View> {
    let id = element_id(cx);
    // (value, label, script of the language or "", media has this language)
    let mut options: Vec<(String, &'static str, String, bool)> =
        vec![(lipi::NONE_LANG_ID.to_string(), "-- Select --", String::new(), false)];
    for (name, lang_id) in LANGS.iter().copied() {
        if available_lang_ids.contains(&lang_id) {
            let mapped = lipi::script_for_lang_id(lang_id).unwrap_or("").to_owned();
            options.push((lang_id.to_string(), name, mapped, media_lang_ids.contains(&lang_id)));
        }
    }

    Ok(view! {
        <div class="flex flex-col gap-2">
            <div class="flex items-center gap-2">
                icon(data: iconify_icon!("lucide:languages"), attrs: attributes! { class="size-4 text-muted-foreground" aria-hidden="true" })
                <p class="text-sm text-muted-foreground">"Translation"</p>
            </div>
            select_trigger(
                target: &id,
                attrs: attributes! { class="h-9 w-40 px-3 py-2 text-sm" aria-label="Translation" },
                <span data-slot="select-value">
                    for (value, label, _, _) in options.clone() {
                        <span class="contents" :hidden=$(lang.get() != value)>(label)</span>
                    }
                </span>
            )
            select_content(
                id: &id,
                for (value, label, mapped, media_has) in options.clone() {
                    select_item(
                        value: &value,
                        selected: $(lang.get() == value),
                        attrs: attributes! {
                            @click=$(|_e: Event| {
                                let next = value.to_owned();
                                let mapped = mapped.to_owned();
                                let _js = raw!(
                                    "window.tscSite?.setLang(${next}.toString(), ${mapped}.toString())",
                                    ()
                                );
                                if !mapped.is_empty() {
                                    if script.get() != mapped {
                                        script.set(mapped);
                                    }
                                }
                                if media_has {
                                    media_lang.set(next.clone());
                                }
                                lang.set(next);
                            })
                        },
                        (label)
                    )
                }
            )
        </div>
    })
}
