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

/// What an agent asked.
#[derive(Clone, Debug)]
pub struct Call {
    pub model: String,
    pub system: String,
    pub prompt: String,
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
    let (pieces, hang) = match answer {
        Answer::Fail(status) => {
            let error = json!({ "error": { "message": "scripted failure", "type": "server_error" } });
            return (StatusCode::from_u16(status).unwrap(), Json(error)).into_response();
        }
        Answer::Hang(text) => (chunks(text), true),
        Answer::Say(text) => {
            let mut pieces = chunks(&text);
            pieces.push(chunk(&json!({}), Some("stop")));
            pieces.push("data: [DONE]\n\n".into());
            (pieces, false)
        }
    };
    let rest = stream::once(async move { if hang { std::future::pending().await } }).filter(|()| async { false }.await_false());
    let body = stream::iter(pieces.into_iter().map(Ok::<_, Infallible>)).chain(rest.map(|()| Ok(String::new())));
    let body = body.map(move |piece| {
        let _ = &line;
        piece
    });
    ([("content-type", "text/event-stream")], Body::from_stream(body)).into_response()
}
