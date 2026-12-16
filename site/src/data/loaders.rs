//! Cached loaders (`CACHE` in `app/src/effect/cache_loaders.ts`). Each one reads
//! Redis in production and falls back to Postgres.

use std::collections::{HashMap, HashSet};

use super::DataError;
use super::cache::{CacheSpec, cached, keys};
use super::map::path_params_from_selected;
use super::registry::{Listed, project_by_key, project_info_by_id};
use super::types::{
    Lekha, LekhaListRow, LekhaSlugMapPayload, LekhaSlugRedirect, MapNode, MediaLink, Project,
    ProjectRedirectRow, Shloka, TranslationRow,
};
use crate::state::AppState;

fn always<T>(_: &T) -> bool {
    true
}

fn path_string(path_params: &[usize]) -> String {
    path_params.iter().map(ToString::to_string).collect::<Vec<_>>().join(":")
}

pub async fn project_list(state: &AppState) -> Result<Vec<Project>, DataError> {
    let db = state.db.clone();
    cached(&state.redis, CacheSpec::new(keys::PROJECT_LIST), always, || {
        let db = db.clone();
        async move {
            Ok(sqlx::query_as::<_, ProjectRow>(
                "SELECT id, name, name_dev, description, key, uid, listed FROM projects ORDER BY id ASC",
            )
            .fetch_all(&db)
            .await?
            .into_iter()
            .map(Into::into)
            .collect())
        }
    })
    .await
}

#[derive(sqlx::FromRow)]
struct ProjectRow {
    id: i32,
    name: String,
    name_dev: String,
    description: Option<String>,
    key: String,
    uid: Option<String>,
    listed: bool,
}

impl From<ProjectRow> for Project {
    fn from(r: ProjectRow) -> Self {
        Self {
            id: r.id,
            name: r.name,
            name_dev: r.name_dev,
            description: r.description,
            key: r.key,
            uid: r.uid,
            listed: r.listed,
        }
    }
}

pub async fn project_map(state: &AppState, project_id: i32) -> Result<MapNode, DataError> {
    let db = state.db.clone();
    cached(&state.redis, CacheSpec::new(keys::project_map(project_id)), always, || {
        let db = db.clone();
        async move {
            let row: Option<(serde_json::Value,)> =
                sqlx::query_as("SELECT map FROM projects WHERE id = $1").bind(project_id).fetch_optional(&db).await?;
            let (map,) = row.ok_or_else(|| DataError::new(format!("Project not found: {project_id}")))?;
            serde_json::from_value(map).map_err(|e| DataError::new(format!("invalid project map {project_id}: {e}")))
        }
    })
    .await
}

/// Old project keys → canonical keys.
pub async fn project_redirect_map(state: &AppState) -> Result<HashMap<String, String>, DataError> {
    let db = state.db.clone();
    let rows: Vec<ProjectRedirectRow> =
        cached(&state.redis, CacheSpec::new(keys::PROJECT_REDIRECT_MAP).coordinated(), always, || {
            let db = db.clone();
            async move {
                Ok(sqlx::query_as::<_, ProjectRedirectRow>(
                    "SELECT pr.key AS key, p.key AS target FROM project_redirects pr \
                     INNER JOIN projects p ON pr.project_id = p.id",
                )
                .fetch_all(&db)
                .await?)
            }
        })
        .await?;
    Ok(rows.into_iter().map(|r| (r.key, r.target)).collect())
}

/// `requireProjectPath`: the `project_paths.id` for a path, or an error.
async fn require_project_path(db: &sqlx::PgPool, project_id: i32, path: &str) -> Result<i32, DataError> {
    optional_project_path(db, project_id, path)
        .await?
        .ok_or_else(|| DataError::new(format!("Project path not found: {path}")))
}

