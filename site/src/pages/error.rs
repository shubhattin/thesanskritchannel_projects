//! Not-found / error body (`+error.svelte`).

use topcoat::{Result, context::Cx, view::{View, component, view}};

#[component]
pub async fn error_view(cx: &Cx, not_found: bool) -> Result<impl View> {
    let status = if not_found { "404" } else { "500" };
    Ok(view! {
        <div class="mx-auto flex w-full max-w-3xl flex-col items-start justify-center gap-6 px-4 py-10 sm:px-6">
            <p class="text-sm tracking-[0.2em] text-muted-foreground uppercase">(status)</p>
            <div class="space-y-3">
                <h1 class="text-4xl font-semibold tracking-tight">
                    (if not_found { "Page not found" } else { "Something went wrong" })
                </h1>
                <p class="text-base text-muted-foreground">
                    (if not_found {
                        "The route does not match a known text or section yet."
                    } else {
                        "An unexpected error occurred while loading this page."
                    })
                </p>
            </div>
            <a class="rounded-md border px-4 py-2 hover:bg-accent hover:text-accent-foreground" href="/">"Return home"</a>
        </div>
    })
}
