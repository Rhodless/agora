//! Messages, threads, and the agents answering in them.

use agora_types::*;
use axum::extract::{Path, Query, State};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use serde::Deserialize;

use crate::App;
use crate::error::{DONE, Done, Reply};
use crate::extract::{Body, Me};

pub fn routes() -> Router<App> {
    Router::new()
        .route("/problems/{id}/messages", get(list).post(send))
        .route("/messages/{id}", patch(edit).delete(delete))
        .route("/messages/{id}/thread", get(thread))
        .route("/messages/{id}/reaction", put(react))
        .route("/messages/{id}/stop", post(stop))
        .route("/messages/{id}/retry", post(retry))
}

#[derive(Deserialize)]
struct Page {
    before: Option<Millis>,
}

async fn list(
    State(app): State<App>,
    _: Me,
    Path(id): Path<String>,
    Query(Page { before }): Query<Page>,
) -> Reply<Vec<Message>> {
    Ok(Json(app.store.messages(&id, before, MESSAGE_PAGE).await?))
}

async fn send(
    State(app): State<App>,
    Me(user): Me,
    Path(id): Path<String>,
    Body(input): Body<NewMessage>,
) -> Reply<Message> {
    let message = app.store.post_message(&id, &user.id, input).await?;
    app.engine.dispatch(&message).await;
    Ok(Json(message))
}

async fn edit(
    State(app): State<App>,
    Me(user): Me,
    Path(id): Path<String>,
    Body(MessageEdit { text }): Body<MessageEdit>,
) -> Reply<Message> {
    Ok(Json(app.store.edit_message(&id, &user.id, &text).await?))
}

async fn delete(State(app): State<App>, Me(user): Me, Path(id): Path<String>) -> Done {
    app.engine.stop(&id);
    app.store.delete_message(&id, &user).await?;
    DONE
}

async fn thread(State(app): State<App>, _: Me, Path(id): Path<String>) -> Reply<Thread> {
    Ok(Json(app.store.thread(&id).await?))
}

async fn react(
    State(app): State<App>,
    Me(user): Me,
    Path(id): Path<String>,
    Body(ReactionInput { emoji, on }): Body<ReactionInput>,
) -> Reply<Message> {
    Ok(Json(app.store.react(&id, &user.id, &emoji, on).await?))
}

async fn stop(State(app): State<App>, _: Me, Path(id): Path<String>) -> Done {
    app.engine.stop(&id);
    DONE
}

async fn retry(State(app): State<App>, Me(user): Me, Path(id): Path<String>) -> Done {
    app.engine.retry(&id, &user.id).await?;
    DONE
}
