use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use agora_types::{Event, Millis};
use rand::RngExt;
use rusqlite::functions::FunctionFlags;
use rusqlite::{Connection, Transaction, TransactionBehavior};
use tokio::sync::broadcast;

use crate::{Result, text};

/// Changes to the schema, in order. `PRAGMA user_version` remembers how many ran: only ever append.
const MIGRATIONS: &[&str] = &[include_str!("schema.sql")];

/// Handle on the database. Cheap to clone.
#[derive(Clone)]
pub struct Store {
    pub(crate) inner: Arc<Inner>,
}

pub(crate) struct Inner {
    // ponytail: one connection for reads and writes, queries take microseconds. Add a pool of WAL readers when they stop doing so.
    db: Mutex<Connection>,
    events: broadcast::Sender<Event>,
}

impl Store {
    /// Opens the database, creating and migrating it as needed. Answers cut by a restart are marked as failed.
    pub fn open(path: &Path) -> Result<Self> {
        Self::start(Connection::open(path)?)
    }

    /// A private in-memory database, for tests.
    pub fn memory() -> Result<Self> {
        Self::start(Connection::open_in_memory()?)
    }

    fn start(mut db: Connection) -> Result<Self> {
        db.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;",
        )?;
        db.create_scalar_function(
            "fold",
            1,
            FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
            |ctx| Ok(text::fold(ctx.get_raw(0).as_str()?)),
        )?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let done: u32 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        for sql in MIGRATIONS.iter().skip(done as usize) {
            tx.execute_batch(sql)?;
        }
        tx.pragma_update(None, "user_version", done.max(MIGRATIONS.len() as u32))?;
        crate::messages::fail_interrupted(&tx)?;
        tx.commit()?;
        Ok(Self { inner: Arc::new(Inner { db: Mutex::new(db), events: broadcast::channel(4096).0 }) })
    }

    /// Runs `f` in a transaction on a blocking thread: all of it happens, or none.
    /// Emit events after it returns, never inside: a client must not hear of a change that is rolled back.
    pub(crate) async fn with<T, F>(&self, f: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Transaction<'_>) -> Result<T> + Send + 'static,
    {
        let inner = Arc::clone(&self.inner);
        let work = move || {
            // A panic in another query rolled its transaction back: the connection is still sound.
            let mut db = inner.db.lock().unwrap_or_else(PoisonError::into_inner);
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let out = f(&tx)?;
            tx.commit()?;
            Ok(out)
        };
        match tokio::task::spawn_blocking(work).await {
            Ok(out) => out,
            Err(e) => std::panic::resume_unwind(e.into_panic()),
        }
    }

    pub fn events(&self) -> broadcast::Receiver<Event> {
        self.inner.events.subscribe()
    }

    pub fn emit(&self, event: Event) {
        let _ = self.inner.events.send(event); // No client connected is not a failure.
    }
}

/// Short random id, safe in URLs and in `<@id>` mentions.
pub fn new_id() -> String {
    const ALPHABET: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    let mut rng = rand::rng();
    (0..12).map(|_| char::from(ALPHABET[rng.random_range(0..ALPHABET.len())])).collect()
}

pub fn now() -> Millis {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    Millis::try_from(since.as_millis()).unwrap_or(Millis::MAX)
}
