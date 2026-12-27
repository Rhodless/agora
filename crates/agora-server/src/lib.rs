//! HTTP server: accounts, API, live events, MCP and the web app, in one binary.

mod app;
mod error;
mod extract;
mod mail;
mod mcp;
mod routes;
mod web;

pub use app::{App, Options, router, serve};
