use std::pin::pin;
use std::sync::Arc;
use std::time::Duration;

use agora_agents::Engine;
use agora_store::{Error, Result, Store};
use agora_types::{NewAgent, ProviderState, Vendor};
use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{DefaultBodyLimit, MatchedPath, Request, State};
use axum::http::HeaderValue;
use axum::http::header::{
    CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, HeaderName, REFERRER_POLICY, X_CONTENT_TYPE_OPTIONS,
};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;
use tokio::sync::watch;
use tower_http::set_header::SetResponseHeaderLayer;
use tower_http::trace::TraceLayer;

use crate::error::Failure;
use crate::guard::guard;
use crate::{mcp, routes, web};

/// Everything comes from this server. Next inlines the data of its pages in scripts, hence `unsafe-inline`; no
/// remote image, so that a text written by a model cannot leak what it read through an address.
const CONTENT_POLICY: &str = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; \
     img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/// Largest body read. Far above any limit of ours, so that whoever pastes a whole book is told which one it breaks.
const MAX_BODY: usize = 16_000_000;

/// How long requests in flight may take to end once the debates are stopped.
const LAST_REQUESTS: Duration = Duration::from_secs(5);

/// Shared by every handler. Cheap to clone.
#[derive(Clone)]
pub struct App {
    pub store: Store,
    pub engine: Engine,
    /// Answers other machines too: whoever reaches it can read everything and spend the plans of its owner.
    pub allow_open: bool,
    /// Public names of the proxy in front, which decides who comes in: the server answers to them, and to other machines.
    pub host_names: Arc<[String]>,
}

impl App {
    /// Looks for the plans signed in on this machine. The first time, each one that answers takes part, so that whoever
    /// just installed Agora can ask at once.
    pub async fn prepare(&self) -> Result<()> {
        self.engine.detect().await?;
        self.add_first_agents().await
    }

    async fn add_first_agents(&self) -> Result<()> {
        // The removed ones are listed too: nobody finds back what they took away.
        if !self.store.agents().await?.is_empty() {
            return Ok(());
        }
        for provider in self.engine.providers().await? {
            if matches!(provider.state, ProviderState::Ok | ProviderState::Limited) {
                // Claude Code and Codex are the tools: Claude and GPT are who speaks.
                let name = match provider.vendor {
                    Vendor::Openai => "GPT",
                    _ => provider.label.split(' ').next().unwrap_or_default(),
                };
                self.store
                    .create_agent(NewAgent {
                        name: name.to_owned(),
                        provider_id: provider.id,
                        model: None,
                        effort: None,
                    })
                    .await?;
            }
        }
        Ok(())
    }

    /// Takes a question out of the list, then stops its debate: none can start in between. It can be restored.
    pub async fn delete(&self, id: &str) -> Result<()> {
        match self.store.delete_question(id).await?.running() {
            Some(debate) => self.engine.stop(&debate.id).await,
            None => Ok(()),
        }
    }
}

fn router(app: App) -> Router {
    let api = Router::new()
        .merge(routes::questions::routes())
        .merge(routes::models::routes())
        .merge(routes::providers::routes())
        .merge(routes::settings::routes())
        .merge(routes::stream::routes())
        .merge(mcp::routes())
        .fallback(async || Failure(Error::not_found("route_not_found")))
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .layer(middleware::map_response(in_json))
        .layer(SetResponseHeaderLayer::if_not_present(CACHE_CONTROL, HeaderValue::from_static("no-store")));
    // Layers added last run first.
    Router::new()
        .nest("/api", api)
        .fallback(web::serve)
        .layer(middleware::from_fn_with_state(app.clone(), guard))
        .layer(header(CONTENT_SECURITY_POLICY, CONTENT_POLICY))
        .layer(header(X_CONTENT_TYPE_OPTIONS, "nosniff"))
        .layer(header(REFERRER_POLICY, "same-origin"))
        .layer(TraceLayer::new_for_http().make_span_with(span))
        .with_state(app)
}

fn header(name: HeaderName, value: &'static str) -> SetResponseHeaderLayer<HeaderValue> {
    SetResponseHeaderLayer::if_not_present(name, HeaderValue::from_static(value))
}

/// Names the route, never the address: a search carries what someone looks for.
fn span(req: &Request) -> tracing::Span {
    let route = req.extensions().get::<MatchedPath>().map_or("web app", MatchedPath::as_str);
    tracing::debug_span!("request", method = %req.method(), route)
}

/// The framework refuses a bad address, a wrong method or a bad body with a line of text, or nothing. Callers read one
/// shape.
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

/// Closes what a previous run left open, serves until `shutdown` resolves, then stops the debates and the live streams.
pub async fn serve(
    app: App,
    listener: tokio::net::TcpListener,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> anyhow::Result<()> {
    app.store.interrupted().await?;
    let engine = app.engine.clone();
    let (stop, stopping) = watch::channel(false);
    let service = router(app).layer(middleware::from_fn_with_state(stopping.clone(), end_streams));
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

#[cfg(test)]
mod tests {
    use agora_agents::Secrets;
    use agora_store::{ProviderRow, ProviderStatus};
    use agora_types::Access;

    use super::*;

    #[tokio::test]
    async fn the_plans_that_answer_take_part_the_first_time_only() {
        let store = Store::memory().unwrap();
        let engine = Engine::new(store.clone(), Secrets::ephemeral(), true);
        for (id, vendor, label, state) in [
            ("claude-code", Vendor::Anthropic, "Claude Code", ProviderState::Ok),
            ("codex", Vendor::Openai, "Codex", ProviderState::Ok),
            ("gemini-cli", Vendor::Google, "Gemini CLI", ProviderState::Limited),
            ("grok", Vendor::Xai, "Grok", ProviderState::SignedOut),
        ] {
            let row = ProviderRow {
                id: id.into(),
                vendor,
                access: Access::Subscription,
                label: label.into(),
                base_url: None,
                key: None,
                key_hint: None,
                status: None,
            };
            store.put_provider(row).await.unwrap();
            store.save_status(id, ProviderStatus::new(state, None)).await.unwrap();
        }
        let app = App { store: store.clone(), engine, allow_open: false, host_names: Arc::default() };
        app.add_first_agents().await.unwrap();
        let agents = store.agents().await.unwrap();
        assert_eq!(agents.iter().map(|agent| agent.name.as_str()).collect::<Vec<_>>(), ["Claude", "GPT", "Gemini"]);

        for agent in &agents {
            store.delete_agent(&agent.id).await.unwrap();
        }
        app.add_first_agents().await.unwrap();
        assert!(store.agents().await.unwrap().iter().all(|agent| agent.deleted), "what was removed stays removed");
    }
}
