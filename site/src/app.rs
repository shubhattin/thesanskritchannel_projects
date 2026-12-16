//! Module-routed pages; the module tree is the URL tree.
//!
//! - `/` home ([`home`]), `/texts`, `/lekha`, `/lekha/{slug}`, `/support`
//! - `/{key}` and `/{key}/{*slug}`: the text reader
//! - `/api/cache/*`: in-memory cache invalidation for the admin app
//! - `/sitemap-index.xml`, `/sitemap-{n}.xml`: served by the [`sitemaps`] layer

pub mod api;
pub mod key;
pub mod lekha;
pub mod support;
pub mod texts;

use topcoat::{
    Result,
    asset::{AssetBundle, RouterBuilderAssetExt},
    context::Cx,
    cookie::CookieLayer,
    router::{
        Body, LayerFn, Next, Router, RouterBuilderDirectoryExt, RouterBuilderDiscoverExt, Slot, StatusCode,
        error::{NotFoundError, RedirectError}, layout, module_router, page,
    },
    runtime::RuntimeLayer,
    tailwind,
    view::{View, error_boundary, view},
};

use crate::components::shell::{footer, header, route_progress};
use crate::meta::{Meta, PageMeta, meta_tags, page_meta};
use crate::pages::home::home_view;
use crate::state::AppState;

/// Where the Topcoat asset bundle lives (next to the executable for `topcoat dev`).
pub fn router(state: AppState) -> Router {
    module_router!()
        .discover()
        .with(state)
        .assets(AssetBundle::load().expect("asset bundle next to the executable (run `topcoat dev`)"))
        // `public/` is the CDN root on deploys; locally the app serves it.
        .serve_dir("/icons/{*file}", "./public/icons")
        .serve_dir("/fonts/{*file}", "./public/fonts")
        .serve_dir("/_client/{*file}", "./public/_client")
        .layer(LayerFn::new(None::<&topcoat::router::Path>, sitemaps))
        .layer(CookieLayer::new())
        // Register the runtime after the application layers so reruns use them too.
        .layer(RuntimeLayer::new())
        .build()
}

/// `/sitemap-index.xml` and `/sitemap-{n}.xml` (the router has no in-segment parameters).
fn sitemaps<'a>(cx: &'a Cx, body: Body, next: Next<'a>) -> topcoat::router::LayerFuture<'a> {
    Box::pin(async move {
        let path = topcoat::router::request::uri(cx).path().to_owned();
        if let Some(response) = crate::pages::sitemap::respond(cx, &path).await {
            return Ok(response);
        }
        next.run(cx, body).await
    })
}

/// Inline boot script from the Svelte `app.html`: applies the stored theme before paint.
const THEME_BOOT: &str = r#"(() => {
  const storageKey = 'tsc-site-theme';
  try {
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    let stored = null;
    try {
      stored = localStorage.getItem(storageKey);
    } catch {}
    const shouldUseDark = stored === 'dark' || (stored !== 'light' && mql.matches);
    document.documentElement.classList.toggle('dark', shouldUseDark);
    document.documentElement.style.colorScheme = shouldUseDark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', shouldUseDark ? '#1a1625' : '#f7f2eb');
  } catch {}
})();"#;

#[layout]
async fn root(cx: &Cx, slot: Slot<'_>) -> Result<impl View> {
    let meta = page_meta(cx).await;
    let config = crate::state::state(cx).config.clone();
    let posthog = config.is_prod.then(|| config.posthog_key.clone()).flatten();
    let posthog_url = config.posthog_url.clone();
    Ok(view! {
        <!DOCTYPE html>
        <html lang="en" class="dark" style="color-scheme: dark">
            <head>
                <meta charset="utf-8">
                <meta name="viewport" content="width=device-width, initial-scale=1">
                <meta name="theme-color" content="#f7f2eb">
                <script>(topcoat::view::Unescaped::new_unchecked(THEME_BOOT))</script>
                meta_tags(meta: &meta)
                <link rel="icon" type="image/x-icon" href="/favicon.ico" sizes="any">
                <link rel="preconnect" href="https://fonts.googleapis.com">
                <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous">
                <link
                    href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Oxanium:wght@400;500;600;700&display=swap"
                    rel="stylesheet"
                    fetchpriority="high"
                >
                <link rel="stylesheet" href=(tailwind::stylesheet!())>
                <script type="module" src="/_client/main.js"></script>
                if let Some(key) = &posthog {
                    <meta name="tsc-posthog-key" content=(key)>
                    <meta name="tsc-posthog-url" content=(&posthog_url)>
                }
                topcoat::runtime::script()
                topcoat::dev::script()
            </head>
            <body class="bg-background">
                route_progress()
                <a href="#main-content" class="skip-link">"Skip to Main Content"</a>
                <div class="flex min-h-screen flex-col">
                    header()
                    <main id="main-content" class="flex-1" tabindex="-1">
                        error_boundary(
                            fallback: |error| {
                                // Redirects (old keys, numeric routes) keep their response.
                                if error.downcast_ref::<RedirectError>().is_some() {
                                    return Err(error);
                                }
                                let not_found = error.downcast_ref::<NotFoundError>().is_some();
                                if !not_found {
                                    eprintln!("[site] page error: {error}");
                                    crate::posthog::capture_exception(cx, &error.to_string(), "handle", 500);
                                }
                                Ok(view! {
                                    (if not_found { StatusCode::NOT_FOUND } else { StatusCode::INTERNAL_SERVER_ERROR })
                                    crate::pages::error::error_view(not_found: not_found)
                                })
                            },
                            (slot)
                        )
                    </main>
                    footer()
                </div>
            </body>
        </html>
    })
}

fn home_meta() -> Meta {
    Meta::new("The Sanskrit Channel — Explore Authentic Sanskrit Literature")
        .description(
            "Discover ancient Sanskrit texts, learn Indian scripts, and explore tools for Sanskrit learning. Read Valmiki Ramayanam, Bhagavad Gita, and more in multiple scripts.",
        )
        .keywords([
            "Sanskrit",
            "Sanskrit literature",
            "Sanskrit texts",
            "Indian scripts",
            "Valmiki Ramayanam",
            "Bhagavad Gita",
            "Sanskrit learning",
            "The Sanskrit Channel",
        ])
}

/// `/`: hero, tools, featured texts, latest lekha posts, support call-to-action.
#[page(with(PageMeta::fixed(home_meta)))]
pub async fn home(cx: &Cx) -> Result<impl View> {
    Ok(view! { home_view() })
}
