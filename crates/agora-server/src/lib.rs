//! HTTP server: the API, the live events, MCP and the web app, in one binary, for the person at this machine or for a team.

mod app;
mod caller;
mod error;
pub mod export;
mod guard;
mod mcp;
mod password;
mod routes;
mod throttle;
mod web;

pub use app::{App, serve};
pub use error::english;
pub use guard::is_here;
pub use password::create_link;
