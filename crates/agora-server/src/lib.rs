//! HTTP server: the API, the live events, MCP and the web app, in one binary, for the person at this machine.

mod app;
mod error;
pub mod export;
mod extract;
mod guard;
mod mcp;
mod routes;
mod web;

pub use app::{App, router, serve};
pub use error::english;
