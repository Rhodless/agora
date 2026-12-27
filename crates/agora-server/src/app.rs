use std::sync::Arc;

use agora_agents::{Engine, Secrets};
use agora_store::Store;
use axum::Router;

use crate::{mcp, routes, web};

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
        .merge(routes::settings::routes())
        .merge(routes::agents::routes())
        .merge(routes::problems::routes())
        .merge(routes::conversation::routes())
        .merge(routes::inbox::routes())
        .merge(routes::stream::routes())
        .merge(mcp::routes());
    Router::new().nest("/api", api).fallback(web::serve).with_state(app)
}

/// Serves until `shutdown` resolves, then stops the agents and closes the live streams.
pub async fn serve(
    _app: App,
    _listener: tokio::net::TcpListener,
    _shutdown: impl Future<Output = ()> + Send + 'static,
) -> anyhow::Result<()> {
    todo!()
}
