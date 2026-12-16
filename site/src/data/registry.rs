//! In-memory project registry, maps and info with a 12-hour freshness window
//! (`app/src/effect/project_registry.ts`). The admin app clears these through
//! `/api/cache/*` after it edits projects.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::DataError;
use super::loaders;
use super::map::build_project_info;
use super::types::{MapNode, Project, ProjectInfo};
use crate::state::AppState;

const REFRESH_INTERVAL: Duration = Duration::from_secs(12 * 60 * 60);

/// Projects with O(1) lookups by id and key.
#[derive(Debug, Default)]
pub struct ProjectRegistry {
    pub list: Vec<Project>,
    by_id: HashMap<i32, usize>,
    by_key: HashMap<String, usize>,
}

impl ProjectRegistry {
    pub fn build(list: Vec<Project>) -> Result<Self, DataError> {
        let mut by_id = HashMap::new();
        let mut by_key = HashMap::new();
        for (i, project) in list.iter().enumerate() {
            if by_id.insert(project.id, i).is_some() {
                return Err(DataError::new(format!("Duplicate project id: {}", project.id)));
            }
            if by_key.insert(project.key.clone(), i).is_some() {
                return Err(DataError::new(format!("Duplicate project key: {}", project.key)));
            }
        }
        Ok(Self { list, by_id, by_key })
    }

    pub fn by_id(&self, id: i32) -> Option<&Project> {
        self.by_id.get(&id).map(|&i| &self.list[i])
    }

    pub fn by_key(&self, key: &str) -> Option<&Project> {
        self.by_key.get(key).map(|&i| &self.list[i])
    }
}

/// Lookup option shared by the registry helpers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Listed {
    All,
    Only,
}

#[derive(Default)]
pub struct Registry {
    registry: Mutex<Option<(Instant, Arc<ProjectRegistry>)>>,
    generation: AtomicU64,
    registry_flight: tokio::sync::Mutex<()>,
    maps: Mutex<HashMap<i32, (Instant, Arc<MapNode>)>>,
    map_flights: Mutex<HashMap<i32, Arc<tokio::sync::Mutex<()>>>>,
    infos: Mutex<HashMap<String, (Instant, Arc<ProjectInfo>)>>,
}

fn fresh(at: Instant) -> bool {
    at.elapsed() < REFRESH_INTERVAL
}

impl Registry {
    /// `clearProjectRegistryCache`.
    pub fn clear_registry(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        *self.registry.lock().unwrap() = None;
    }

    /// `clearServerProjectMapCache(project_id)`.
    pub fn clear_map(&self, project_id: i32) {
        self.maps.lock().unwrap().remove(&project_id);
    }

    /// `clearServerProjectInfoCache(project_key)`.
    pub fn clear_info(&self, project_key: &str) {
        self.infos.lock().unwrap().remove(project_key);
    }
}

async fn internal_registry(state: &AppState) -> Result<Arc<ProjectRegistry>, DataError> {
    let reg = &state.registry;
    if let Some((at, value)) = reg.registry.lock().unwrap().as_ref()
        && fresh(*at)
    {
        return Ok(value.clone());
    }
    let _flight = reg.registry_flight.lock().await;
    if let Some((at, value)) = reg.registry.lock().unwrap().as_ref()
        && fresh(*at)
    {
        return Ok(value.clone());
    }
    let generation = reg.generation.load(Ordering::SeqCst);
    let list = loaders::project_list(state).await?;
    let value = Arc::new(ProjectRegistry::build(list)?);
    if generation == reg.generation.load(Ordering::SeqCst) {
        *reg.registry.lock().unwrap() = Some((Instant::now(), value.clone()));
    }
    Ok(value)
}

/// The cached registry, optionally restricted to listed projects.
pub async fn project_registry(state: &AppState, listed: Listed) -> Result<Arc<ProjectRegistry>, DataError> {
    let registry = internal_registry(state).await?;
    Ok(match listed {
        Listed::All => registry,
        Listed::Only => Arc::new(ProjectRegistry::build(
            registry.list.iter().filter(|p| p.listed).cloned().collect(),
        )?),
    })
}

/// Listed (or all) projects, ordered by id.
pub async fn project_list(state: &AppState, listed: Listed) -> Result<Vec<Project>, DataError> {
    let registry = internal_registry(state).await?;
    Ok(registry
        .list
        .iter()
        .filter(|p| listed == Listed::All || p.listed)
        .cloned()
        .collect())
}

pub async fn project_by_key(state: &AppState, key: &str, listed: Listed) -> Result<Option<Project>, DataError> {
    let registry = internal_registry(state).await?;
    Ok(registry
        .by_key(key)
        .filter(|p| listed == Listed::All || p.listed)
        .cloned())
}

/// A URL key resolved to a project; old keys go through `project_redirects`.
#[derive(Debug, Clone)]
pub struct ResolvedProject {
    pub project: Project,
    pub was_redirect: bool,
}

/// `resolveProjectByKey`: live keys win over redirect rules.
pub async fn resolve_project_by_key(
    state: &AppState,
    key: &str,
    listed: Listed,
) -> Result<Option<ResolvedProject>, DataError> {
    if let Some(project) = project_by_key(state, key, listed).await? {
        return Ok(Some(ResolvedProject { project, was_redirect: false }));
    }
    let redirects = loaders::project_redirect_map(state).await?;
    let Some(target) = redirects.get(key).filter(|t| t.as_str() != key) else {
        return Ok(None);
    };
    Ok(project_by_key(state, target, listed)
        .await?
        .map(|project| ResolvedProject { project, was_redirect: true }))
}

/// The project's text map (in-memory, then Redis, then Postgres).
pub async fn project_map_by_key(state: &AppState, key: &str) -> Result<Arc<MapNode>, DataError> {
    let registry = internal_registry(state).await?;
    let project = registry
        .by_key(key)
        .ok_or_else(|| DataError::new(format!("Project not found: {key}")))?;
    let id = project.id;
    let reg = &state.registry;
    if let Some((at, map)) = reg.maps.lock().unwrap().get(&id)
        && fresh(*at)
    {
        return Ok(map.clone());
    }
    let flight = reg.map_flights.lock().unwrap().entry(id).or_default().clone();
    let _flight = flight.lock().await;
    if let Some((at, map)) = reg.maps.lock().unwrap().get(&id)
        && fresh(*at)
    {
        return Ok(map.clone());
    }
    let map = Arc::new(loaders::project_map(state, id).await?);
    reg.maps.lock().unwrap().insert(id, (Instant::now(), map.clone()));
    Ok(map)
}

pub async fn project_info_by_key(state: &AppState, key: &str) -> Result<Arc<ProjectInfo>, DataError> {
    if let Some((at, info)) = state.registry.infos.lock().unwrap().get(key)
        && fresh(*at)
    {
        return Ok(info.clone());
    }
    let registry = internal_registry(state).await?;
    let project = registry
        .by_key(key)
        .cloned()
        .ok_or_else(|| DataError::new(format!("Project not found: {key}")))?;
    let map = project_map_by_key(state, key).await?;
    let info = Arc::new(build_project_info(&project, &map));
    state.registry.infos.lock().unwrap().insert(key.to_owned(), (Instant::now(), info.clone()));
    Ok(info)
}

pub async fn project_info_by_id(state: &AppState, id: i32) -> Result<Arc<ProjectInfo>, DataError> {
    let registry = internal_registry(state).await?;
    let key = registry
        .by_id(id)
        .map(|p| p.key.clone())
        .ok_or_else(|| DataError::new(format!("Project not found: {id}")))?;
    project_info_by_key(state, &key).await
}
