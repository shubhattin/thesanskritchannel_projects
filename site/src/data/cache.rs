//! Redis caching over the Upstash REST API, matching `app/src/effect/cache.ts`:
//! same keys and JSON wire format, 60-day default TTL, Redis only in production,
//! parse failures evict the key, optional cross-instance single flight (Redis lock)
//! and generation guard (Lua `SET` only if the generation is unchanged).

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

use super::DataError;
use crate::state::Config;

pub const DEFAULT_TTL_S: u64 = 60 * 24 * 60 * 60;
const SINGLE_FLIGHT_LOCK_TTL_MS: u64 = 5 * 60 * 1000;
const SINGLE_FLIGHT_POLL: Duration = Duration::from_millis(250);
const SINGLE_FLIGHT_MAX_POLLS: usize = 120;

const SET_IF_GENERATION_MATCHES: &str = r"
local current = redis.call('GET', KEYS[2])
if not current then current = '0' end
if tostring(current) ~= tostring(ARGV[1]) then
  return 0
end
local mode = ARGV[3]
if mode == '' then
  redis.call('SET', KEYS[1], ARGV[2])
elseif mode == 'KEEPTTL' then
  redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
else
  redis.call('SET', KEYS[1], ARGV[2], mode, ARGV[4])
end
return 1
";

const RELEASE_LOCK_IF_OWNED: &str = r"
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
";

/// Upstash REST client. Inactive (every call a no-op miss) outside production or
/// without credentials, like `redisActive(isProd)` in the app.
#[derive(Clone)]
pub struct Redis {
    http: reqwest::Client,
    endpoint: Option<(String, String)>,
    /// Coalesces concurrent misses for one key inside this process.
    in_flight: Arc<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>>,
}

impl Redis {
    pub fn new(http: reqwest::Client, config: &Config) -> Self {
        let endpoint = match (&config.upstash_url, &config.upstash_token) {
            (Some(url), Some(token)) if config.is_prod => {
                Some((url.trim_end_matches('/').to_owned(), token.clone()))
            }
            _ => None,
        };
        Self { http, endpoint, in_flight: Arc::default() }
    }

    pub fn is_active(&self) -> bool {
        self.endpoint.is_some()
    }

    async fn command(&self, args: Vec<Value>) -> Result<Value, DataError> {
        let Some((url, token)) = &self.endpoint else {
            return Err(DataError::new("redis inactive"));
        };
        let response = self
            .http
            .post(url)
            .bearer_auth(token)
            .json(&args)
            .send()
            .await
            .map_err(DataError::from_display)?;
        let body: Value = response.json().await.map_err(DataError::from_display)?;
        if let Some(error) = body.get("error") {
            return Err(DataError::new(format!("redis: {error}")));
        }
        Ok(body.get("result").cloned().unwrap_or(Value::Null))
    }

    async fn get_raw(&self, key: &str) -> Result<Option<String>, DataError> {
        Ok(match self.command(vec![json!("GET"), json!(key)]).await? {
            Value::String(s) => Some(s),
            Value::Null => None,
            other => Some(other.to_string()),
        })
    }

    async fn set_raw(&self, key: &str, value: &str, ttl_s: Option<u64>) -> Result<(), DataError> {
        let mut args = vec![json!("SET"), json!(key), json!(value)];
        if let Some(ttl) = ttl_s {
            args.extend([json!("EX"), json!(ttl)]);
        }
        self.command(args).await.map(drop)
    }

    pub async fn del(&self, key: &str) -> Result<(), DataError> {
        self.command(vec![json!("DEL"), json!(key)]).await.map(drop)
    }

    async fn eval(&self, script: &str, keys: &[&str], args: &[String]) -> Result<Value, DataError> {
        let mut cmd = vec![json!("EVAL"), json!(script), json!(keys.len())];
        cmd.extend(keys.iter().map(|k| json!(k)));
        cmd.extend(args.iter().map(|a| json!(a)));
        self.command(cmd).await
    }

    async fn generation(&self, key: &str) -> Result<i64, DataError> {
        let raw = self.get_raw(&format!("{key}:gen")).await?;
        Ok(raw.and_then(|r| r.trim_matches('"').parse().ok()).unwrap_or(0))
    }

