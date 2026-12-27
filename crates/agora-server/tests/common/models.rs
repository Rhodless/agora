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

use super::text_of;

/// What a model was asked.
#[derive(Clone, Debug)]
pub struct Call {
    pub model: String,
    pub system: String,
    pub prompt: String,
}

impl Call {
    /// Whoever writes the result is the only one asked for JSON.
    pub fn asks_for_result(&self) -> bool {
        self.prompt.contains("\"agreement\"")
    }
}

/// Models that play a whole debate: Alpha gives up its first answer because of what Beta said, and all end up together.
pub fn debating(call: &Call) -> Answer {
    let (model, rival) = (call.model.as_str(), if call.model == "beta" { "Alpha" } else { "Beta" });
    let of = |name: &str| format!("One file is enough for {}.", name.to_lowercase());
    Answer::Say(if call.asks_for_result() {
        let stand = |name: &str| json!({ "agent": name, "stand": "for", "reason": "Nothing to run" });
        let names = ["Alpha", "Beta", "Gamma"].into_iter().filter(|name| call.prompt.contains(&format!("\"{name}\"")));
        json!({
            "answer": "Keep SQLite.", "why": "It is **one file**.", "agreement": "agree",
            "options": [{ "title": "Keep SQLite", "detail": "One file.", "stands": names.map(stand).collect::<Vec<_>>() }],
            "disagreements": [], "check": ["Measure the writes"],
        })
        .to_string()
    } else if call.prompt.contains("AGAINST: <") {
        format!("AGAINST: {rival} | \"{}\" | Two servers cannot share it.\n\nWhat {model} attacks.", of(rival))
    } else if call.prompt.contains("DROPPED: <") {
        let dropped = if model == "alpha" { "DROPPED: Postgres | It needs a server | Beta\n" } else { "" };
        format!("CLAIM: Keep SQLite.\n{dropped}\nWhat {model} keeps.")
    } else {
        format!("CLAIM: {} it is.\n\n{}", if model == "alpha" { "Postgres" } else { "SQLite" }, of(model))
    })
}

/// Begins, and never ends.
pub fn silent(_: &Call) -> Answer {
    Answer::Hang("CLAIM: Wait.\n\nLet me think")
}

pub enum Answer {
    Say(String),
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

    /// Answers still being written: a stopped debate must hang up.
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
