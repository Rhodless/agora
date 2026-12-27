//! What reaches a person: notifications, search results, and who is typing.

use agora_store::Error;
use agora_types::*;
use axum::extract::{Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;

use crate::App;
use crate::error::{DONE, Done, Reply};
use crate::extract::{Body, Me};

pub fn routes() -> Router<App> {
    Router::new()
        .route("/notifications", get(list).patch(mark))
        .route("/search", get(search))
        .route("/typing", post(typing))
}

async fn list(State(app): State<App>, Me(user): Me) -> Reply<Vec<Notification>> {
    Ok(Json(app.store.notifications(&user.id).await?))
}

#[derive(Deserialize)]
struct Mark {
    ids: Option<Vec<String>>,
}

async fn mark(State(app): State<App>, Me(user): Me, Body(Mark { ids }): Body<Mark>) -> Done {
    app.store.mark_notifications(&user.id, ids).await?;
    DONE
}

#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
}

async fn search(State(app): State<App>, _: Me, Query(Search { q }): Query<Search>) -> Reply<SearchResults> {
    Ok(Json(app.store.search(&q).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Typing {
    problem_id: String,
    thread_id: Option<String>,
}

async fn typing(State(app): State<App>, Me(user): Me, Body(typing): Body<Typing>) -> Done {
    let Typing { problem_id, thread_id } = typing;
    // Sent to everyone as is: only something that looks like an id may pass.
    if [Some(&problem_id), thread_id.as_ref()].into_iter().flatten().any(|id| id.len() > 40) {
        return Err(Error::invalid("invalid_body").into());
    }
    app.store.emit(Event::Typing { problem_id, thread_id, user_id: user.id });
    DONE
}
