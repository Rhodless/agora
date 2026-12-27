use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use agora_types::{Event, Millis};
use rand::RngExt;
use rusqlite::functions::FunctionFlags;
use rusqlite::{Connection, Transaction, TransactionBehavior};
use tokio::sync::broadcast;

use crate::{Error, Result, text};

/// Changes to the schema, in order. `PRAGMA user_version` remembers how many ran: only ever append.
const MIGRATIONS: &[&str] =
    &[include_str!("schema.sql"), include_str!("avatars.sql"), include_str!("labels.sql"), include_str!("drafts.sql")];

/// Handle on the database. Cheap to clone.
#[derive(Clone)]
pub struct Store {
    pub(crate) inner: Arc<Inner>,
}

pub(crate) struct Inner {
    /// Every write, and the reads that take microseconds. Give those a pool when they stop doing so.
    db: Mutex<Connection>,
    /// A search reads everything: alone on its connection, it keeps nobody waiting. In memory there is only `db`.
    search: Option<Mutex<Connection>>,
    events: broadcast::Sender<Event>,
}

impl Store {
    /// Opens the database, creating and migrating it as needed. Answers cut by a restart are marked as failed.
    pub fn open(path: &Path) -> Result<Self> {
        let store = Self::attach(path)?;
        {
            let mut db = lock(&store.inner.db);
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            crate::messages::fail_interrupted(&tx)?;
            crate::drafts::fail_interrupted(&tx)?;
            tx.commit()?;
        }
        Ok(store)
    }

    /// Opens the database of a server that may be running: leaves the answers it is writing alone.
    pub fn attach(path: &Path) -> Result<Self> {
        Ok(Self::new(ready(Connection::open(path)?)?, Some(ready(Connection::open(path)?)?)))
    }

    /// A private in-memory database, for tests.
    pub fn memory() -> Result<Self> {
        Ok(Self::new(ready(Connection::open_in_memory()?)?, None))
    }

    /// Folder of the database, links resolved. `None` when it is in memory.
    pub fn folder(&self) -> Option<PathBuf> {
        let db = lock(&self.inner.db);
        Path::new(db.path()?).parent()?.canonicalize().ok()
    }

    fn new(db: Connection, search: Option<Connection>) -> Self {
        let events = broadcast::channel(4096).0;
        Self { inner: Arc::new(Inner { db: Mutex::new(db), search: search.map(Mutex::new), events }) }
    }

    /// Runs `f` on a blocking thread, on data that does not change meanwhile. Nothing it writes is kept.
    pub(crate) async fn read<T, F>(&self, f: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Transaction<'_>) -> Result<T> + Send + 'static,
    {
        let store = self.clone();
        blocking(move || f(&lock(&store.inner.db).transaction()?)).await
    }

    /// [`Store::read`] for a search: slow, so it waits for other searches only, and nobody else waits for it.
    pub(crate) async fn read_apart<T, F>(&self, f: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Transaction<'_>) -> Result<T> + Send + 'static,
    {
        let store = self.clone();
        blocking(move || f(&lock(store.inner.search.as_ref().unwrap_or(&store.inner.db)).transaction()?)).await
    }

    /// Runs `f` in a transaction on a blocking thread: all of it happens, or none. Then tells clients about the events
    /// it collected: never of a change that is rolled back, and even when the caller has stopped waiting.
    pub(crate) async fn write<T, F>(&self, f: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Transaction<'_>, &mut Vec<Event>) -> Result<T> + Send + 'static,
    {
        let store = self.clone();
        blocking(move || {
            let mut db = lock(&store.inner.db);
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let mut events = Vec::new();
            let out = f(&tx, &mut events)?;
            tx.commit()?;
            // The connection is still ours: clients hear of two changes in the order they were made.
            events.into_iter().for_each(|event| store.emit(event));
            Ok(out)
        })
        .await
    }

    pub fn events(&self) -> broadcast::Receiver<Event> {
        self.inner.events.subscribe()
    }

    /// For what is not stored: someone typing, a piece of an answer. A write collects its events instead.
    pub fn emit(&self, event: Event) {
        let _ = self.inner.events.send(event); // No client connected is not a failure.
    }
}

/// A panic in another query rolled its transaction back: the connection is still sound.
fn lock(db: &Mutex<Connection>) -> MutexGuard<'_, Connection> {
    db.lock().unwrap_or_else(PoisonError::into_inner)
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    match tokio::task::spawn_blocking(work).await {
        Ok(out) => out,
        Err(e) => match e.try_into_panic() {
            Ok(panic) => std::panic::resume_unwind(panic),
            // Only a runtime that is stopping cancels this work, and it drops whoever waits here.
            Err(_) => std::future::pending().await,
        },
    }
}

/// Sets a connection up, and the database too when it is new or older than this version.
fn ready(mut db: Connection) -> Result<Connection> {
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;")?;
    db.create_scalar_function("fold", 1, FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC, |ctx| {
        Ok(text::fold(ctx.get_raw(0).as_str()?))
    })?;
    migrate(&mut db, MIGRATIONS)?;
    Ok(db)
}

/// Foreign keys are off meanwhile, and checked at the end. SQLite changes most things about a table by replacing it:
/// with the keys on, dropping the old one would erase every row that refers to it.
fn migrate(db: &mut Connection, migrations: &[&str]) -> Result<()> {
    db.execute_batch("PRAGMA foreign_keys = OFF")?; // Ignored inside a transaction, so not in the migrations.
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let done = tx.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))? as usize;
    if done < migrations.len() {
        migrations[done..].iter().try_for_each(|sql| tx.execute_batch(sql))?;
        if tx.prepare("PRAGMA foreign_key_check")?.exists([])? {
            let cause = "a migration left rows that refer to nothing";
            return Err(Error::internal(cause));
        }
        tx.pragma_update(None, "user_version", migrations.len() as u32)?;
    }
    tx.commit()?;
    db.execute_batch("PRAGMA foreign_keys = ON")?;
    Ok(())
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
    use std::pin::pin;
    use std::task::{Context, Waker};

