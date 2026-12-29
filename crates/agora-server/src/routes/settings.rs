//! The few settings.

use agora_store::Error;
use agora_types::{Settings, SettingsPatch};
use axum::extract::State;
use axum::routing::get;
use axum::{Extension, Json, Router};

use crate::App;
use crate::caller::Caller;
use crate::error::Reply;

pub fn routes() -> Router<App> {
    Router::new().route("/settings", get(read).patch(change))
}

async fn read(State(app): State<App>, Extension(caller): Extension<Caller>) -> Reply<Settings> {
    Ok(Json(app.store.settings(caller.id()).await?))
}

async fn change(
    State(app): State<App>,
    Extension(caller): Extension<Caller>,
    Json(patch): Json<SettingsPatch>,
) -> Reply<Settings> {
    // The rounds are everyone's.
    if patch.rounds.is_some() && caller.person.as_ref().is_some_and(|person| !person.admin) {
        return Err(Error::forbidden("admins_only").into());
    }
    Ok(Json(app.store.change_settings(caller.id(), patch).await?))
}
