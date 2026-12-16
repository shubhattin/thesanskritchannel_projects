//! Per-page `<head>` tags. Port of `site/src/components/tags/MetaTags.svelte`.
//!
//! Each page declares `#[page(with(PageMeta::new(…)))]`; the root layout calls it and renders
//! title, canonical, robots, description, keywords, Open Graph and Twitter tags.

use topcoat::{
    Result,
    context::{AsyncCxFn, BoxCxFn, Cx, try_context},
    router::request::{original_headers, original_uri},
    view::{View, component, view},
};

/// Same default share image as the Svelte site.
const SHARE_IMAGE_URL: &str =
    "https://cdn.jsdelivr.net/gh/shubhattin/thesanskritchannel_projects@latest/others/project_images/share_image.jpg";
const SHARE_IMAGE_WIDTH: &str = "512";
const SHARE_IMAGE_HEIGHT: &str = "215";

#[derive(Debug, Clone, Default)]
pub struct Meta {
    pub title: String,
    pub description: Option<String>,
    pub keywords: Vec<String>,
    pub robots: Option<String>,
}

impl Meta {
    pub fn new(title: impl Into<String>) -> Self {
        Self { title: title.into(), ..Self::default() }
    }

    pub fn description(mut self, description: impl Into<String>) -> Self {
        self.description = Some(description.into());
        self
    }

    pub fn keywords(mut self, keywords: impl IntoIterator<Item = impl Into<String>>) -> Self {
        self.keywords = keywords.into_iter().map(Into::into).collect();
        self
    }

    pub fn noindex(mut self, noindex: bool) -> Self {
        self.robots = noindex.then(|| "noindex".to_owned());
        self
    }

    /// The error page's tags (`+error.svelte`).
    pub fn error(not_found: bool) -> Self {
        if not_found {
            Self::new("Page not found — The Sanskrit Channel")
                .description("The route does not match a known text or section yet.")
        } else {
            Self::new("Error — The Sanskrit Channel")
                .description("An unexpected error occurred while loading this page.")
        }
    }
}

/// Route context: computes a page's [`Meta`] for the request.
pub struct PageMeta(BoxCxFn<Meta>);

impl PageMeta {
    pub fn new(f: impl AsyncCxFn<Meta>) -> Self {
        Self(BoxCxFn::new(f))
    }

    pub fn fixed(meta: fn() -> Meta) -> Self {
        Self(BoxCxFn::boxed(move |_cx| Box::pin(async move { meta() })))
    }
}

/// `{origin}{pathname}` of the request, like `page.url` in SvelteKit.
pub fn canonical_url(cx: &Cx) -> String {
    let headers = original_headers(cx);
    let host = headers
        .get("x-forwarded-host")
        .or_else(|| headers.get(http::header::HOST))
        .and_then(|h| h.to_str().ok())
        .unwrap_or("localhost");
    let proto = headers
        .get("x-forwarded-proto")
        .and_then(|h| h.to_str().ok())
        .unwrap_or(if host.starts_with("localhost") || host.starts_with("127.") { "http" } else { "https" });
    format!("{proto}://{host}{}", original_uri(cx).path())
}

/// Resolves the current page's meta (the error meta when the route has none).
pub async fn page_meta(cx: &Cx) -> Meta {
    match try_context::<PageMeta>(cx) {
        Some(PageMeta(f)) => f.call(cx).await,
        None => Meta::error(true),
    }
}

#[component]
pub async fn meta_tags(cx: &Cx, meta: &Meta) -> Result<impl View> {
    let canonical = canonical_url(cx);
    let keywords: Vec<&str> = meta.keywords.iter().map(|k| k.trim()).filter(|k| !k.is_empty()).collect();
    let keywords = keywords.join(", ");
    Ok(view! {
        <title>(&meta.title)</title>
        <link rel="canonical" href=(&canonical)>
        if let Some(robots) = &meta.robots {
            <meta name="robots" content=(robots)>
        }
        <meta property="og:title" content=(&meta.title)>
        <meta property="og:site_name" content="The Sanskrit Channel">
        <meta property="og:url" content=(&canonical)>
        <meta property="og:type" content="website">
        <meta name="twitter:title" content=(&meta.title)>
        <meta name="twitter:card" content="summary_large_image">
        if let Some(description) = &meta.description {
            <meta name="description" content=(description)>
            <meta property="og:description" content=(description)>
            <meta name="twitter:description" content=(description)>
        }
        if !keywords.is_empty() {
            <meta name="keywords" content=(&keywords)>
        }
        <meta property="og:image" content=(SHARE_IMAGE_URL)>
        <meta property="og:image:width" content=(SHARE_IMAGE_WIDTH)>
        <meta property="og:image:height" content=(SHARE_IMAGE_HEIGHT)>
        <meta name="twitter:image" content=(SHARE_IMAGE_URL)>
    })
}
