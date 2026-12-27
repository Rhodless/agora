//! The models that take part, and the plans or keys that reach them.

use std::time::Duration;

use agora_types::*;
use axum::extract::{Path, State};
use axum::routing::{get, patch, post};
use axum::{Json, Router};

use crate::App;
use crate::error::{DONE, Done, Reply};

/// Looking at agents asks again the providers that have not answered for this long.
const STALE: Duration = Duration::from_secs(5 * 60);

pub fn routes() -> Router<App> {
    Router::new()
        .route("/agents", get(agents).post(create_agent))
        .route("/agents/{id}", patch(patch_agent).delete(delete_agent))
        .route("/providers", get(providers).post(add_provider))
        .route("/providers/{id}", patch(patch_provider).delete(delete_provider))
        .route("/providers/{id}/refresh", post(refresh))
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

async fn providers(State(app): State<App>) -> Reply<Vec<Provider>> {
    app.engine.refresh_stale(STALE);
    Ok(Json(app.engine.providers().await?))
}

async fn add_provider(State(app): State<App>, Json(provider): Json<NewProvider>) -> Reply<Provider> {
    Ok(Json(app.engine.add_provider(provider).await?))
}

async fn patch_provider(
    State(app): State<App>,
    Path(id): Path<String>,
    Json(patch): Json<ProviderPatch>,
) -> Reply<Provider> {
    Ok(Json(app.engine.patch_provider(&id, patch).await?))
}

async fn delete_provider(State(app): State<App>, Path(id): Path<String>) -> Done {
    app.store.delete_provider(&id).await?;
    DONE
}

async fn refresh(State(app): State<App>, Path(id): Path<String>) -> Reply<Provider> {
    Ok(Json(app.engine.refresh(&id).await?))
}
