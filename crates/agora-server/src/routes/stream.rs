//! Live events, as server-sent events.

use std::convert::Infallible;
use std::time::Duration;

use agora_types::Event;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::http::header::{CACHE_CONTROL, HeaderName};
use axum::response::IntoResponse;
use axum::response::sse::{self, KeepAlive, Sse};
use axum::routing::get;
use axum::{Extension, Router};
use futures_util::{StreamExt, stream};
use tokio::sync::broadcast::{Receiver, error::RecvError};
use tokio::time::{Interval, interval};

use crate::App;
use crate::caller::Caller;

pub fn routes() -> Router<App> {
    Router::new().route("/stream", get(open))
}

/// A proxy that keeps or compresses an answer waits for more of it: nothing would come before the end of the debate. nginx
/// reads the second one, the others the first.
const AT_ONCE: [(HeaderName, &str); 2] =
    [(CACHE_CONTROL, "no-store, no-transform"), (HeaderName::from_static("x-accel-buffering"), "no")];

/// How often a tab that hears nothing is checked: nothing tells the moment when a session expires.
const CHECK: Duration = Duration::from_secs(60);

async fn open(State(app): State<App>, Extension(caller): Extension<Caller>, headers: HeaderMap) -> impl IntoResponse {
    // The first check is at once: someone may have been sent away just before the tab started to listen.
    let tab = Tab { events: app.store.events(), check: interval(CHECK), caller, app };
    // A browser that reconnects gives back the id it received: it missed what happened in between.
    let hello = sse::Event::default().id("1").comment("connected");
    let missed = headers.contains_key("last-event-id").then(|| to_sse(&Event::Resync));
    let live = stream::unfold(tab, async |mut tab| Some((to_sse(&tab.next().await?), tab)));
    let all = stream::iter([hello]).chain(stream::iter(missed)).chain(live).map(Ok::<_, Infallible>);
    // A comment every 15 seconds: a proxy cuts what stays silent, Cloudflare after 100.
    (AT_ONCE, Sse::new(all).keep_alive(KeepAlive::default()))
}

/// An open tab, for as long as the session that opened it.
struct Tab {
    app: App,
    caller: Caller,
    events: Receiver<Event>,
    check: Interval,
}

impl Tab {
    /// `None` closes the stream.
    async fn next(&mut self) -> Option<Event> {
        loop {
            let event = tokio::select! {
                _ = self.check.tick() => None,
                event = next(&mut self.events) => Some(event?),
            };
            // The end of a session is announced as `People`, which may be among the events that were lost.
            let may_be_over = matches!(event, None | Some(Event::People | Event::Resync));
            if may_be_over && !self.caller.is_here(&self.app).await {
                return None;
            }
            if event.is_some() {
                return event;
            }
        }
    }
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
            store.change_settings(None, SettingsPatch::default()).await.unwrap();
        }
        assert_eq!(next(&mut events).await, Some(Event::Resync));
        assert_eq!(next(&mut events).await, Some(Event::Settings));
    }
}
