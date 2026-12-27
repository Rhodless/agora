use std::path::{Path, PathBuf};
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
        let store = Self::attach(path)?;
        {
            let mut db = store.inner.db.lock().unwrap_or_else(PoisonError::into_inner);
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            crate::messages::fail_interrupted(&tx)?;
            tx.commit()?;
        }
        Ok(store)
    }

    /// Opens the database of a server that may be running: leaves the answers it is writing alone.
    pub fn attach(path: &Path) -> Result<Self> {
        Self::start(Connection::open(path)?)
    }

    /// A private in-memory database, for tests.
    pub fn memory() -> Result<Self> {
        Self::start(Connection::open_in_memory()?)
    }

    /// Folder of the database, links resolved. `None` when it is in memory.
    pub fn folder(&self) -> Option<PathBuf> {
        let db = self.inner.db.lock().unwrap_or_else(PoisonError::into_inner);
        Path::new(db.path()?).parent()?.canonicalize().ok()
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
        tx.commit()?;
        Ok(Self { inner: Arc::new(Inner { db: Mutex::new(db), events: broadcast::channel(4096).0 }) })
    }

    /// Runs `f` in a transaction on a blocking thread: all of it happens, or none.
    pub(crate) async fn with<T, F>(&self, f: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Transaction<'_>) -> Result<T> + Send + 'static,
    {
        self.publish(|tx, _| f(tx)).await
    }

    /// Like [`Store::with`], then tells clients about the events `f` collected: never of a change that is rolled back.
    pub(crate) async fn publish<T, F>(&self, f: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Transaction<'_>, &mut Vec<Event>) -> Result<T> + Send + 'static,
    {
        let store = self.clone();
        let work = move || {
            // A panic in another query rolled its transaction back: the connection is still sound.
            let mut db = store.inner.db.lock().unwrap_or_else(PoisonError::into_inner);
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let mut events = Vec::new();
            let out = f(&tx, &mut events)?;
            tx.commit()?;
            // The connection is still ours: clients hear of two changes in the order they were made.
            events.into_iter().for_each(|event| store.emit(event));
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

#[cfg(test)]
mod tests {
    use agora_types::{Actor, ActorKind, MessageKind, MessageStatus, ProblemPatch};

    use super::*;
    use crate::MessageDraft;

    #[tokio::test]
    async fn only_a_starting_server_gives_up_on_answers() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("agora.db");
        let running = Store::open(&path).unwrap();
        let insert = "INSERT INTO users (id, name, role, status, color, created_at) VALUES ('ana', 'Ana', 'member', 'active', 'blue', 0)";
        running.with(move |tx| Ok(tx.execute(insert, [])?)).await.unwrap();
        let input = ProblemPatch { title: Some("Pricing".into()), ..Default::default() };
        let problem = running.create_problem("ana", input).await.unwrap();
        let draft = MessageDraft {
            problem_id: problem.summary.id,
            thread_id: None,
            author: Actor { kind: ActorKind::Agent, id: "claude".into() },
            kind: MessageKind::Text,
            status: MessageStatus::Streaming,
            text: "So far".into(),
            round: None,
            debate_id: None,
            reply_to: None,
        };
        let id = running.insert_message(draft).await.unwrap().id;
        assert_eq!(running.folder(), dir.path().canonicalize().ok());
        assert_eq!(Store::memory().unwrap().folder(), None);
        let status = async |store: Store| store.message(&id).await.unwrap().unwrap().status;
        assert_eq!(status(Store::attach(&path).unwrap()).await, MessageStatus::Streaming);
        assert_eq!(status(Store::open(&path).unwrap()).await, MessageStatus::Error);
    }
}
