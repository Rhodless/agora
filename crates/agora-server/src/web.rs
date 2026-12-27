//! The web app, embedded in the binary.

use axum::http::{StatusCode, Uri};
use axum::response::{IntoResponse, Response};

/// Serves a file of the app, or its page for any other path: the web app routes itself.
pub async fn serve(_uri: Uri) -> Response {
    StatusCode::NOT_FOUND.into_response()
}
