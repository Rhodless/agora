//! Questions, their debates and what was decided.

use agora_types::*;
use axum::extract::{Path, Query, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_SECURITY_POLICY, CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use serde::Deserialize;

use crate::App;
use crate::error::{DONE, Done, Failure, Reply};
use crate::export::{self, CONTENT_POLICY};
use crate::extract::Body;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/questions", get(list).post(ask))
        .route("/questions/{id}", get(read).patch(change).delete(remove))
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
    let searching = !filter.q.trim().is_empty();
    Ok(Json(if searching { app.store.search(&filter.q).await? } else { app.store.questions(filter.deleted).await? }))
}

async fn ask(State(app): State<App>, Body(question): Body<NewQuestion>) -> Reply<Question> {
    Ok(Json(app.engine.open(question).await?))
}

async fn read(State(app): State<App>, Path(id): Path<String>) -> Reply<Question> {
    Ok(Json(app.store.question(&id).await?))
}

async fn change(State(app): State<App>, Path(id): Path<String>, Body(patch): Body<QuestionPatch>) -> Reply<Question> {
    Ok(Json(app.store.change_question(&id, patch).await?))
}

async fn remove(State(app): State<App>, Path(id): Path<String>) -> Done {
    app.delete(&id).await?;
    DONE
}

async fn restore(State(app): State<App>, Path(id): Path<String>) -> Reply<Question> {
    Ok(Json(app.store.restore_question(&id).await?))
}

async fn forget(State(app): State<App>, Path(id): Path<String>) -> Done {
    app.store.forget_question(&id).await?;
    DONE
}

async fn go_again(State(app): State<App>, Path(id): Path<String>, Body(again): Body<GoAgain>) -> Reply<Debate> {
    Ok(Json(app.engine.ask(&id, &again.text, again.agent_ids).await?))
}

async fn decide(
    State(app): State<App>,
    Path(id): Path<String>,
    Body(decision): Body<DecisionInput>,
) -> Reply<Question> {
    Ok(Json(app.store.decide(&id, decision).await?))
}

async fn undecide(State(app): State<App>, Path(id): Path<String>) -> Reply<Question> {
    Ok(Json(app.store.undecide(&id).await?))
}

async fn stop(State(app): State<App>, Path(id): Path<String>) -> Done {
    app.engine.stop(&id).await?;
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
    Path(id): Path<String>,
    Query(Export { format }): Query<Export>,
) -> Result<Response, Failure> {
    let question = app.store.question(&id).await?;
    let agents = app.store.agents().await?;
    let locale = app.store.settings().await?.locale;
    let (kind, extension, text) = match format {
        Format::Html => ("text/html; charset=utf-8", "html", export::html(&question, &agents, locale)),
        Format::Md => ("text/markdown; charset=utf-8", "md", export::markdown(&question, &agents, locale)),
    };
    let name = format!("attachment; filename=\"agora-{}.{extension}\"", question.summary.number);
    let headers = [(CONTENT_TYPE, kind), (CONTENT_DISPOSITION, &name), (CONTENT_SECURITY_POLICY, CONTENT_POLICY)];
    Ok((headers, text).into_response())
}
