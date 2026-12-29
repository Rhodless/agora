//! A real server on a random port, someone who calls it over HTTP, and a model server that answers what the test decides.
#![allow(dead_code, unused_imports)] // Each test file uses its own part.

mod models;

use std::future::Future;
use std::path::Path;
use std::time::Duration;

use agora_agents::{Engine, Secrets};
use agora_server::{App, create_link, serve};
use agora_store::{LinkTo, Store};
use agora_types::*;
use reqwest::header::{COOKIE, HOST, HeaderMap, SET_COOKIE};
use reqwest::{Client, Method, RequestBuilder, Response, StatusCode};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

pub use models::{Answer, Call, Models, debating, silent};

/// Far beyond what anything here takes, so that only a real hang reaches it.
const PATIENCE: Duration = Duration::from_secs(10);

pub const PASSWORD: &str = "correct horse battery";

pub struct Server {
    pub url: String,
    /// Public name, behind a proxy.
    name: Option<String>,
    /// Ada, who manages everything where people sign in.
    ada: Option<Person>,
    dir: TempDir,
    shutdown: oneshot::Sender<()>,
    task: JoinHandle<anyhow::Result<()>>,
}

impl Server {
    /// A new one, that only answers this machine.
    pub async fn new() -> Self {
        Self::with(false, &[]).await
    }

    pub async fn with(allow_open: bool, host_names: &[&str]) -> Self {
        Self::open(tempfile::tempdir().unwrap(), allow_open, host_names).await
    }

    async fn open(dir: TempDir, allow_open: bool, host_names: &[&str]) -> Self {
        let store = Store::open(&dir.path().join("questions.db")).unwrap();
        let secrets = Secrets::load_or_create(&dir.path().join("secret.key")).unwrap();
        let engine = Engine::new(store.clone(), secrets, true);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let name = host_names.first().map(ToString::to_string);
        let host_names = host_names.iter().map(ToString::to_string).collect();
        let (shutdown, stopped) = oneshot::channel();
        let app = App { store: store.clone(), engine, allow_open, host_names };
        let has_accounts = app.has_accounts();
        let task = tokio::spawn(serve(app, listener, async {
            let _ = stopped.await;
        }));
        let mut server = Self { url, name, ada: None, dir, shutdown, task };
        if has_accounts {
            let link = create_link(&store, LinkTo::Admin).await.unwrap().path;
            server.ada = Some(server.visitor().join(&link, "Ada").await);
        }
        server
    }

    /// Stops the server as Ctrl-C does, and starts it again on the same data.
    pub async fn restart(self) -> Self {
        let _ = self.shutdown.send(());
        within("the server stops", self.task).await.unwrap().unwrap();
        Self::open(self.dir, false, &[]).await
    }

    /// Another server on the data as it is on disk right now: what a power cut would leave.
    pub async fn after_power_cut(&self) -> Self {
        let dir = tempfile::tempdir().unwrap();
        for file in std::fs::read_dir(self.dir.path()).unwrap() {
            let file = file.unwrap();
            std::fs::copy(file.path(), dir.path().join(file.file_name())).unwrap();
        }
        Self::open(dir, false, &[]).await
    }

    pub fn data(&self) -> &Path {
        self.dir.path()
    }

    /// Whoever is at this machine or, where people sign in, an admin who did.
    pub fn person(&self) -> Person {
        self.ada.clone().unwrap_or_else(|| self.visitor())
    }

    /// Someone who has not signed in.
    pub fn visitor(&self) -> Person {
        let host = self.name.iter().map(|name| (HOST, name.parse().unwrap())).collect();
        Person::new(&self.url, host)
    }

    /// Someone who opened the link of the team.
    pub async fn member(&self, name: &str) -> Person {
        let link: NewLink = self.person().post("/people/link", json!({})).await;
        self.visitor().join(&link.path, name).await
    }
}

#[derive(Clone)]
pub struct Person {
    pub http: Client,
    pub url: String,
    headers: HeaderMap,
}

