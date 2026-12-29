//! Questions, their debates and what was decided.

use agora_types::*;
use axum::extract::{Path, Query, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_SECURITY_POLICY, CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Extension, Json, Router};
use serde::Deserialize;

use crate::App;
use crate::caller::Caller;
use crate::error::{DONE, Done, Failure, Reply};
use crate::export::{self, CONTENT_POLICY};

pub fn routes() -> Router<App> {
    Router::new()
        .route("/questions", get(list).post(ask))
        .route("/questions/{id}", get(read).delete(remove))
        .route("/questions/{id}/restore", post(restore))
        .route("/questions/{id}/forever", delete(forget))
        .route("/questions/{id}/debates", post(go_again))
        .route("/questions/{id}/decision", put(decide).delete(undecide))
        .route("/questions/{id}/export", get(export))
        .route("/debates/{id}/stop", post(stop))
}

#[derive(Deserialize)]
struct Filter {
    #[serde(default)]
    q: String,
    #[serde(default)]
    deleted: bool,
}

async fn list(State(app): State<App>, Query(filter): Query<Filter>) -> Reply<Vec<QuestionSummary>> {
    Ok(Json(app.store.questions(&filter.q, filter.deleted).await?))
}

async fn ask(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    Json(question): Json<NewQuestion>,
) -> Reply<Question> {
    Ok(Json(app.engine.open(question, caller.id()).await?))
}

async fn read(State(app): State<App>, Path(id): Path<String>) -> Reply<Question> {
    Ok(Json(app.store.question(&id).await?))
}

async fn remove(State(app): State<App>, Extension(caller): Extension<Caller>, Path(id): Path<String>) -> Done {
    app.delete(&id, caller.id()).await?;
    DONE
}

async fn restore(State(app): State<App>, Path(id): Path<String>) -> Reply<Question> {
    Ok(Json(app.store.restore_question(&id).await?))
}

async fn forget(State(app): State<App>, Path(id): Path<String>) -> Done {
    app.store.forget_question(&id).await?;
    DONE
}

async fn go_again(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    Path(id): Path<String>,
    Json(again): Json<GoAgain>,
) -> Reply<Debate> {
    Ok(Json(app.engine.ask(&id, &again.text, again.agent_ids, caller.id()).await?))
}

async fn decide(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    Path(id): Path<String>,
    Json(decision): Json<DecisionInput>,
) -> Reply<Question> {
    Ok(Json(app.store.decide(&id, decision, caller.id()).await?))
}

async fn undecide(State(app): State<App>, Path(id): Path<String>) -> Reply<Question> {
    Ok(Json(app.store.undecide(&id).await?))
}

async fn stop(State(app): State<App>, Extension(caller): Extension<Caller>, Path(id): Path<String>) -> Done {
    app.engine.stop(&id, caller.id()).await?;
    DONE
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "lowercase")]
enum Format {
    #[default]
    Html,
    Md,
}

#[derive(Deserialize)]
struct Export {
    #[serde(default)]
    format: Format,
}

async fn export(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    Path(id): Path<String>,
    Query(Export { format }): Query<Export>,
) -> Result<Response, Failure> {
    let question = app.store.question(&id).await?;
    let (agents, people) = (app.store.agents().await?, app.store.people().await?);
    let locale = app.store.settings(caller.id()).await?.language();
    let (kind, extension, text) = match format {
        Format::Html => ("text/html; charset=utf-8", "html", export::html(&question, &agents, &people, locale)),
        Format::Md => ("text/markdown; charset=utf-8", "md", export::markdown(&question, &agents, &people, locale)),
    };
    let name = format!("attachment; filename=\"agora-{}.{extension}\"", question.summary.number);
    let headers = [(CONTENT_TYPE, kind), (CONTENT_DISPOSITION, &name), (CONTENT_SECURITY_POLICY, CONTENT_POLICY)];
    Ok((headers, text).into_response())
}
