use std::convert::Infallible;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{StreamExt, stream};
use serde_json::{Value, json};
use tokio::net::TcpListener;
use tokio::sync::Notify;

use super::text_of;

/// What an agent asked.
#[derive(Clone, Debug)]
pub struct Call {
    pub model: String,
    pub system: String,
    pub prompt: String,
}

impl Call {
    /// The synthesizer is the only one asked for JSON.
    pub fn asks_for_consensus(&self) -> bool {
        self.system.contains("\"outcome\"") || self.prompt.contains("\"outcome\"")
    }
}

pub fn opinion(model: &str) -> String {
    format!("The opinion of {model}: one file is enough.")
}

/// What the synthesizer writes when everyone approves.
pub fn consensus(names: &[&str]) -> String {
    let votes: Vec<_> = names.iter().map(|name| json!({ "agent": name, "value": "approve", "comment": "" })).collect();
    json!({
        "outcome": "agreement", "headline": "Keep SQLite.", "text": "Everyone agrees.", "disagreements": [],
        "proposals": [{ "title": "Keep SQLite", "summary": "One file.", "pros": ["Nothing to run"], "cons": [], "compromise": "", "votes": votes }],
    })
    .to_string()
}

pub enum Answer {
    Say(String),
    /// Says it once the test allows it.
    When(Arc<Notify>, String),
    /// Writes this, then thinks forever.
    Hang(&'static str),
    /// HTTP status of a failure.
    Fail(u16),
}

type Script = Arc<dyn Fn(&Call) -> Answer + Send + Sync>;

/// An OpenAI-compatible server offering the models `alpha`, `beta` and `gamma`.
#[derive(Clone)]
pub struct Models {
    pub url: String,
    inner: Arc<Inner>,
}

struct Inner {
    script: Mutex<Script>,
    calls: Mutex<Vec<Call>>,
    open: AtomicUsize,
}

impl Models {
    pub async fn new(script: impl Fn(&Call) -> Answer + Send + Sync + 'static) -> Self {
        let inner = Arc::new(Inner {
            script: Mutex::new(Arc::new(script)),
            calls: Mutex::default(),
            open: AtomicUsize::new(0),
        });
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        let app = Router::new()
            .route("/v1/models", get(list))
            .route("/v1/chat/completions", post(chat))
            .with_state(Arc::clone(&inner));
        tokio::spawn(async { axum::serve(listener, app).await });
        Self { url, inner }
    }

    pub fn now(&self, script: impl Fn(&Call) -> Answer + Send + Sync + 'static) {
        *self.inner.script.lock().unwrap() = Arc::new(script);
    }

    pub fn calls(&self) -> Vec<Call> {
        self.inner.calls.lock().unwrap().clone()
    }

    /// Answers still being written: a stopped agent must hang up.
    pub fn open(&self) -> usize {
        self.inner.open.load(Ordering::SeqCst)
    }
}

async fn list() -> Json<Value> {
    let models = ["alpha", "beta", "gamma"].map(|id| json!({ "id": id, "object": "model" }));
    Json(json!({ "object": "list", "data": models }))
}

async fn chat(State(inner): State<Arc<Inner>>, Json(body): Json<Value>) -> Response {
    let mut call = Call { model: text_of(&body["model"]), system: String::new(), prompt: String::new() };
    for message in body["messages"].as_array().into_iter().flatten() {
        let text = text_of(&message["content"]);
        if message["role"] == "user" { call.prompt += &text } else { call.system += &text }
    }
    let script = Arc::clone(&inner.script.lock().unwrap());
    let answer = script(&call);
    inner.calls.lock().unwrap().push(call);

    let line = Open::new(inner);
    let chunks = |text: &str| -> Vec<String> {
        text.split_inclusive(' ').map(|word| chunk(&json!({ "content": word }), None)).collect()
    };
    let whole = |text: &str| {
        let mut pieces = chunks(text);
        pieces.push(chunk(&json!({}), Some("stop")));
        pieces.push("data: [DONE]\n\n".into());
        stream::iter(pieces)
    };
    let body = match answer {
        Answer::Fail(status) => {
            let error = json!({ "error": { "message": "scripted failure", "type": "server_error" } });
            return (StatusCode::from_u16(status).unwrap(), Json(error)).into_response();
        }
        Answer::Say(text) => whole(&text).boxed(),
        Answer::When(go, text) => {
            let words = whole(&text);
            stream::once(async move { go.notified().await }).flat_map(move |()| words.clone()).boxed()
        }
        Answer::Hang(text) => stream::iter(chunks(text)).chain(stream::pending()).boxed(),
    };
    let body = body.map(Ok::<_, Infallible>);
    let body = body.inspect(move |_| {
        let _ = &line; // Lives as long as the connection.
    });
    ([("content-type", "text/event-stream")], Body::from_stream(body)).into_response()
}

fn chunk(delta: &Value, finish: Option<&str>) -> String {
    let choice = json!({ "index": 0, "delta": delta, "finish_reason": finish });
    format!("data: {}\n\n", json!({ "id": "c", "object": "chat.completion.chunk", "choices": [choice] }))
}

struct Open(Arc<Inner>);

impl Open {
    fn new(inner: Arc<Inner>) -> Self {
        inner.open.fetch_add(1, Ordering::SeqCst);
        Self(inner)
    }
}

impl Drop for Open {
    fn drop(&mut self) {
        self.0.open.fetch_sub(1, Ordering::SeqCst);
    }
}