impl Person {
    pub fn new(url: &str, headers: HeaderMap) -> Self {
        let http = Client::builder().default_headers(headers.clone()).build().unwrap();
        Self { http, url: url.to_owned(), headers }
    }

    /// The same browser, with the cookies of this answer.
    pub async fn with_cookie(&self, answer: Response) -> Self {
        assert_eq!(answer.status(), StatusCode::OK, "{}", answer.text().await.unwrap());
        let mut headers = self.headers.clone();
        let cookies = answer.headers().get_all(SET_COOKIE).iter().map(|cookie| cookie.to_str().unwrap());
        let cookies: Vec<_> = cookies.map(|cookie| cookie.split(';').next().unwrap()).collect();
        headers.insert(COOKIE, cookies.join("; ").parse().unwrap());
        Self::new(&self.url, headers)
    }

    /// The same browser, behind a proxy that says where it calls from.
    pub fn from(&self, address: &str) -> Self {
        let mut headers = self.headers.clone();
        headers.insert("x-forwarded-for", address.parse().unwrap());
        Self::new(&self.url, headers)
    }

    /// Creates the account that a link gives.
    pub async fn join(&self, link: &str, name: &str) -> Self {
        let body = json!({ "name": name, "email": email(name), "password": PASSWORD });
        let path = link.replace("/join/", "/links/");
        self.with_cookie(self.request(Method::POST, &path).json(&body).send().await.unwrap()).await
    }

    pub async fn sign_in(&self, name: &str, password: &str) -> Self {
        let body = json!({ "email": email(name), "password": password });
        self.with_cookie(self.request(Method::POST, "/sign-in").json(&body).send().await.unwrap()).await
    }

    /// What proves who this is, as the browser keeps it: the session, then that it once signed in.
    pub fn cookie(&self) -> String {
        self.headers[COOKIE].to_str().unwrap().to_owned()
    }

    pub async fn me(&self) -> agora_types::Person {
        self.get::<Me>("/me").await.person.expect("signed in")
    }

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

    /// A request without a body, answered without one.
    pub async fn send(&self, method: Method, path: &str) {
        let response = self.request(method.clone(), path).send().await.unwrap();
        let status = response.status();
        assert_eq!(status, StatusCode::NO_CONTENT, "{method} {path}: {}", response.text().await.unwrap());
    }

    /// The status and the code of a request that must be refused.
    pub async fn refused(&self, method: Method, path: &str, body: impl Serialize) -> (u16, String) {
        refusal(self.request(method, path).json(&body).send().await.unwrap()).await
    }

    pub async fn live(&self) -> Live {
        let response = self.request(Method::GET, "/stream").send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        Live { response, buffer: String::new() }
    }

    pub async fn ask(&self, title: &str) -> Question {
        self.post("/questions", json!({ "title": title })).await
    }
    pub async fn question(&self, id: &str) -> Question {
        self.get(&format!("/questions/{id}")).await
    }
    pub async fn questions(&self, filter: &str) -> Vec<QuestionSummary> {
        self.get(&format!("/questions{filter}")).await
    }

    /// The question once no debate is running on it.
    pub async fn settled(&self, id: &str) -> Question {
        eventually("the debate is over", async || {
            Some(self.question(id).await).filter(|q| q.summary.state != QuestionState::Debating)
        })
        .await
    }

    /// Connects the model server and adds one participant for each of these models. Returns them in that order.
    pub async fn hire<const N: usize>(&self, models: &Models, names: [&str; N]) -> [Agent; N] {
        let provider: Provider =
            self.post("/providers", json!({ "vendor": "custom", "key": "sk-local-test", "baseUrl": models.url })).await;
        assert_eq!(provider.state, ProviderState::Ok, "{:?}", provider.detail);
        let mut agents = Vec::new();
        for name in names {
            let agent = json!({ "name": name, "providerId": provider.id, "model": name.to_lowercase() });
            agents.push(self.post("/agents", agent).await);
        }
        agents.try_into().unwrap()
    }
}

pub fn email(name: &str) -> String {
    format!("{}@example.com", name.to_lowercase())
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
    pub response: Response,
    pub buffer: String,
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
