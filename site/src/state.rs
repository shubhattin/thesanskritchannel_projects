//! Application state stored in the router context (`context::<AppState>(cx)`).

use std::sync::Arc;

use sqlx::{postgres::PgPoolOptions, PgPool};
use topcoat::context::{context, Cx};

use crate::data::cache::Redis;
use crate::data::registry::Registry;

/// Environment configuration (`site/.env`, same names as the SvelteKit site).
#[derive(Debug, Clone)]
pub struct Config {
    pub database_url: String,
    pub upstash_url: Option<String>,
    pub upstash_token: Option<String>,
    pub better_auth_url: String,
    pub posthog_key: Option<String>,
    pub posthog_url: String,
    /// Production mode: Redis caching on, PostHog on. Debug builds default to off,
    /// release builds to on; `TSC_SITE_PROD=0|1` overrides.
    pub is_prod: bool,
}

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        // Same resolution as `resolveDbUrl` in `app/src/effect/config.ts`.
        let database_url = match env("DB_MODE").as_deref() {
            Some("PROD") => env("PG_DATABASE_URL1"),
            Some("PREVIEW") => env("PG_DATABASE_URL2"),
            Some(_) => None,
            None => env("PG_DATABASE_URL"),
        }
        .ok_or("missing PG_DATABASE_URL (or DB_MODE variant)")?;

        let is_prod = match env("TSC_SITE_PROD").as_deref() {
            Some("1" | "true") => true,
            Some("0" | "false") => false,
            _ => !cfg!(debug_assertions),
        };

        let upstash_url = env("UPSTASH_REDIS_REST_URL");
        let upstash_token = env("UPSTASH_REDIS_REST_TOKEN");
        if upstash_url.is_none() || upstash_token.is_none() {
            eprintln!("[site] missing UPSTASH_REDIS_REST_URL / TOKEN — cache will miss to DB");
        }

        Ok(Self {
            database_url,
            upstash_url,
            upstash_token,
            better_auth_url: env("VITE_BETTER_AUTH_URL")
                .or_else(|| env("PUBLIC_BETTER_AUTH_URL"))
                .unwrap_or_else(|| "https://example.com".to_owned()),
            posthog_key: env("VITE_POSTHOG_KEY").or_else(|| env("POSTHOG_KEY")),
            posthog_url: env("VITE_POSTHOG_URL")
                .unwrap_or_else(|| "https://us.i.posthog.com".to_owned()),
            is_prod,
        })
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub config: Arc<Config>,
    pub http: reqwest::Client,
    pub redis: Redis,
    pub registry: Arc<Registry>,
}

impl AppState {
    /// Loads `.env`, validates config and prepares a lazy Postgres pool.
    pub fn init() -> Result<Self, String> {
        let _ = dotenvy::dotenv();
        let _ = dotenvy::from_filename(".env.local");
        let config = Arc::new(Config::from_env()?);
        let db = PgPoolOptions::new()
            .max_connections(8)
            .acquire_timeout(std::time::Duration::from_secs(15))
            .connect_lazy(&config.database_url)
            .map_err(|e| format!("invalid database url: {e}"))?;
        let http = reqwest::Client::new();
        let redis = Redis::new(http.clone(), &config);
        Ok(Self {
            db,
            config,
            http,
            redis,
            registry: Arc::new(Registry::default()),
        })
    }
}

/// The app state from the request context.
pub fn state(cx: &Cx) -> &AppState {
    context::<AppState>(cx)
}
