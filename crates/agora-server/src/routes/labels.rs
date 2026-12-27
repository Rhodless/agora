//! Statuses and priorities of the workspace. Everyone reads them, admins write them.

use agora_types::*;
use axum::extract::{Path, Query, State};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;

use crate::App;
use crate::error::{DONE, Done, Reply};
use crate::extract::{Admin, Body, Me};

pub fn routes() -> Router<App> {
    Router::new()
        .route("/labels", get(list))
        .route("/statuses", post(create_status))
        .route("/statuses/{id}", patch(patch_status).delete(delete_status))
        .route("/priorities", post(create_priority))
        .route("/priorities/{id}", patch(patch_priority).delete(delete_priority))
}

/// Where the problems of a deleted one go.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Replacement {
    move_to: Option<String>,
}

async fn list(State(app): State<App>, _: Me) -> Reply<Labels> {
    Ok(Json(app.store.labels().await?))
}

async fn create_status(State(app): State<App>, _: Admin, Body(input): Body<NewStatus>) -> Reply<Status> {
    Ok(Json(app.store.create_status(input).await?))
}

async fn patch_status(
    State(app): State<App>,
    _: Admin,
    Path(id): Path<String>,
    Body(patch): Body<StatusPatch>,
) -> Reply<Status> {
    Ok(Json(app.store.patch_status(&id, patch).await?))
}

async fn delete_status(
    State(app): State<App>,
    _: Admin,
    Path(id): Path<String>,
    Query(Replacement { move_to }): Query<Replacement>,
) -> Done {
    app.store.delete_status(&id, move_to).await?;
    DONE
}

async fn create_priority(State(app): State<App>, _: Admin, Body(input): Body<NewPriority>) -> Reply<Priority> {
    Ok(Json(app.store.create_priority(input).await?))
}

async fn patch_priority(
    State(app): State<App>,
    _: Admin,
    Path(id): Path<String>,
    Body(patch): Body<PriorityPatch>,
) -> Reply<Priority> {
    Ok(Json(app.store.patch_priority(&id, patch).await?))
}

async fn delete_priority(
    State(app): State<App>,
    _: Admin,
    Path(id): Path<String>,
    Query(Replacement { move_to }): Query<Replacement>,
) -> Done {
    app.store.delete_priority(&id, move_to).await?;
    DONE
}
