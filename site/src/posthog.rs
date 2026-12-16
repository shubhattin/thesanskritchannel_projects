//! Server-side PostHog error capture (port of `app/src/effect/posthog.server.ts`, site flavour).
//!
//! Sends a `$exception` event through the PostHog HTTP capture API. Capture is gated on
//! production mode plus a configured key, is spawned in the background with a short timeout and
//! never affects the response.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::time::Duration;

use serde_json::{Value, json};
use topcoat::context::Cx;
use topcoat::router::request::{headers, method, uri};

use crate::state::{Config, state};

const TIMEOUT: Duration = Duration::from_secs(3);

/// Request data the capture needs (the Svelte `Request`).
#[derive(Debug, Clone, Default)]
pub struct RequestInfo {
    pub path: String,
    pub method: String,
    pub session_id: Option<String>,
    pub distinct_id: Option<String>,
}

fn header_value(map: &http::HeaderMap, name: &str) -> Option<String> {
    let v = map.get(name)?.to_str().ok()?.trim();
    (!v.is_empty()).then(|| v.to_owned())
}

impl RequestInfo {
    pub fn from_cx(cx: &Cx) -> Self {
        let h = headers(cx);
        Self {
            path: uri(cx).path().to_owned(),
            method: method(cx).as_str().to_owned(),
            session_id: header_value(h, "x-posthog-session-id"),
            distinct_id: header_value(h, "x-posthog-distinct-id"),
        }
    }
}

/// `trackingEnabled()`: production and a key present.
pub fn tracking_enabled(config: &Config) -> bool {
    config.is_prod && config.posthog_key.is_some()
}

fn random_uuid() -> String {
    let s = RandomState::new();
    let mut b = [0u8; 16];
    for (i, chunk) in b.chunks_mut(8).enumerate() {
        let mut h = s.build_hasher();
        h.write_usize(i);
        chunk.copy_from_slice(&h.finish().to_le_bytes());
    }
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let x: String = b.iter().map(|v| format!("{v:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &x[0..8],
        &x[8..12],
        &x[12..16],
        &x[16..20],
        &x[20..32]
    )
}

/// The `/i/v0/e/` body. Mirrors posthog-node `captureException`: the `boundary`, `app`,
/// `status`, `$session_id`, `path` and `method` properties; the distinct id comes from the
/// `x-posthog-distinct-id` header, else an anonymous (person-less) random id.
pub fn exception_payload(
    key: &str,
    error_type: &str,
    message: &str,
    source: &str,
    status: Option<u16>,
    request: Option<&RequestInfo>,
) -> Value {
    let distinct_id = request.and_then(|r| r.distinct_id.clone());
    let mut props = serde_json::Map::new();
    props.insert(
        "$exception_list".into(),
        json!([{
            "type": error_type,
            "value": message,
            "mechanism": { "handled": true, "synthetic": false },
        }]),
    );
    props.insert("$lib".into(), json!("tsc-site-rust"));
    props.insert("boundary".into(), json!(source));
    props.insert("app".into(), json!("site"));
    if let Some(s) = status {
        props.insert("status".into(), json!(s));
    }
    if let Some(r) = request {
        if let Some(sid) = &r.session_id {
            props.insert("$session_id".into(), json!(sid));
        }
        props.insert("path".into(), json!(r.path));
        props.insert("method".into(), json!(r.method));
    }
    let distinct_id = match distinct_id {
        Some(id) => id,
        None => {
            props.insert("$process_person_profile".into(), json!(false));
            random_uuid()
        }
    };
    json!({
        "api_key": key,
        "event": "$exception",
        "distinct_id": distinct_id,
        "properties": props,
    })
}

/// Fire-and-forget `$exception` capture. Skips when tracking is off, for 404s and for client
/// failures (callers pass `status`); never blocks or fails the response.
pub fn capture_exception(cx: &Cx, message: &str, source: &str, status: u16) {
    let st = state(cx);
    if !tracking_enabled(&st.config) || status == 404 || (400..500).contains(&status) {
        return;
    }
    let Some(key) = st.config.posthog_key.clone() else {
        return;
    };
    let body = exception_payload(
        &key,
        "Error",
        message,
        source,
        Some(status),
        Some(&RequestInfo::from_cx(cx)),
    );
    let url = format!("{}/i/v0/e/", st.config.posthog_url.trim_end_matches('/'));
    let http = st.http.clone();
    tokio::spawn(async move {
        if let Err(e) = http.post(url).timeout(TIMEOUT).json(&body).send().await {
            eprintln!("[posthog] failed to capture request error: {e}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(is_prod: bool, key: Option<&str>) -> Config {
        Config {
            database_url: String::new(),
            upstash_url: None,
            upstash_token: None,
            better_auth_url: String::new(),
            posthog_key: key.map(str::to_owned),
            posthog_url: "https://us.i.posthog.com".into(),
            is_prod,
        }
    }

    #[test]
    fn gated_on_prod_and_key() {
        assert!(tracking_enabled(&cfg(true, Some("k"))));
        assert!(!tracking_enabled(&cfg(false, Some("k"))));
        assert!(!tracking_enabled(&cfg(true, None)));
    }

    #[test]
    fn payload_with_request_headers() {
        let r = RequestInfo {
            path: "/x".into(),
            method: "GET".into(),
            session_id: Some("s1".into()),
            distinct_id: Some("d1".into()),
        };
        let p = exception_payload("k", "Error", "boom", "handle", Some(500), Some(&r));
        assert_eq!(p["event"], "$exception");
        assert_eq!(p["distinct_id"], "d1");
        let pr = &p["properties"];
        assert_eq!(pr["boundary"], "handle");
        assert_eq!(pr["app"], "site");
        assert_eq!(pr["status"], 500);
        assert_eq!(pr["$session_id"], "s1");
        assert_eq!(pr["path"], "/x");
        assert_eq!(pr["method"], "GET");
        assert_eq!(pr["$exception_list"][0]["value"], "boom");
        assert!(pr.get("$process_person_profile").is_none());
    }

    #[test]
    fn anonymous_payload_is_personless() {
        let r = RequestInfo {
            path: "/".into(),
            method: "GET".into(),
            ..Default::default()
        };
        let p = exception_payload("k", "Error", "m", "handle", Some(500), Some(&r));
        assert_eq!(p["properties"]["$process_person_profile"], false);
        assert_eq!(p["distinct_id"].as_str().unwrap().len(), 36);
        assert!(p["properties"].get("$session_id").is_none());
    }
}
