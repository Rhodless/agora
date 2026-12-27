//! Whether the app is ready to be used, and its few settings.

use agora_types::{Instance, Settings, SettingsPatch};
use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};

use crate::App;
use crate::error::Reply;
use crate::extract::Body;

pub fn routes() -> Router<App> {
    Router::new().route("/instance", get(instance)).route("/settings", get(read).patch(change))
}

async fn instance(State(app): State<App>) -> Reply<Instance> {
    let locale = app.store.settings().await?.locale;
    let ready = app.store.agents().await?.iter().any(|agent| agent.available && !agent.deleted);
    Ok(Json(Instance { version: env!("CARGO_PKG_VERSION").to_owned(), locale, ready }))
}

async fn read(State(app): State<App>) -> Reply<Settings> {
    Ok(Json(app.store.settings().await?))
}

async fn change(State(app): State<App>, Body(patch): Body<SettingsPatch>) -> Reply<Settings> {
    Ok(Json(app.store.change_settings(patch).await?))
}
