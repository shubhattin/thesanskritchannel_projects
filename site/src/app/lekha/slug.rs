//! `/lekha/{slug}`: one post. Port of `routes/lekha/[slug]` + `LekhaCodeBlockCopy.svelte`.
//!
//! The markdown is rendered on the server for the viewing script. Changing the script reruns
//! this page on the server (the script signal is read here), like the Svelte page's
//! `invalidate('site:prefs')` re-fetch.

use topcoat::{
    Result,
    context::{Cx, memoize},
    router::{
        error::{not_found, redirect_permanent},
        module_param, page,
    },
    view::{Unescaped, View, view},
};

use crate::components::script_select::main_text_script_selector;
use crate::components::shell::LINK;
use crate::components::ui::{BADGE_BASE, BADGE_SECONDARY};
use crate::features::lekha::{LekhaOutcome, load_lekha_entry};
use crate::lipi;
use crate::meta::{Meta, PageMeta};
use crate::pages::format::{format_date, iso_date};
use crate::prefs;
use crate::state::state;

module_param!(pub slug);

enum Loaded {
    Entry(Box<crate::features::lekha::LekhaEntry>),
    Redirect(String),
    NotFound,
    Error(String),
}

#[memoize]
async fn load(cx: &Cx, slug: &str, script_id: i32) -> Loaded {
    match load_lekha_entry(state(cx), slug, script_id).await {
        Ok(LekhaOutcome::Entry(entry)) => Loaded::Entry(entry),
        Ok(LekhaOutcome::Redirect(to)) => Loaded::Redirect(to),
        Ok(LekhaOutcome::NotFound) => Loaded::NotFound,
        Err(error) => Loaded::Error(error.to_string()),
    }
}

async fn meta(cx: &Cx) -> Meta {
    match load(cx, slug(cx), prefs::script_id(cx)).await {
        Loaded::Entry(entry) => {
            let mut meta = Meta::new(format!("{} — Lekha", entry.title)).keywords(entry.tags.clone()).noindex(!entry.listed);
            meta.description = entry.description.clone();
            meta
        }
        Loaded::Error(_) => Meta::error(false),
        _ => Meta::error(true),
    }
}

#[page(with(PageMeta::new(meta)))]
pub async fn post(cx: &Cx) -> Result<impl View> {
    // Tracked read: a script change in the browser reruns this page with the new script
    // (the island has already written the cookie that `prefs::script_id` reads).
    let script = prefs::script_signal(cx);
    let _ = script.get();
    let script_id = prefs::script_id(cx);
    let script_font = lipi::script_font_class(script_id);
    let path = topcoat::router::request::uri(cx).path().to_owned();
    let entry = match load(cx, slug(cx), script_id).await {
        Loaded::Entry(entry) => (**entry).clone(),
        Loaded::Redirect(to) if *to != path => return Err(redirect_permanent(to).into()),
        Loaded::Error(error) => return Err(crate::data::DataError::new(error.clone()).into()),
        _ => return Err(not_found().into()),
    };
    let badge = format!("{BADGE_BASE} {BADGE_SECONDARY} font-normal");
    let title_class = format!(
        "text-3xl font-semibold tracking-tight text-balance sm:text-4xl {}",
        if entry.title_in_script { script_font } else { "" }
    );
    let description_class =
        format!("mt-4 text-lg text-muted-foreground {}", if entry.description_in_script { script_font } else { "" });
    let description = entry.description.clone().filter(|d| !d.is_empty());
    let published_iso = entry.published_at.map(iso_date).unwrap_or_default();
    let published_text = entry.published_at.map(format_date).unwrap_or_default();
    let markdown_class = format!(
        "lekha-markdown {script_font} prose max-w-none prose-neutral dark:prose-invert prose-headings:font-semibold prose-headings:text-foreground prose-a:text-primary"
    );
    let html = Unescaped::new_unchecked(entry.html.clone());

    Ok(view! {
        <article class="mx-auto max-w-3xl px-4 py-12 sm:px-6">
            <p class="mb-8 text-sm text-muted-foreground">
                <a href="/lekha" data-topcoat-link=(LINK) class="inline-flex items-center gap-1.5 text-primary transition-colors hover:text-primary/90 hover:underline">
                    <span aria-hidden="true" class="select-none">"←"</span>
                    "All posts"
                </a>
            </p>
            <header class="mb-10 border-b border-border pb-8">
                <h1 class=(&title_class)>
                    (&entry.title)
                </h1>
                if let Some(description) = &description {
                    <p class=(&description_class)>
                        (description)
                    </p>
                }
                <div class="mt-4 flex flex-col gap-6 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
                    <div class="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        <time datetime=(&published_iso)>(&published_text)</time>
                    </div>
                    if entry.has_script_indicator {
                        main_text_script_selector(script: &script)
                    }
                </div>
            </header>
            <div
                data-lekha-markdown=""
                class=(&markdown_class)
            >
                // Sanitized by the markdown pipeline (ammonia, DOMPurify's policy).
                (html)
            </div>
            <div role="status" class="sr-only" aria-live="polite" data-copy-status=""></div>
            if !entry.tags.is_empty() {
                <footer class="mt-10 border-t border-border pt-6">
                    <h2 class="mb-3 text-sm font-medium text-muted-foreground">"Tags"</h2>
                    <ul class="flex flex-wrap gap-2">
                        for tag in &entry.tags {
                            <li><span data-slot="badge" class=(&badge)>(tag)</span></li>
                        }
                    </ul>
                </footer>
            }
            <p class="mt-12 text-sm text-muted-foreground">
                <a href="/lekha" data-topcoat-link=(LINK) class="inline-flex items-center gap-1.5 text-primary transition-colors hover:text-primary/90 hover:underline">
                    <span aria-hidden="true" class="select-none">"←"</span>
                    "All posts"
                </a>
            </p>
        </article>
    })
}
