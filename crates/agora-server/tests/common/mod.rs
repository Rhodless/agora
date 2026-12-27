//! A real server on a random port, people who call it over HTTP, and the outside world it depends on:
//! a model server that answers what the test decides, and a mail server that keeps what it receives.
#![allow(dead_code, unused_imports)] // Each test file uses its own part.

mod mailbox;
mod models;

use std::future::Future;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use agora_agents::{Engine, Secrets};
use agora_server::{App, Options, serve};
use agora_store::Store;
use agora_types::*;
use reqwest::{Client, Method, RequestBuilder, Response, StatusCode};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

pub use mailbox::Mailbox;
pub use models::{Answer, Call, Models, consensus, opinion};

/// Far beyond what anything here takes, so that only a real hang reaches it.
const PATIENCE: Duration = Duration::from_secs(10);
pub const PASSWORD: &str = "correct horse battery";

pub struct Server {
    pub url: String,
    dir: TempDir,
    shutdown: oneshot::Sender<()>,
    task: JoinHandle<anyhow::Result<()>>,
}

impl Server {
    /// A new instance on this machine: nobody owns it yet.
    pub async fn new() -> Self {
        Self::with(Options::default()).await
    }

    pub async fn with(options: Options) -> Self {
        Self::open(tempfile::tempdir().unwrap(), options).await
    }

    async fn open(dir: TempDir, options: Options) -> Self {
        let store = Store::open(&dir.path().join("agora.db")).unwrap();
        let secrets = Secrets::load_or_create(&dir.path().join("secret.key")).unwrap();
        let engine = Engine::new(store.clone(), secrets.clone());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let (shutdown, stopped) = oneshot::channel();
        let app = App { store, engine, secrets, options: Arc::new(options) };
        let task = tokio::spawn(serve(app, listener, async {
            let _ = stopped.await;
        }));
        Self { url, dir, shutdown, task }
    }

    /// Stops the server as Ctrl-C does, and starts it again on the same data.
    pub async fn restart(self, options: Options) -> Self {
        let _ = self.shutdown.send(());
        within("the server stops", self.task).await.unwrap().unwrap();
        Self::open(self.dir, options).await
    }

    /// Another server on the data as it is on disk right now: what a power cut would leave.
    pub async fn after_power_cut(&self) -> Self {
        let dir = tempfile::tempdir().unwrap();
        for file in std::fs::read_dir(self.dir.path()).unwrap() {
            let file = file.unwrap();
            std::fs::copy(file.path(), dir.path().join(file.file_name())).unwrap();
        }
        Self::open(dir, Options::default()).await
    }

    pub fn data(&self) -> &Path {
        self.dir.path()
    }

    /// Someone in front of a browser that never came here.
    pub fn visitor(&self) -> Person {
        Person { http: Client::builder().cookie_store(true).build().unwrap(), url: self.url.clone() }
    }

    /// The only person of an instance without sign-in, past the setup.
    pub async fn solo(&self) -> Person {
        let person = self.visitor();
        let _: User = person.post("/setup/owner", owner(SignInMode::None)).await;
        person.done("/setup/finish").await;
        person
    }

    /// The owner of a team open to `acme.test`, past the setup.
    pub async fn team(&self) -> Person {
        let person = self.visitor();
        let _: User = person.post("/setup/owner", owner(SignInMode::Email)).await;
        person.done("/setup/finish").await;
        person
    }

    /// Someone the owner invited, who chose a password. Returns their id too.
    pub async fn colleague(&self, owner: &Person, name: &str, role: Role) -> (Person, String) {
        let email = format!("{}@acme.test", name.to_lowercase());
        let invited: Value = owner.post("/users", json!({ "email": email, "name": name, "role": role })).await;
        let person = self.visitor();
        let user: User = person.post(&invite_path(&invited), json!({ "password": PASSWORD })).await;
        (person, user.id)
    }
}

/// Where the web app accepts the invitation behind a link.
pub fn invite_path(invited: &Value) -> String {
    let link = invited["link"].as_str().expect("a link");
    format!("/auth/invites/{}", link.strip_prefix("/invite/").expect("a path of the web app"))
}

pub fn owner(mode: SignInMode) -> SetupOwner {
    let email = mode == SignInMode::Email;
    SetupOwner {
        token: None,
        locale: Locale::En,
        workspace_name: "Acme".into(),
        mode,
        domains: if email { vec!["acme.test".into()] } else { vec![] },
        join: email.then_some(JoinPolicy::Invite),
        name: "Ada Owner".into(),
        email: email.then(|| "ada@acme.test".into()),
        password: email.then(|| PASSWORD.into()),
    }
}

/// A browser: it keeps its cookies.
#[derive(Clone)]
pub struct Person {
    pub http: Client,
    pub url: String,
}

impl Person {
    pub fn request(&self, method: Method, path: &str) -> RequestBuilder {
        self.http.request(method, format!("{}/api{path}", self.url))
    }

    async fn call<T: DeserializeOwned>(&self, method: Method, path: &str, body: Option<impl Serialize>) -> T {
        let mut request = self.request(method.clone(), path);
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        let text = response.text().await.unwrap();
        assert!(status.is_success(), "{method} {path}: {status} {text}");
        serde_json::from_str(&text).unwrap_or_else(|e| panic!("{method} {path}: {e} in {text}"))
    }

