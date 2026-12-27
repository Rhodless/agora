use std::net::SocketAddr;
use std::panic::resume_unwind;
use std::pin::pin;
use std::sync::Arc;
use std::time::Duration;

use agora_agents::{Engine, Secrets};
use agora_store::{Error, Store};
use axum::body::{Body, to_bytes};
use axum::extract::{MatchedPath, Request, State};
use axum::http::HeaderValue;
use axum::http::header::{
    CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, HeaderName, REFERRER_POLICY, X_CONTENT_TYPE_OPTIONS,
};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Router};
use futures_util::StreamExt;
use tokio::sync::watch;
use tokio::task::JoinHandle;
use tower_http::set_header::SetResponseHeaderLayer;
use tower_http::trace::TraceLayer;
use tracing::Instrument;

use crate::error::Failure;
use crate::extract::{known_host, same_origin};
use crate::throttle::Throttle;
use crate::{mcp, routes, web};

/// Everything comes from this server. Next inlines the data of its pages in scripts, hence `unsafe-inline`; no
/// remote image, so that a message written by an agent cannot leak what it read through an address.
const CONTENT_POLICY: &str = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; \
     img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/// How long requests in flight may take to end once the agents are stopped.
const LAST_REQUESTS: Duration = Duration::from_secs(5);

/// How this process was started. Nothing here can change from the web app.
#[derive(Debug, Clone, Default)]
pub struct Options {
    /// Host names the server answers to, besides localhost: keeps other sites from reaching it through DNS rebinding.
    pub allowed_hosts: Vec<String>,
    /// Address people use, for links in emails. Guessed from the request when absent.
    pub public_url: Option<String>,
    /// Required to claim a new instance that listens on the network. Printed in the terminal.
    pub setup_token: Option<String>,
    /// Lets an instance without sign-in listen on the network. Anyone who reaches it is the owner.
    pub allow_open: bool,
    /// The server listens beyond this machine.
    pub exposed: bool,
}

/// Shared by every handler. Cheap to clone.
#[derive(Clone)]
pub struct App {
    pub store: Store,
    pub engine: Engine,
    pub secrets: Secrets,
    pub options: Arc<Options>,
}

pub fn router(app: App) -> Router {
    let api = Router::new()
        .merge(routes::setup::routes())
        .merge(routes::auth::routes())
        .merge(routes::people::routes())
        .merge(routes::avatars::routes())
        .merge(routes::settings::routes())
        .merge(routes::agents::routes())
        .merge(routes::labels::routes())
        .merge(routes::problems::routes())
        .merge(routes::conversation::routes())
        .merge(routes::inbox::routes())
        .merge(routes::stream::routes())
        .merge(mcp::routes())
        .fallback(async || Failure(Error::not_found("route_not_found")))
        .layer(middleware::map_response(in_json))
        .layer(SetResponseHeaderLayer::if_not_present(CACHE_CONTROL, HeaderValue::from_static("no-store")));
    // Layers added last run first.
    Router::new()
        .nest("/api", api)
        .fallback(web::serve)
        .layer(Extension(Throttle::default()))
        .layer(middleware::from_fn_with_state(app.clone(), guard))
        .layer(header(CONTENT_SECURITY_POLICY, CONTENT_POLICY))
        .layer(header(X_CONTENT_TYPE_OPTIONS, "nosniff"))
        // `no-referrer` would turn the `Origin` of our own forms into `null`.
        .layer(header(REFERRER_POLICY, "same-origin"))
        .layer(TraceLayer::new_for_http().make_span_with(span))
        .with_state(app)
}

fn header(name: HeaderName, value: &'static str) -> SetResponseHeaderLayer<HeaderValue> {
    SetResponseHeaderLayer::if_not_present(name, HeaderValue::from_static(value))
}

/// Names the route, never the address: invitation links and setup links carry their secret in it.
fn span(req: &Request) -> tracing::Span {
    let route = req.extensions().get::<MatchedPath>().map_or("web app", MatchedPath::as_str);
    tracing::debug_span!("request", method = %req.method(), route)
}

