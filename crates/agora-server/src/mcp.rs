//! MCP server: lets Claude Code and other tools add problems and run debates as the holder of a token.

use axum::Router;

use crate::App;

pub fn routes() -> Router<App> {
    Router::new()
}