async fn optional_project_path(db: &sqlx::PgPool, project_id: i32, path: &str) -> Result<Option<i32>, DataError> {
    let row: Option<(i32,)> = sqlx::query_as("SELECT id FROM project_paths WHERE project_id = $1 AND path = $2")
        .bind(project_id)
        .bind(path)
        .fetch_optional(db)
        .await?;
    Ok(row.map(|r| r.0))
}

/// `CACHE.text_data` (by project key, Redis key by id).
pub async fn text_data(state: &AppState, project_key: &str, path_params: &[usize]) -> Result<Vec<Shloka>, DataError> {
    let project = project_by_key(state, project_key, Listed::All)
        .await?
        .ok_or_else(|| DataError::new(format!("Project not found: {project_key}")))?;
    let info = project_info_by_id(state, project.id).await?;
    if info.levels > 1 && path_params.is_empty() {
        return Err(DataError::new("Invalid text path selection"));
    }
    let db = state.db.clone();
    let path = path_string(path_params);
    let project_id = project.id;
    cached(&state.redis, CacheSpec::new(keys::text_data(project_id, path_params)), always, || {
        let db = db.clone();
        let path = path.clone();
        async move {
            let path_id = require_project_path(&db, project_id, &path).await?;
            Ok(sqlx::query_as::<_, Shloka>(
                r#"SELECT "text", "index", shloka_num FROM texts WHERE project_path_id = $1 ORDER BY "index""#,
            )
            .bind(path_id)
            .fetch_all(&db)
            .await?)
        }
    })
    .await
}

/// `CACHE.translation`: index → text for one language.
pub async fn translation(
    state: &AppState,
    project_id: i32,
    lang_id: i32,
    selected_text_levels: &[Option<usize>],
) -> Result<HashMap<i32, String>, DataError> {
    let info = project_info_by_id(state, project_id).await?;
    let path_params = path_params_from_selected(selected_text_levels, info.levels);
    if info.levels > 1 && path_params.is_empty() {
        return Err(DataError::new("Invalid text path selection"));
    }
    let db = state.db.clone();
    let path = path_string(&path_params);
    let rows: Vec<TranslationRow> =
        cached(&state.redis, CacheSpec::new(keys::translation(project_id, lang_id, &path_params)), always, || {
            let db = db.clone();
            let path = path.clone();
            async move {
                let path_id = require_project_path(&db, project_id, &path).await?;
                Ok(sqlx::query_as::<_, TranslationRow>(
                    r#"SELECT "index", "text" FROM translations WHERE project_path_id = $1 AND lang_id = $2 ORDER BY "index""#,
                )
                .bind(path_id)
                .bind(lang_id)
                .fetch_all(&db)
                .await?)
            }
        })
        .await?;
    Ok(rows.into_iter().map(|r| (r.index, r.text)).collect())
}

/// `CACHE.available_translation_langs`: languages with non-empty text at a path.
pub async fn available_translation_langs(
    state: &AppState,
    project_id: i32,
    path_params: &[usize],
) -> Result<Vec<i32>, DataError> {
    let db = state.db.clone();
    let path = path_string(path_params);
    cached(
        &state.redis,
        CacheSpec::new(keys::available_translation_langs(project_id, path_params)),
        always,
        || {
            let db = db.clone();
            let path = path.clone();
            async move {
                let path_id = require_project_path(&db, project_id, &path).await?;
                let rows: Vec<(i32,)> = sqlx::query_as(
                    r#"SELECT lang_id FROM translations WHERE project_path_id = $1 AND "text" <> '' GROUP BY lang_id"#,
                )
                .bind(path_id)
                .fetch_all(&db)
                .await?;
                Ok(rows.into_iter().map(|r| r.0).collect())
            }
        },
    )
    .await
}