    pub async fn get<T: DeserializeOwned>(&self, path: &str) -> T {
        self.call(Method::GET, path, None::<()>).await
    }
    pub async fn post<T: DeserializeOwned>(&self, path: &str, body: impl Serialize) -> T {
        self.call(Method::POST, path, Some(body)).await
    }
    pub async fn put<T: DeserializeOwned>(&self, path: &str, body: impl Serialize) -> T {
        self.call(Method::PUT, path, Some(body)).await
    }
    pub async fn patch<T: DeserializeOwned>(&self, path: &str, body: impl Serialize) -> T {
        self.call(Method::PATCH, path, Some(body)).await
    }

    /// A POST that needs no body, and whose answer does not matter.
    pub async fn done(&self, path: &str) {
        self.send(Method::POST, path, json!({})).await;
    }
    pub async fn delete(&self, path: &str) {
        self.send(Method::DELETE, path, json!({})).await;
    }
    /// A request whose answer does not matter.
    pub async fn send(&self, method: Method, path: &str, body: Value) {
        let response = self.request(method.clone(), path).json(&body).send().await.unwrap();
        let status = response.status();
        assert!(status.is_success(), "{method} {path}: {status} {}", response.text().await.unwrap());
    }

    /// The status and the code of a request that must be refused.
    pub async fn refused(&self, method: Method, path: &str, body: impl Serialize) -> (u16, String) {
        refusal(self.request(method, path).json(&body).send().await.unwrap()).await
    }

    pub async fn live(&self) -> Live {
        let response = self.request(Method::GET, "/stream").send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let mut live = Live { response, buffer: String::new() };
        live.until("hello", |e| matches!(e, Event::Hello).then_some(())).await;
        live
    }

    pub async fn problem(&self, title: &str) -> ProblemDetail {
        self.post("/problems", json!({ "title": title })).await
    }
    pub async fn say(&self, problem: &str, text: &str) -> Message {
        self.post(&format!("/problems/{problem}/messages"), json!({ "text": text })).await
    }
    pub async fn conversation(&self, problem: &str) -> Vec<Message> {
        self.get(&format!("/problems/{problem}/messages")).await
    }
    pub async fn replies(&self, root: &str) -> Vec<Message> {
        self.get::<Thread>(&format!("/messages/{root}/thread")).await.replies
    }
    pub async fn status_of(&self, problem: &str) -> ProblemStatus {
        self.get::<ProblemDetail>(&format!("/problems/{problem}")).await.summary.status
    }

    /// Connects the model server and gives one agent to each of these models. Returns them in that order.
    pub async fn hire<const N: usize>(&self, models: &Models, names: [&str; N]) -> [Agent; N] {
        let provider: Provider = self
            .post(
                "/providers",
                json!({ "vendor": "custom", "label": "Local", "key": "sk-local-test", "baseUrl": models.url }),
            )
            .await;
        assert_eq!(provider.state, ProviderState::Ok, "{:?}", provider.detail);
        let mut agents = Vec::new();
        for name in names {
            let agent = json!({ "name": name, "providerId": provider.id, "model": name.to_lowercase() });
            agents.push(self.post("/agents", agent).await);
        }
        agents.try_into().unwrap()
    }
}

pub async fn refusal(response: Response) -> (u16, String) {
    let (url, status) = (response.url().clone(), response.status());
    let text = response.text().await.unwrap();
    assert!(!status.is_success(), "{url} must be refused, got {status} {text}");
    let error: ApiError = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{url}: {e} in {status} {text}"));
    assert_ne!(error.message, error.error.code, "{} has no English sentence", error.error.code);
    (status.as_u16(), error.error.code)
}

/// What an open tab receives.
pub struct Live {
    response: Response,
    buffer: String,
}

impl Live {
    /// The next event, or `None` once the server closed the stream.
    pub async fn next(&mut self) -> Option<Event> {
        loop {
            if let Some((frame, rest)) = self.buffer.split_once("\n\n") {
                let data: String = frame.lines().filter_map(|l| l.strip_prefix("data:")).collect();
                self.buffer = rest.to_owned();
                if !data.is_empty() {
                    return Some(serde_json::from_str(&data).unwrap());
                }
                continue; // A heartbeat.
            }
            let chunk = self.response.chunk().await.ok()??;
            self.buffer.push_str(std::str::from_utf8(&chunk).unwrap());
        }
    }

    /// Reads events until one gives an answer.
    pub async fn until<T>(&mut self, what: &str, mut pick: impl FnMut(Event) -> Option<T>) -> T {
        within(what, async {
            loop {
                let event = self.next().await.unwrap_or_else(|| panic!("the stream closed before: {what}"));
                if let Some(found) = pick(event) {
                    return found;
                }
            }
        })
        .await
    }

    /// Everything received before the message that says `text`.
    pub async fn before(&mut self, text: &str) -> Vec<Event> {
        let mut seen = Vec::new();
        self.until(text, |event| {
            let last = matches!(&event, Event::Message { message } if message.text == text);
            seen.push(event);
            last.then_some(())
        })
        .await;
        seen
    }
}

pub fn over(message: &Message) -> bool {
    !matches!(message.status, MessageStatus::Pending | MessageStatus::Streaming)
}

pub async fn within<T>(what: &str, future: impl Future<Output = T>) -> T {
    tokio::time::timeout(PATIENCE, future).await.unwrap_or_else(|_| panic!("nothing after {PATIENCE:?}: {what}"))
}

/// Asks again until the answer comes.
pub async fn eventually<T, F: Future<Output = Option<T>>>(what: &str, mut ask: impl FnMut() -> F) -> T {
    within(what, async {
        loop {
            if let Some(found) = ask().await {
                return found;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
}

pub fn text_of(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts.iter().map(|p| text_of(&p["text"])).collect(),
        _ => String::new(),
    }
}
