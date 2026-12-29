//! The models that take part.

use std::time::Duration;

use agora_types::*;
use axum::extract::{Path, State};
use axum::routing::{get, patch};
use axum::{Json, Router};

use crate::App;
use crate::error::{DONE, Done, Reply};

/// Looking at agents asks again the providers that have not answered for this long.
pub(super) const STALE: Duration = Duration::from_secs(5 * 60);

pub fn routes() -> Router<App> {
    Router::new()
        .route("/agents", get(agents).post(create_agent))
        .route("/agents/{id}", patch(patch_agent).delete(delete_agent))
}

async fn agents(State(app): State<App>) -> Reply<Vec<Agent>> {
    app.engine.refresh_stale(STALE);
    Ok(Json(app.store.agents().await?))
}

async fn create_agent(State(app): State<App>, Json(agent): Json<NewAgent>) -> Reply<Agent> {
    Ok(Json(app.store.create_agent(agent).await?))
}

async fn patch_agent(State(app): State<App>, Path(id): Path<String>, Json(patch): Json<AgentPatch>) -> Reply<Agent> {
    Ok(Json(app.store.patch_agent(&id, patch).await?))
}

async fn delete_agent(State(app): State<App>, Path(id): Path<String>) -> Done {
    app.store.delete_agent(&id).await?;
    DONE
}
