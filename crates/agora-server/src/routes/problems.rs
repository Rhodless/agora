//! Problems, their page, and their solutions.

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
        .route("/problems", get(list).post(create))
        .route("/problems/{id}", get(read).patch(change).delete(archive))
        .route("/problems/{id}/restore", post(restore))
        .route("/problems/{id}/body", put(save_body))
        .route("/problems/{id}/favorite", put(favorite))
        .route("/problems/{id}/read", put(mark_read))
        .route("/problems/{id}/draft", post(draft).delete(close_draft))
        .route("/problems/{id}/draft/undo", post(undo_draft))
        .route("/problems/{id}/solutions", post(add_solution))
        .route("/solutions/{id}", patch(change_solution).delete(delete_solution))
        .route("/solutions/{id}/vote", put(vote))
        .route("/debates/{id}/adopt", post(adopt))
}

#[derive(Deserialize)]
struct Which {
    #[serde(default)]
    archived: bool,
}

async fn list(
    State(app): State<App>,
    Me(user): Me,
    Query(Which { archived }): Query<Which>,
) -> Reply<Vec<ProblemSummary>> {
    let store = &app.store;
    Ok(Json(if archived { store.archived_problems(&user.id).await? } else { store.problems(&user.id).await? }))
}

async fn create(State(app): State<App>, Me(user): Me, Body(input): Body<ProblemPatch>) -> Reply<ProblemDetail> {
    Ok(Json(app.store.create_problem(&user.id, input).await?))
}

async fn read(State(app): State<App>, Me(user): Me, Path(id): Path<String>) -> Reply<ProblemDetail> {
    Ok(Json(app.store.problem(&id, &user.id).await?))
}

async fn change(
    State(app): State<App>,
    Me(user): Me,
    Path(id): Path<String>,
    Body(patch): Body<ProblemPatch>,
) -> Reply<ProblemDetail> {
    Ok(Json(app.store.patch_problem(&id, &user.id, patch).await?))
}

async fn archive(State(app): State<App>, Me(user): Me, Path(id): Path<String>) -> Done {
    app.store.archive_problem(&id, &user).await?;
    app.engine.stop_problem(&id).await?;
    DONE
}

async fn restore(State(app): State<App>, Me(user): Me, Path(id): Path<String>) -> Reply<ProblemDetail> {
    Ok(Json(app.store.restore_problem(&id, &user).await?))
}

async fn save_body(
    State(app): State<App>,
    _: Me,
    Path(id): Path<String>,
    Body(update): Body<BodyUpdate>,
) -> Reply<BodySaved> {
    Ok(Json(app.store.save_body(&id, update).await?))
}

async fn favorite(
    State(app): State<App>,
    Me(user): Me,
    Path(id): Path<String>,
    Body(FavoriteInput { on }): Body<FavoriteInput>,
) -> Done {
    app.store.set_favorite(&id, &user.id, on).await?;
    DONE
}

async fn mark_read(State(app): State<App>, Me(user): Me, Path(id): Path<String>) -> Done {
    app.store.mark_read(&id, &user.id).await?;
    DONE
}

async fn draft(
    State(app): State<App>,
    Me(user): Me,
    Path(id): Path<String>,
    Body(input): Body<NewDraft>,
) -> Reply<Draft> {
    Ok(Json(app.engine.draft(&id, &user.id, input).await?))
}

/// Stops the agent, or skips its questions once it is done.
async fn close_draft(State(app): State<App>, _: Me, Path(id): Path<String>) -> Done {
    app.engine.close_draft(&id).await?;
    DONE
}

async fn undo_draft(State(app): State<App>, Me(user): Me, Path(id): Path<String>) -> Reply<ProblemDetail> {
    Ok(Json(app.store.undo_draft(&id, &user.id).await?))
}

async fn add_solution(
    State(app): State<App>,
    Me(user): Me,
    Path(id): Path<String>,
    Body(input): Body<SolutionPatch>,
) -> Reply<Solution> {
    let author = Actor { kind: ActorKind::User, id: user.id };
    Ok(Json(app.store.create_solution(&id, author, input).await?))
}

async fn change_solution(
    State(app): State<App>,
    _: Me,
    Path(id): Path<String>,
    Body(patch): Body<SolutionPatch>,
) -> Reply<Solution> {
    Ok(Json(app.store.patch_solution(&id, patch).await?))
}

async fn delete_solution(State(app): State<App>, Me(user): Me, Path(id): Path<String>) -> Done {
    app.store.delete_solution(&id, &user).await?;
    DONE
}

async fn vote(State(app): State<App>, Me(user): Me, Path(id): Path<String>, Body(vote): Body<VoteInput>) -> Done {
    app.store.vote(&id, &user.id, vote).await?;
    DONE
}

async fn adopt(
    State(app): State<App>,
    _: Me,
    Path(id): Path<String>,
    Body(AdoptInput { index }): Body<AdoptInput>,
) -> Reply<Solution> {
    Ok(Json(app.store.adopt_proposal(&id, index).await?))
}
