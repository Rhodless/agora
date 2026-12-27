//! Live events, as server-sent events.

use std::convert::Infallible;
use std::time::Duration;

use agora_types::Event;
use axum::Router;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderName};
use axum::response::sse::{self, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use futures_util::{StreamExt, stream};
use tokio::sync::broadcast;
use tokio::time::{Instant, Interval, MissedTickBehavior, interval_at};

use crate::App;
use crate::error::Failure;
use crate::extract::signed_in;

const BEAT: Duration = Duration::from_secs(20);

pub fn routes() -> Router<App> {
    Router::new().route("/stream", get(open))
}

async fn open(State(app): State<App>, headers: HeaderMap) -> Result<Response, Failure> {
    // Subscribed before anything is read: nothing that happens from now on is missed.
    let events = app.store.events();
    let user_id = signed_in(&app, &headers).await?.id;
    let mut beat = interval_at(Instant::now() + BEAT, BEAT);
    beat.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let live = Live { app, user_id, headers, events, beat };

    let hello = stream::iter([to_sse(&Event::Hello)]);
    let events = stream::unfold(live, |mut live| async { Some((live.next().await?, live)) });
    // Nginx would otherwise hold events until its buffer is full.
    let unbuffered = [(HeaderName::from_static("x-accel-buffering"), "no")];
    Ok((unbuffered, Sse::new(hello.chain(events).map(Ok::<_, Infallible>))).into_response())
}

/// One connected tab.
struct Live {
    app: App,
    user_id: String,
    /// The request that opened the stream, checked again at every beat.
    headers: HeaderMap,
    events: broadcast::Receiver<Event>,
    beat: Interval,
}

impl Live {
    /// Next thing to send. `None` closes the stream; the web app then reconnects and reads everything again.
    async fn next(&mut self) -> Option<sse::Event> {
        loop {
            tokio::select! {
                _ = self.beat.tick() => return self.still_here().await.then(|| sse::Event::default().comment("beat")),
                // An error means that this client is too slow and lost events.
                event = self.events.recv() => match event.ok()? {
                    // Sent when a session ends too: the tabs that shared it hear nothing more.
                    Event::Users if !self.still_here().await => return None,
                    event if concerns(&event, &self.user_id) => return Some(to_sse(&event)),
                    _ => {}
                },
            }
        }
    }

    /// The session may have ended, or its owner been disabled.
    async fn still_here(&self) -> bool {
        signed_in(&self.app, &self.headers).await.is_ok_and(|user| user.id == self.user_id)
    }
}

fn concerns(event: &Event, me: &str) -> bool {
    match event {
        Event::Notification { user_id } => user_id == me,
        Event::Typing { user_id, .. } => user_id != me,
        _ => true,
    }
}

fn to_sse(event: &Event) -> sse::Event {
    let json = serde_json::to_string(event).expect("events are plain data");
    sse::Event::default().data(json)
}

#[cfg(test)]
mod tests {
    use agora_agents::{Engine, Secrets};
    use agora_store::{NewUser, Store, now};
    use agora_types::{JoinPolicy, Role, SignInMode, UserStatus};
    use axum::http::HeaderValue;
    use axum::http::header::COOKIE;

    use super::*;
    use crate::password::digest;

    async fn tab() -> Live {
        let store = Store::memory().unwrap();
        store.set_sign_in(SignInMode::Email, vec![], JoinPolicy::Invite).await.unwrap();
        let user = NewUser {
            email: Some("ada@acme.test".into()),
            name: "Ada".into(),
            role: Role::Admin,
            status: UserStatus::Active,
            locale: None,
            owner: true,
            password_hash: None,
        };
        let user_id = store.create_user(user).await.unwrap().id;
        store.create_session(&user_id, &digest("token"), now() + 60_000).await.unwrap();
        let events = store.events();
        let secrets = Secrets::ephemeral();
        let engine = Engine::new(store.clone(), secrets.clone());
        let app = App { store, engine, secrets, options: Default::default() };
        let headers = HeaderMap::from_iter([(COOKIE, HeaderValue::from_static("agora_session=token"))]);
        Live { app, user_id, headers, events, beat: interval_at(Instant::now() + BEAT, BEAT) }
    }

    #[tokio::test(start_paused = true)]
    async fn the_stream_ends_with_the_session() {
        let mut tab = tab().await;
        assert!(tab.next().await.is_some(), "a heartbeat");
        tab.app.store.delete_session(&digest("token")).await.unwrap();
        assert!(tab.next().await.is_none());
    }

    #[tokio::test]
    async fn a_client_that_lost_events_starts_over() {
        let mut tab = tab().await;
        for _ in 0..10_000 {
            tab.app.store.emit(Event::Problems);
        }
        assert!(tab.next().await.is_none());
    }

    #[tokio::test]
    async fn people_only_hear_what_concerns_them() {
        let mut tab = tab().await;
        let me = tab.user_id.clone();
        let typing = |user_id: &str| Event::Typing { problem_id: "p".into(), thread_id: None, user_id: user_id.into() };
        for event in [typing(&me), Event::Notification { user_id: "bob".into() }, Event::Settings, typing("bob")] {
            tab.app.store.emit(event);
        }
        for heard in [Event::Settings, typing("bob")] {
            assert_eq!(format!("{:?}", tab.next().await), format!("{:?}", Some(to_sse(&heard))));
        }
    }
}
