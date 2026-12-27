//! Agents, and the providers that reach their models.

use std::time::Duration;

use agora_types::*;
use axum::extract::{Path, State};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use futures_util::future::join_all;

use crate::App;
use crate::error::{DONE, Done, Reply};
use crate::extract::{Admin, Body, Me};

/// Looking at agents asks again the providers that have not answered for this long.
const STALE: Duration = Duration::from_secs(5 * 60);

pub fn routes() -> Router<App> {
    Router::new()
        .route("/agents", get(agents).post(create_agent))
        .route("/agents/{id}", patch(patch_agent).delete(delete_agent))
        .route("/providers", get(providers).post(add_provider))
        .route("/providers/refresh", post(refresh_all))
        .route("/providers/{id}", patch(patch_provider).delete(delete_provider))
        .route("/providers/{id}/refresh", post(refresh))
}

async fn agents(State(app): State<App>, _: Me) -> Reply<Vec<Agent>> {
    app.engine.refresh_stale(STALE);
    Ok(Json(app.store.agents().await?))
}

async fn create_agent(State(app): State<App>, _: Admin, Body(agent): Body<NewAgent>) -> Reply<Agent> {
    Ok(Json(app.store.create_agent(agent).await?))
}

async fn patch_agent(
    State(app): State<App>,
    _: Admin,
    Path(id): Path<String>,
    Body(patch): Body<AgentPatch>,
) -> Reply<Agent> {
    Ok(Json(app.store.patch_agent(&id, patch).await?))
}

async fn delete_agent(State(app): State<App>, _: Admin, Path(id): Path<String>) -> Done {
    app.store.delete_agent(&id).await?;
    DONE
}

async fn providers(State(app): State<App>, _: Me) -> Reply<Vec<Provider>> {
    app.engine.refresh_stale(STALE);
    Ok(Json(app.engine.providers().await?))
}

async fn add_provider(State(app): State<App>, _: Admin, Body(provider): Body<NewProvider>) -> Reply<Provider> {
    Ok(Json(app.engine.add_provider(provider).await?))
}

async fn patch_provider(
    State(app): State<App>,
    _: Admin,
    Path(id): Path<String>,
    Body(patch): Body<ProviderPatch>,
) -> Reply<Provider> {
    Ok(Json(app.engine.patch_provider(&id, patch).await?))
}

async fn delete_provider(State(app): State<App>, _: Admin, Path(id): Path<String>) -> Done {
    app.store.delete_provider(&id).await?;
    DONE
}

async fn refresh(State(app): State<App>, _: Admin, Path(id): Path<String>) -> Reply<Provider> {
    Ok(Json(app.engine.refresh(&id).await?))
}

async fn refresh_all(State(app): State<App>, _: Admin) -> Reply<Vec<Provider>> {
    let providers = app.engine.providers().await?;
    let answers = join_all(providers.iter().map(|p| app.engine.refresh(&p.id))).await;
    Ok(Json(answers.into_iter().collect::<Result<_, _>>()?))
}
