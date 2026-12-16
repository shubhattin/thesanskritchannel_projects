//! The Sanskrit Channel public site, as one Topcoat app.
//!
//! - [`app`]: module-routed pages (the module tree is the URL tree) and the root layout.
//! - [`pages`]: page bodies; [`components`]: UI primitives and site chrome.
//! - [`features`]: server logic (text routes, lekha, markdown, sitemaps); [`data`]: Postgres,
//!   Redis cache and the in-memory project registry; [`lipi`]: scripts and transliteration.

pub mod app;
pub mod components;
pub mod data;
pub mod features;
pub mod lipi;
pub mod meta;
pub mod pages;
pub mod posthog;
pub mod prefs;
pub mod state;

pub use app::router;
pub use state::AppState;
