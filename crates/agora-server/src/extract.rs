use std::time::Duration;

use agora_store::{Error, ErrorKind, Result};
use axum::extract::{FromRequest, Request};
use futures_util::StreamExt;
use serde::de::DeserializeOwned;

use crate::error::Failure;

/// Largest body accepted. The longest context is 24,000 characters; the rest is room for JSON escapes.
const MAX_BODY: usize = 1_000_000;

/// Time to send a body: a silent client does not hold on for ever.
const BODY_TIME: Duration = Duration::from_secs(60);

/// JSON body, read with a size limit. Fails with `invalid_body` or `body_too_large`.
pub struct Body<T>(pub T);

impl<T: DeserializeOwned, S: Sync> FromRequest<S> for Body<T> {
    type Rejection = Failure;

    async fn from_request(req: Request, _: &S) -> Result<Self, Failure> {
        let parsed = serde_json::from_slice(&read(req).await?);
        Ok(Self(parsed.map_err(|e| Error::invalid("invalid_body").with("reason", e))?))
    }
}

async fn read(req: Request) -> Result<Vec<u8>> {
    let mut chunks = req.into_body().into_data_stream();
    let mut body = Vec::new();
    let mut size = 0;
    let read = async {
        // The excess is read without being kept: hanging up in the middle would lose the answer.
        while let Some(chunk) = chunks.next().await {
            let chunk = chunk.map_err(|_| Error::invalid("invalid_body"))?;
            size += chunk.len();
            if size <= MAX_BODY {
                body.extend_from_slice(&chunk);
            }
        }
        Ok::<_, Error>(())
    };
    let late = |_| Error::invalid("invalid_body").with("reason", "too slow");
    tokio::time::timeout(BODY_TIME, read).await.map_err(late)??;
    if size > MAX_BODY { Err(Error::new(ErrorKind::TooLarge, "body_too_large")) } else { Ok(body) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn a_body_that_never_ends_is_given_up() {
        let first = futures_util::stream::iter([Ok::<_, std::io::Error>("{")]);
        let body = axum::body::Body::from_stream(first.chain(futures_util::stream::pending()));
        let read = Body::<serde_json::Value>::from_request(Request::new(body), &());
        let gave_up = tokio::time::timeout(2 * BODY_TIME, read).await.expect("an end");
        assert_eq!(gave_up.err().expect("refused").0.note.code, "invalid_body");
    }
}
