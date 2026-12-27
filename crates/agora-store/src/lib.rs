//! SQLite storage and the rules that keep the data consistent.
//!
//! `Store::read` looks, `Store::write` changes. A write sends the [`Event`](agora_types::Event) that tells connected
//! clients what changed, so callers never have to remember to. Methods are async and run on a blocking thread.

mod avatars;
mod db;
mod debates;
mod drafts;
mod error;
mod labels;
mod messages;
mod notifications;
pub mod page;
mod people;
mod problems;
mod providers;
mod row;
mod search;
mod settings;
mod solutions;
pub mod text;

pub use avatars::Avatar;
pub use db::{Store, new_id, now};
pub use debates::{DebateChange, NewDebate};
pub use drafts::{DraftChange, Drafted};
pub use error::{Error, ErrorKind, Result};
pub use messages::{MessageChange, MessageDraft};
pub use notifications::NewNotification;
pub use people::{Credentials, NewUser, UserPatch};
pub use providers::{ProviderRow, ProviderStatus};
pub use settings::{Config, StoredMail};
