use std::collections::HashMap;
use std::sync::LazyLock;

use agora_store::{Error, ErrorKind};
use agora_types::{ApiError, Note};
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
        let Self(Error { kind, note, cause }) = self;
        let status = match kind {
            ErrorKind::Invalid => StatusCode::BAD_REQUEST,
            ErrorKind::Unauthorized => StatusCode::UNAUTHORIZED,
            ErrorKind::Forbidden => StatusCode::FORBIDDEN,
            ErrorKind::NotFound => StatusCode::NOT_FOUND,
            ErrorKind::Conflict => StatusCode::CONFLICT,
            ErrorKind::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            ErrorKind::TooMany => StatusCode::TOO_MANY_REQUESTS,
            ErrorKind::Internal => {
                tracing::error!(cause, "request failed");
                StatusCode::INTERNAL_SERVER_ERROR
            }
        };
        let message = english(&note);
        (status, Json(ApiError { error: note, message })).into_response()
    }
}

/// English sentence for a code, from the same catalog the web app translates.
pub fn english(note: &Note) -> String {
    static CATALOG: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
        serde_json::from_str(include_str!("../../../web/messages/en/errors.json"))
            .expect("errors.json maps codes to sentences")
    });
    let text = CATALOG.get(&note.code).unwrap_or(&note.code);
    note.params.iter().fold(text.clone(), |s, (k, v)| s.replace(&format!("{{{k}}}"), v))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn the_cause_of_a_failure_stays_here() {
        let response = Failure(Error::internal("no such table: questions")).into_response();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = axum::body::to_bytes(response.into_body(), 1000).await.unwrap();
        let said: ApiError = serde_json::from_slice(&body).unwrap();
        assert_eq!(said.error, Note::new("internal"));
    }
}
