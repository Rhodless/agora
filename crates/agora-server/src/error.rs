use agora_store::{Error, ErrorKind};
use agora_types::ApiError;
use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};

/// Error of a handler. `?` works on every storage and engine call.
pub struct Failure(pub Error);

pub type Reply<T> = Result<Json<T>, Failure>;

/// Reply of a handler that has nothing to say.
pub type Done = Result<StatusCode, Failure>;
pub const DONE: Done = Ok(StatusCode::NO_CONTENT);

impl From<Error> for Failure {
    fn from(e: Error) -> Self {
        Self(e)
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        let Self(Error { kind, mut note }) = self;
        let status = match kind {
            ErrorKind::Invalid => StatusCode::BAD_REQUEST,
            ErrorKind::Unauthorized => StatusCode::UNAUTHORIZED,
            ErrorKind::Forbidden => StatusCode::FORBIDDEN,
            ErrorKind::NotFound => StatusCode::NOT_FOUND,
            ErrorKind::Conflict => StatusCode::CONFLICT,
            ErrorKind::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            ErrorKind::TooMany => StatusCode::TOO_MANY_REQUESTS,
            ErrorKind::Internal => {
                tracing::error!(?note, "request failed");
                note.params.clear();
                StatusCode::INTERNAL_SERVER_ERROR
            }
        };
        let message = english(&note);
        (status, Json(ApiError { error: note, message })).into_response()
    }
}

/// English sentence for a code, from the same catalog the web app translates.
pub fn english(note: &agora_types::Note) -> String {
    static CATALOG: std::sync::LazyLock<std::collections::HashMap<String, String>> = std::sync::LazyLock::new(|| {
        serde_json::from_str(include_str!("../../../web/messages/en/errors.json"))
            .expect("errors.json maps codes to sentences")
    });
    let text = CATALOG.get(&note.code).unwrap_or(&note.code);
    note.params.iter().fold(text.clone(), |s, (k, v)| s.replace(&format!("{{{k}}}"), v))
}
