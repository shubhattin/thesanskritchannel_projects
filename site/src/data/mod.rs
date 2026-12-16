//! Data access: Postgres queries, Redis-cached loaders and the in-memory project
//! registry. Ports of `app/src/effect/{cache,cache_loaders,project_registry}.ts`.

pub mod cache;
pub mod loaders;
pub mod map;
pub mod registry;
pub mod types;

/// A data-layer failure (database, cache or missing row). Pages turn it into a 500
/// unless the caller has a fallback, like `runServerEffectOr` in the Svelte site.
#[derive(Debug)]
pub struct DataError(String);

impl DataError {
    pub fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }

    pub fn from_display(error: impl std::fmt::Display) -> Self {
        Self(error.to_string())
    }
}

impl std::fmt::Display for DataError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for DataError {}

impl From<sqlx::Error> for DataError {
    fn from(error: sqlx::Error) -> Self {
        Self(format!("database: {error}"))
    }
}

/// Logs `result`'s error and returns `fallback` (non-critical data).
pub fn or_fallback<T>(result: Result<T, DataError>, fallback: T, what: &str) -> T {
    match result {
        Ok(value) => value,
        Err(error) => {
            eprintln!("[site] {what}: serving fallback: {error}");
            fallback
        }
    }
}
