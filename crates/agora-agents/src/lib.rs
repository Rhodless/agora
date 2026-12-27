//! Agents: how to reach models, what to ask them, and how a debate is run.
//!
//! A `Backend` hides where a model lives. Command line tools run in a sandbox with the
//! subscription signed in on the host; HTTP APIs use a key. The engine does not know the difference.

mod api;
mod backend;
mod cli;
mod consensus;
mod debate;
mod draft;
mod engine;
mod live;
mod prompts;
mod providers;
mod secrets;

pub use cli::sandbox_name;
pub use engine::Engine;
pub use secrets::Secrets;

use backend::{AgentError, Ask, Backend, Target, TextSink};
