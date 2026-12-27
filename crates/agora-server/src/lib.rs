//! HTTP server: accounts, API, live events, MCP and the web app, in one binary.

mod app;
mod error;
mod extract;
mod mail;
mod mcp;
mod page;
mod password;
mod routes;
mod throttle;
mod web;

pub use app::{App, Options, router, serve};
pub use error::english;
pub use password::secret;
pub use routes::people::{create_key, create_link};
