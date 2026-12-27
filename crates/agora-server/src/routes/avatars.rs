//! Pictures of people: their own to change, everyone's to see.

use agora_store::Error;
use agora_types::User;
use axum::extract::{Path, Query, Request, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use serde::Deserialize;

use crate::app::App;
use crate::error::{DONE, Done, Failure, Reply};
use crate::extract::{Me, read_body};

/// The web app sends about 20 KB.
const MAX_PICTURE: usize = 1_000_000;

pub fn routes() -> Router<App> {
    Router::new().route("/me/avatar", put(replace).delete(remove)).route("/avatars/{id}", get(show))
}

async fn replace(State(app): State<App>, Me(user): Me, req: Request) -> Reply<User> {
    let bytes = read_body(req, MAX_PICTURE, "picture_too_large").await?;
    Ok(Json(app.store.set_avatar(&user.id, bytes).await?))
}

async fn remove(State(app): State<App>, Me(user): Me) -> Done {
    app.store.delete_avatar(&user.id).await?;
    DONE
}

#[derive(Deserialize)]
struct Asked {
    #[serde(default)]
    v: String,
}

async fn show(
    State(app): State<App>,
    _: Me,
    Path(id): Path<String>,
    Query(asked): Query<Asked>,
) -> Result<Response, Failure> {
    let avatar = app.store.avatar(&id).await?.ok_or_else(|| Error::not_found("picture_not_found"))?;
    // Under the address of another version, a browser would keep the wrong picture for a year.
    let current = asked.v == avatar.version;
    let cache = if current { "private, max-age=31536000, immutable" } else { "no-store" };
    // The file comes from someone else: opened by itself, it is a picture and nothing more.
    let headers = [
        (CONTENT_TYPE, avatar.kind.as_str()),
        (X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (CONTENT_SECURITY_POLICY, "default-src 'none'"),
        (CACHE_CONTROL, cache),
    ];
    Ok((headers, avatar.bytes).into_response())
}
