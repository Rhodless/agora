//! Live events, as server-sent events.

use std::convert::Infallible;

use agora_types::Event;
use axum::Router;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::IntoResponse;
use axum::response::sse::{self, KeepAlive, Sse};
use axum::routing::get;
use futures_util::{StreamExt, stream};
use tokio::sync::broadcast::{Receiver, error::RecvError};

use crate::App;

pub fn routes() -> Router<App> {
    Router::new().route("/stream", get(open))
}

async fn open(State(app): State<App>, headers: HeaderMap) -> impl IntoResponse {
    let events = app.store.events();
    // A browser that reconnects gives back the id it received: it missed what happened in between.
    let hello = sse::Event::default().id("1").comment("connected");
    let missed = headers.contains_key("last-event-id").then(|| to_sse(&Event::Resync));
    let live = stream::unfold(events, async |mut events| Some((to_sse(&next(&mut events).await?), events)));
    Sse::new(stream::iter([hello]).chain(stream::iter(missed)).chain(live).map(Ok::<_, Infallible>))
        .keep_alive(KeepAlive::default())
}

/// `None` once nothing more can happen.
async fn next(events: &mut Receiver<Event>) -> Option<Event> {
    match events.recv().await {
        Ok(event) => Some(event),
        Err(RecvError::Lagged(_)) => Some(Event::Resync),
        Err(RecvError::Closed) => None,
    }
}

fn to_sse(event: &Event) -> sse::Event {
    let json = serde_json::to_string(event).expect("events are plain data");
    sse::Event::default().data(json)
}

#[cfg(test)]
mod tests {
    use agora_store::Store;
    use agora_types::SettingsPatch;

    use super::*;

    #[tokio::test]
    async fn a_client_that_lost_events_is_told_to_read_again() {
        let store = Store::memory().unwrap();
        let mut events = store.events();
        for _ in 0..5000 {
            store.change_settings(SettingsPatch::default()).await.unwrap();
        }
        assert_eq!(next(&mut events).await, Some(Event::Resync));
        assert_eq!(next(&mut events).await, Some(Event::Settings));
    }
}
