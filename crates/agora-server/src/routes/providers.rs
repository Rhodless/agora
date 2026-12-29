//! The plans and keys that reach the models, and signing in to a plan.

use agora_types::*;
use axum::extract::{Path, State};
use axum::routing::{get, patch, post};
use axum::{Extension, Json, Router};

use super::models::STALE;
use crate::App;
use crate::caller::Caller;
use crate::error::{DONE, Done, Reply};

pub fn routes() -> Router<App> {
    Router::new()
        .route("/providers", get(providers).post(add_provider))
        .route("/providers/{id}", patch(patch_provider).delete(delete_provider))
        .route("/providers/{id}/refresh", post(refresh))
        .route("/providers/{id}/sign-in", get(signing_in).post(sign_in))
        .route("/providers/{id}/sign-in/answer", post(answer_sign_in))
        .route("/providers/{id}/sign-out", post(sign_out))
}

async fn providers(State(app): State<App>) -> Reply<Vec<Provider>> {
    app.engine.refresh_stale(STALE);
    Ok(Json(app.engine.providers().await?))
}

async fn add_provider(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    Json(provider): Json<NewProvider>,
) -> Reply<Provider> {
    Ok(Json(app.engine.writing_in(caller.store(&app)).add_provider(provider).await?))
}

async fn patch_provider(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    Path(id): Path<String>,
    Json(patch): Json<ProviderPatch>,
) -> Reply<Provider> {
    Ok(Json(app.engine.writing_in(caller.store(&app)).patch_provider(&id, patch).await?))
}

async fn delete_provider(State(app): State<App>, Path(id): Path<String>) -> Done {
    app.store.delete_provider(&id).await?;
    DONE
}

async fn refresh(State(app): State<App>, Path(id): Path<String>) -> Reply<Provider> {
    Ok(Json(app.engine.refresh(&id).await?))
}

async fn sign_in(State(app): State<App>, Path(id): Path<String>) -> Reply<SignIn> {
    Ok(Json(app.engine.sign_in(&id).await?))
}

async fn signing_in(State(app): State<App>, Path(id): Path<String>) -> Reply<SignIn> {
    Ok(Json(app.engine.signing_in(&id)?))
}

async fn answer_sign_in(
    State(app): State<App>,
    Path(id): Path<String>,
    Json(SignInAnswer { text }): Json<SignInAnswer>,
) -> Done {
    app.engine.answer_sign_in(&id, &text)?;
    DONE
}

async fn sign_out(State(app): State<App>, Path(id): Path<String>) -> Reply<Provider> {
    Ok(Json(app.engine.sign_out(&id).await?))
}