/// Turns away what other sites could send through the browser of someone who is signed in.
async fn guard(State(app): State<App>, mut req: Request, next: Next) -> Result<Response, Failure> {
    if !known_host(req.headers(), &app.options) {
        return Err(Error::forbidden("unknown_host").into());
    }
    if !req.method().is_safe() && !same_origin(req.headers(), &app.options) {
        return Err(Error::forbidden("bad_origin").into());
    }
    let (_here, caller) = watch::channel(());
    req.extensions_mut().insert(Caller(caller));
    // A client that leaves must not cut a handler between two writes: the work goes on without it.
    Ok(finished(tokio::spawn(next.run(req).instrument(tracing::Span::current()))).await)
}

/// Whoever sent the request, for the few handlers that have nothing to finish once they are gone.
#[derive(Clone)]
pub struct Caller(watch::Receiver<()>);

impl Caller {
    /// Drops `work` when the caller leaves before its end.
    pub async fn waits_for<T>(mut self, work: impl Future<Output = Result<T, Error>>) -> Result<T, Error> {
        tokio::select! {
            biased;
            done = work => done,
            // Nothing is ever sent: this ends when `guard` is dropped with the connection. Nobody reads the answer.
            _ = self.0.changed() => Err(Error::not_found("provider_not_found")),
        }
    }
}

/// What a task gives, when nobody aborts it. Dropping this future leaves the task running.
pub async fn finished<T>(task: JoinHandle<T>) -> T {
    match task.await {
        Ok(out) => out,
        Err(e) => match e.try_into_panic() {
            Ok(panic) => resume_unwind(panic),
            // Only a runtime that is stopping cancels the task, and it drops whoever waits here.
            Err(_) => std::future::pending().await,
        },
    }
}

/// The framework refuses a bad address or a wrong method with a line of text, or nothing. Callers read one shape.
async fn in_json(response: Response) -> Response {
    let is_json = |kind: &HeaderValue| kind.as_bytes().starts_with(b"application/json");
    if !response.status().is_client_error() || response.headers().get(CONTENT_TYPE).is_some_and(is_json) {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let reason = to_bytes(body, 1000).await.unwrap_or_default();
    let error = Error::invalid("invalid_body").with("reason", String::from_utf8_lossy(&reason));
    let (said, body) = Failure(error).into_response().into_parts();
    parts.headers.extend(said.headers);
    Response::from_parts(parts, body)
}

/// Serves until `shutdown` resolves, then stops the agents and closes the live streams.
pub async fn serve(
    app: App,
    listener: tokio::net::TcpListener,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> anyhow::Result<()> {
    let engine = app.engine.clone();
    let (stop, stopping) = watch::channel(false);
    let service = router(app)
        .layer(middleware::from_fn_with_state(stopping.clone(), end_streams))
        .into_make_service_with_connect_info::<SocketAddr>();
    let server = axum::serve(listener, service).with_graceful_shutdown(async move {
        shutdown.await;
        let _ = stop.send(true); // Received below for as long as the server runs.
    });
    let mut server = pin!(server.into_future());
    tokio::select! {
        // First: with no connection left, the server ends at the very moment it is told to stop.
        biased;
        () = stopped(stopping) => {}
        ended = &mut server => return Ok(ended?),
    }
    engine.shutdown().await;
    // A client that never finishes its request does not keep the process alive.
    match tokio::time::timeout(LAST_REQUESTS, server).await {
        Ok(ended) => Ok(ended?),
        Err(_) => Ok(()),
    }
}

/// Live streams never end by themselves, and a graceful shutdown waits for every answer.
async fn end_streams(State(stopping): State<watch::Receiver<bool>>, req: Request, next: Next) -> Response {
    let response = next.run(req).await;
    if response.headers().get(CONTENT_TYPE).is_none_or(|kind| !kind.as_bytes().starts_with(b"text/event-stream")) {
        return response;
    }
    response.map(|body| Body::from_stream(body.into_data_stream().take_until(Box::pin(stopped(stopping)))))
}

async fn stopped(mut stopping: watch::Receiver<bool>) {
    // An error means that the server is gone, which is the same news.
    let _ = stopping.wait_for(|stop| *stop).await;
}
