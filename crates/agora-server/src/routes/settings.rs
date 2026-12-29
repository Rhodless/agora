//! The few settings.

use agora_types::{Settings, SettingsPatch};
use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};

use crate::App;
use crate::error::Reply;

pub fn routes() -> Router<App> {
    Router::new().route("/settings", get(read).patch(change))
}

async fn read(State(app): State<App>) -> Reply<Settings> {
    Ok(Json(app.store.settings().await?))
}

async fn change(State(app): State<App>, Json(patch): Json<SettingsPatch>) -> Reply<Settings> {
    Ok(Json(app.store.change_settings(patch).await?))
}