    fn local_lock(&self, key: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut map = self.in_flight.lock().unwrap();
        map.entry(key.to_owned()).or_default().clone()
    }
}

/// How one cached value is stored.
#[derive(Debug, Clone)]
pub struct CacheSpec {
    pub key: String,
    /// `None` stores the key without expiry.
    pub ttl_s: Option<u64>,
    pub single_flight: bool,
    pub generation_guard: bool,
}

impl CacheSpec {
    pub fn new(key: impl Into<String>) -> Self {
        Self { key: key.into(), ttl_s: Some(DEFAULT_TTL_S), single_flight: false, generation_guard: false }
    }

    pub fn ttl(mut self, ttl_s: u64) -> Self {
        self.ttl_s = Some(ttl_s);
        self
    }

    /// Single flight + generation guard (the app's hot single-key maps).
    pub fn coordinated(mut self) -> Self {
        self.single_flight = true;
        self.generation_guard = true;
        self
    }

    pub fn single_flight(mut self) -> Self {
        self.single_flight = true;
        self
    }
}

enum Generation {
    Unguarded,
    Guarded(i64),
    Unavailable,
}

/// Reads `spec.key` from Redis, or fetches and stores it.
pub async fn cached<T, F, Fut>(
    redis: &Redis,
    spec: CacheSpec,
    should_cache: fn(&T) -> bool,
    fetch: F,
) -> Result<T, DataError>
where
    T: Serialize + DeserializeOwned + Send + 'static,
    F: Fn() -> Fut,
    Fut: Future<Output = Result<T, DataError>>,
{
    if !redis.is_active() {
        return fetch().await;
    }

    if let Some(hit) = read_parsed::<T>(redis, &spec.key, true).await {
        return Ok(hit);
    }

    if !spec.single_flight {
        return fetch_and_store(redis, &spec, should_cache, &fetch, false).await;
    }

    // In-process coalescing, then the cross-instance Redis lock.
    let local = redis.local_lock(&spec.key);
    let _guard = local.lock().await;
    if let Some(hit) = read_parsed::<T>(redis, &spec.key, false).await {
        return Ok(hit);
    }

    let lock_key = format!("{}:lock", spec.key);
    let token = format!("{:032x}", rand_token());
    let try_lock = || async {
        redis
            .command(vec![
                json!("SET"),
                json!(&lock_key),
                json!(&token),
                json!("NX"),
                json!("PX"),
                json!(SINGLE_FLIGHT_LOCK_TTL_MS),
            ])
            .await
            .map(|v| !v.is_null())
            .unwrap_or(false)
    };

    let mut owns = try_lock().await;
    if !owns && redis.get_raw(&lock_key).await.ok().flatten().is_none() {
        // Lock coordination unavailable.
        return fetch_and_store(redis, &spec, should_cache, &fetch, false).await;
    }

    let release = || async {
        let _ = redis.eval(RELEASE_LOCK_IF_OWNED, &[&lock_key], std::slice::from_ref(&token)).await;
    };

    if owns {
        let out = fetch_and_store(redis, &spec, should_cache, &fetch, true).await;
        release().await;
        return out;
    }

    for _ in 0..SINGLE_FLIGHT_MAX_POLLS {
        tokio::time::sleep(SINGLE_FLIGHT_POLL).await;
        if let Some(hit) = read_parsed::<T>(redis, &spec.key, false).await {
            return Ok(hit);
        }
        owns = try_lock().await;
        if owns {
            let out = fetch_and_store(redis, &spec, should_cache, &fetch, true).await;
            release().await;
            return out;
        }
    }
    fetch_and_store(redis, &spec, should_cache, &fetch, false).await
}

/// Parsed cache hit; a value that fails to parse is evicted when `evict` is set.
async fn read_parsed<T: DeserializeOwned>(redis: &Redis, key: &str, evict: bool) -> Option<T> {
    let raw = redis.get_raw(key).await.ok().flatten()?;
    match serde_json::from_str::<T>(&raw) {
        Ok(value) => Some(value),
        Err(error) => {
            if evict {
                eprintln!(
                    "[cache] parse failed - evicting stale key {key}: {error} ({})",
                    raw.chars().take(200).collect::<String>()
                );
                let _ = redis.del(key).await;
            }
            None
        }
    }
}