/// `CACHE.media_links`, ordered by `order`.
pub async fn media_links(state: &AppState, project_id: i32, path_params: &[usize]) -> Result<Vec<MediaLink>, DataError> {
    let db = state.db.clone();
    let path = path_string(path_params);
    cached(&state.redis, CacheSpec::new(keys::media_links(project_id, path_params)), always, || {
        let db = db.clone();
        let path = path.clone();
        async move {
            let Some(path_id) = optional_project_path(&db, project_id, &path).await? else {
                return Ok(Vec::new());
            };
            Ok(sqlx::query_as::<_, MediaLink>(
                r#"SELECT id, link, media_type::text AS media_type, lang_id, name, "order"
                   FROM media_attachment WHERE project_path_id = $1 ORDER BY "order" ASC"#,
            )
            .bind(path_id)
            .fetch_all(&db)
            .await?)
        }
    })
    .await
}

fn is_some_lekha(value: &Option<Lekha>) -> bool {
    value.is_some()
}

/// `CACHE.site_lekha_data`: one lekha by slug (misses are not cached).
pub async fn site_lekha(state: &AppState, url_slug: &str) -> Result<Option<Lekha>, DataError> {
    let db = state.db.clone();
    let slug = url_slug.to_owned();
    cached(&state.redis, CacheSpec::new(keys::site_lekha_data(url_slug)), is_some_lekha, || {
        let db = db.clone();
        let slug = slug.clone();
        async move {
            Ok(sqlx::query_as::<_, Lekha>(
                "SELECT id, title, description, tags, url_slug, uid, content, created_at, published_at, \
                 updated_at, draft, listed, auto_transliterate_title, auto_transliterate_description, \
                 auto_transliterate_content FROM site_lekhas WHERE url_slug = $1 LIMIT 1",
            )
            .bind(slug)
            .fetch_optional(&db)
            .await?)
        }
    })
    .await
}

/// Live lekha slugs and old slug → live slug.
pub struct LekhaSlugMap {
    pub live: HashSet<String>,
    pub redirect_to: HashMap<String, String>,
}

pub async fn site_lekha_slug_map(state: &AppState) -> Result<LekhaSlugMap, DataError> {
    let db = state.db.clone();
    let payload: LekhaSlugMapPayload =
        cached(&state.redis, CacheSpec::new(keys::SITE_LEKHA_SLUG_MAP).coordinated(), always, || {
            let db = db.clone();
            async move {
                let live: Vec<(String,)> = sqlx::query_as("SELECT url_slug FROM site_lekhas").fetch_all(&db).await?;
                let redirects = sqlx::query_as::<_, LekhaSlugRedirect>(
                    "SELECT r.url_slug AS slug, l.url_slug AS target FROM site_lekha_redirects r \
                     INNER JOIN site_lekhas l ON r.lekha_id = l.id",
                )
                .fetch_all(&db)
                .await?;
                Ok(LekhaSlugMapPayload { live: live.into_iter().map(|r| r.0).collect(), redirects })
            }
        })
        .await?;
    Ok(LekhaSlugMap {
        live: payload.live.into_iter().collect(),
        redirect_to: payload
            .redirects
            .into_iter()
            .filter(|r| r.slug != r.target)
            .map(|r| (r.slug, r.target))
            .collect(),
    })
}

/// `CACHE.site_lekha_list`: listed, non-draft lekhas, newest first.
pub async fn site_lekha_list(state: &AppState) -> Result<Vec<LekhaListRow>, DataError> {
    let db = state.db.clone();
    cached(&state.redis, CacheSpec::new(keys::SITE_LEKHA_LIST), always, || {
        let db = db.clone();
        async move {
            Ok(sqlx::query_as::<_, LekhaListRow>(
                "SELECT id, title, description, tags, created_at, published_at, updated_at, draft, listed, \
                 url_slug, uid, auto_transliterate_title, auto_transliterate_description, \
                 auto_transliterate_content FROM site_lekhas WHERE draft = false AND listed = true \
                 ORDER BY published_at DESC",
            )
            .fetch_all(&db)
            .await?)
        }
    })
    .await
}