    use agora_types::{Actor, ActorKind, MessageKind, MessageStatus, ProblemPatch};

    use super::*;
    use crate::MessageDraft;

    #[tokio::test]
    async fn only_a_starting_server_gives_up_on_answers() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("agora.db");
        let running = Store::open(&path).unwrap();
        let insert = "INSERT INTO users (id, name, role, status, color, created_at) VALUES ('ana', 'Ana', 'member', 'active', 'blue', 0)";
        running.write(move |tx, _| Ok(tx.execute(insert, [])?)).await.unwrap();
        let input = ProblemPatch { title: Some("Pricing".into()), ..Default::default() };
        let problem = running.create_problem("ana", input).await.unwrap();
        let author = Actor { kind: ActorKind::Agent, id: "claude".into() };
        let draft = MessageDraft {
            text: "So far".into(),
            ..MessageDraft::new(&problem.summary.id, author, MessageKind::Text, MessageStatus::Streaming)
        };
        let id = running.insert_message(draft).await.unwrap().id;
        assert_eq!(running.folder(), dir.path().canonicalize().ok());
        assert_eq!(Store::memory().unwrap().folder(), None);
        let status = async |store: Store| store.message(&id).await.unwrap().unwrap().status;
        assert_eq!(status(Store::attach(&path).unwrap()).await, MessageStatus::Streaming);
        assert_eq!(status(Store::open(&path).unwrap()).await, MessageStatus::Error);
    }

    #[tokio::test]
    async fn a_refused_write_is_neither_kept_nor_announced() {
        let store = Store::memory().unwrap();
        let mut events = store.events();
        let write = |refused: bool| {
            store.write(move |tx, events| {
                tx.execute("INSERT INTO config (key, value) VALUES ('test', '1')", [])?;
                events.push(Event::Settings);
                if refused { Err(Error::invalid("refused")) } else { Ok(()) }
            })
        };
        write(true).await.unwrap_err();
        assert!(events.try_recv().is_err());
        write(false).await.expect("the first one left nothing behind");
        assert_eq!(events.try_recv().unwrap(), Event::Settings);
    }

    #[test]
    fn a_stopping_runtime_cancels_queries_quietly() {
        let store = Store::memory().unwrap();
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let handle = runtime.handle().clone();
        drop(runtime);
        let _inside = handle.enter();
        let mut query = pin!(store.owner());
        assert!(query.as_mut().poll(&mut Context::from_waker(Waker::noop())).is_pending());
    }

    #[test]
    fn a_migration_may_replace_a_table_others_refer_to() {
        let mut db = Connection::open_in_memory().unwrap();
        let first = "CREATE TABLE a (id INTEGER PRIMARY KEY);
                     CREATE TABLE b (a_id INTEGER REFERENCES a(id) ON DELETE CASCADE);
                     INSERT INTO a VALUES (1); INSERT INTO b VALUES (1);";
        let replace = "CREATE TABLE new_a (id INTEGER PRIMARY KEY, name TEXT);
                       INSERT INTO new_a (id) SELECT id FROM a; DROP TABLE a; ALTER TABLE new_a RENAME TO a;";
        let count = |db: &Connection| db.query_row("SELECT count(*) FROM b", [], |r| r.get::<_, u32>(0)).unwrap();
        migrate(&mut db, &[first]).unwrap();
        migrate(&mut db, &[first, replace]).unwrap();
        assert_eq!(count(&db), 1);
        let orphan = "INSERT INTO b VALUES (2)";
        assert!(migrate(&mut db, &[first, replace, orphan]).is_err());
        migrate(&mut db, &[first, replace]).unwrap();
        db.execute("DELETE FROM a", []).unwrap();
        assert_eq!(count(&db), 0, "the keys are on again");
    }

    /// Problems made before statuses and priorities belonged to the workspace keep theirs.
    #[tokio::test]
    async fn an_older_database_keeps_its_statuses_and_priorities() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("agora.db");
        let mut old = Connection::open(&path).unwrap();
        migrate(&mut old, &MIGRATIONS[..2]).unwrap();
        old.execute_batch(
            "INSERT INTO users (id, name, role, status, color, created_at) VALUES ('ana', 'Ana', 'member', 'active', 'blue', 0);
             INSERT INTO problems (id, number, title, icon, status, priority, tags, decided_at, created_by, created_at, updated_at) VALUES
               ('p', 1, 'Pricing', '', 'decided', 'urgent', '[]', 7, 'ana', 0, 0),
               ('q', 2, 'Hosting', '', 'to_decide', 'low', '[]', NULL, 'ana', 0, 0);",
        )
        .unwrap();
        drop(old);
        let store = Store::open(&path).unwrap();
        let labels = store.labels().await.unwrap();
        assert_eq!(labels.statuses.iter().map(|s| s.count).collect::<Vec<_>>(), [0, 0, 1, 1, 0]);
        assert_eq!(labels.priorities.iter().map(|p| p.count).collect::<Vec<_>>(), [1, 0, 0, 1]);
        let kept = store.patch_problem("p", "ana", ProblemPatch::default()).await.unwrap();
        assert_eq!((kept.summary.status.as_str(), kept.decided_at), ("decided", Some(7)));
    }
}
