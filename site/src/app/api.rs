//! `/api/cache/*`: called by the admin app after it edits projects, to drop this server's
//! in-memory registry / map caches (`routes/api/cache/*` in the Svelte site). Admins only,
//! checked against the shared Better Auth server with the caller's cookies.

use serde::Deserialize;
use topcoat::{
    Result,
    context::Cx,
    router::{StatusCode, path_param, request::headers, route},
};

use crate::state::state;

#[derive(Deserialize)]
struct Session {
    user: SessionUser,
}

#[derive(Deserialize)]
struct SessionUser {
    #[allow(dead_code)]
    id: String,
    #[serde(default)]
    role: Option<String>,
}

/// `get_session_from_cookie` + role check.
async fn is_admin(cx: &Cx) -> bool {
    let state = state(cx);
    let cookie = headers(cx).get(http::header::COOKIE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let url = format!("{}/api/auth/get-session", state.config.better_auth_url.trim_end_matches('/'));
    let Ok(response) = state.http.get(url).header(http::header::COOKIE, cookie).send().await else {
        return false;
    };
    if !response.status().is_success() {
        return false;
    }
    match response.json::<Option<Session>>().await {
        Ok(Some(session)) => session.user.role.as_deref() == Some("admin"),
        _ => false,
    }
}

#[route(GET "/api/cache/invalidate_project_list_caches")]
pub async fn invalidate_project_list_caches(cx: &Cx) -> Result<StatusCode> {
    if !is_admin(cx).await {
        return Ok(StatusCode::UNAUTHORIZED);
    }
    state(cx).registry.clear_registry();
    Ok(StatusCode::NO_CONTENT)
}

path_param!(project_id);

#[route(GET "/api/cache/invalidate_project_map_cache/{project_id}")]
pub async fn invalidate_project_map_cache(cx: &Cx) -> Result<StatusCode> {
    if !is_admin(cx).await {
        return Ok(StatusCode::UNAUTHORIZED);
    }
    let Some(id) = project_id(cx).parse::<i32>().ok().filter(|id| *id >= 1) else {
        return Ok(StatusCode::BAD_REQUEST);
    };
    let state = state(cx);
    let row: Option<(String,)> = sqlx::query_as("SELECT key FROM projects WHERE id = $1")
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(crate::data::DataError::from)?;
    let Some((key,)) = row else {
        return Ok(StatusCode::NOT_FOUND);
    };
    state.registry.clear_map(id);
    state.registry.clear_info(&key);
    Ok(StatusCode::NO_CONTENT)
}

/// `public/favicon.ico` (the CDN serves `public/` on deploys).
#[route(GET "/favicon.ico")]
pub async fn favicon(cx: &Cx) -> Result<([(http::HeaderName, &'static str); 2], &'static [u8])> {
    Ok((
        [
            (http::header::CONTENT_TYPE, "image/x-icon"),
            // Client navigations re-render <head>; without this the icon is refetched each time.
            (http::header::CACHE_CONTROL, "public, max-age=86400"),
        ],
        include_bytes!("../../public/favicon.ico"),
    ))
}

#[route(GET "/robots.txt")]
pub async fn robots(cx: &Cx) -> Result<([(http::HeaderName, &'static str); 1], &'static str)> {
    Ok((
        [(http::header::CACHE_CONTROL, "public, max-age=86400")],
        include_str!("../../public/robots.txt"),
    ))
}
