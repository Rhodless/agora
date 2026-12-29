//! SQLite storage and the rules that keep the data consistent.
//!
//! `Store::read` looks, `Store::write` changes. A write sends the [`Event`](agora_types::Event) that tells connected
//! clients what changed, so callers never have to remember to. Methods are async and run on a blocking thread.

mod db;
mod debates;
mod error;
mod people;
mod providers;
mod questions;
mod row;
mod settings;
pub mod text;

pub use db::{Store, new_id, now};
pub use debates::{DebateChange, NewDebate, NewTurn, TurnChange};
pub use error::{Error, ErrorKind, Result};
pub use people::{LinkTo, Pass};
pub use providers::{ProviderRow, ProviderStatus};