async fn fetch_and_store<T, F, Fut>(
    redis: &Redis,
    spec: &CacheSpec,
    should_cache: fn(&T) -> bool,
    fetch: &F,
    write_synchronously: bool,
) -> Result<T, DataError>
where
    T: Serialize + Send + 'static,
    F: Fn() -> Fut,
    Fut: Future<Output = Result<T, DataError>>,
{
    let generation = if spec.generation_guard {
        match redis.generation(&spec.key).await {
            Ok(generation) => Generation::Guarded(generation),
            Err(_) => Generation::Unavailable,
        }
    } else {
        Generation::Unguarded
    };

    let value = fetch().await?;
    if !should_cache(&value) || matches!(generation, Generation::Unavailable) {
        return Ok(value);
    }
    let Ok(json) = serde_json::to_string(&value) else {
        return Ok(value);
    };

    let redis = redis.clone();
    let key = spec.key.clone();
    let ttl = spec.ttl_s;
    let write = async move {
        let result = match generation {
            Generation::Unguarded => redis.set_raw(&key, &json, ttl).await,
            Generation::Guarded(expected) => {
                let (mode, arg) = match ttl {
                    Some(t) => ("EX".to_owned(), t.to_string()),
                    None => (String::new(), String::new()),
                };
                redis
                    .eval(SET_IF_GENERATION_MATCHES, &[&key, &format!("{key}:gen")], &[
                        expected.to_string(),
                        json,
                        mode,
                        arg,
                    ])
                    .await
                    .map(drop)
            }
            Generation::Unavailable => Ok(()),
        };
        if let Err(error) = result {
            eprintln!("[cache] set failed for {key}: {error}");
        }
    };
    if write_synchronously {
        write.await;
    } else {
        tokio::spawn(write);
    }
    Ok(value)
}

fn rand_token() -> u128 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos());
    let a = h.finish();
    let mut h2 = std::collections::hash_map::RandomState::new().build_hasher();
    h2.write_u64(a);
    (u128::from(a) << 64) | u128::from(h2.finish())
}

/// Redis key builders (`REDIS_CACHE_KEYS_CLIENT` in `app/src/db/redis_shared.ts`).
pub mod keys {
    fn join(path_params: &[usize]) -> String {
        path_params.iter().map(ToString::to_string).collect::<Vec<_>>().join("/")
    }

    pub fn text_data(project_id: i32, path_params: &[usize]) -> String {
        format!("text_data:{project_id}:{}", join(path_params))
    }

    pub fn translation(project_id: i32, lang_id: i32, path_params: &[usize]) -> String {
        format!("trans_data:{project_id}:{lang_id}:{}", join(path_params))
    }

    pub fn media_links(project_id: i32, path_params: &[usize]) -> String {
        format!("media_links:{project_id}:{}", join(path_params))
    }

    pub fn available_translation_langs(project_id: i32, path_params: &[usize]) -> String {
        format!("available_translation_langs:{project_id}:{}", join(path_params))
    }

    pub fn site_lekha_data(url_slug: &str) -> String {
        format!("site_lekha_data:{url_slug}")
    }

    pub fn project_map(project_id: i32) -> String {
        format!("project_map:{project_id}")
    }

    pub const SITE_LEKHA_LIST: &str = "site_lekha_list";
    pub const PROJECT_REDIRECT_MAP: &str = "project_redirect_map";
    pub const SITE_LEKHA_SLUG_MAP: &str = "site_lekha_slug_map";
    pub const PROJECT_LIST: &str = "project_list";
    pub const SITEMAP: &str = "sitemap";

    #[cfg(test)]
    mod tests {
        #[test]
        fn keys_match_the_app() {
            assert_eq!(super::text_data(3, &[1, 2]), "text_data:3:1/2");
            assert_eq!(super::text_data(3, &[]), "text_data:3:");
            assert_eq!(super::translation(3, 7, &[2]), "trans_data:3:7:2");
            assert_eq!(super::media_links(1, &[4, 5]), "media_links:1:4/5");
            assert_eq!(super::available_translation_langs(1, &[]), "available_translation_langs:1:");
            assert_eq!(super::site_lekha_data("a-b"), "site_lekha_data:a-b");
            assert_eq!(super::project_map(9), "project_map:9");
        }
    }
}
