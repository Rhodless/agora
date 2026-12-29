use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use agora_types::{Event, Millis, Turn};
use rand::RngExt;
use rusqlite::{Connection, Transaction, TransactionBehavior};
use tokio::sync::broadcast;

use crate::people::check_writer;
use crate::{Error, Pass, Result};

/// Changes to the schema, in order. `PRAGMA user_version` remembers how many ran: only ever append.
const MIGRATIONS: &[&str] = &[include_str!("schema.sql"), include_str!("accounts.sql")];

/// Handle on the database. Cheap to clone.
#[derive(Clone)]
pub struct Store {
    inner: Arc<Inner>,
    /// Who writes, and whether as an admin. `None`: Agora itself, or whoever is at this machine.
    writer: Option<(Pass, bool)>,
}

struct Inner {
    db: Mutex<Connection>,
    events: broadcast::Sender<Event>,
}

impl Store {
    /// Opens the database, creating and migrating it as needed.
    pub fn open(path: &Path) -> Result<Self> {
        Self::new(Connection::open(path)?)
    }

    /// A private in-memory database, for tests.
    pub fn memory() -> Result<Self> {
        Self::new(Connection::open_in_memory()?)
    }

    fn new(mut db: Connection) -> Result<Self> {
        db.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON")?;
        migrate(&mut db)?;
        // Written in the file, so only once it is known to be ours.
        db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL")?;
        Ok(Self { inner: Arc::new(Inner { db: Mutex::new(db), events: broadcast::channel(4096).0 }), writer: None })
    }

    /// The same, for what this person does. Each of its writes is refused once they may no longer do it: the check is in the
    /// transaction, so that nothing can happen in between.
    pub fn written_by(&self, pass: Pass, as_admin: bool) -> Self {
        Self { writer: Some((pass, as_admin)), ..self.clone() }
    }

    /// Folder of the database, links resolved. `None` when it is in memory.
    pub fn folder(&self) -> Option<PathBuf> {
        let db = lock(&self.inner.db);
        Path::new(db.path()?).parent()?.canonicalize().ok()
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
            if let Some((pass, as_admin)) = &store.writer {
                check_writer(&tx, pass, *as_admin)?;
            }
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

    /// The next words of a turn being written. They are not stored: [`Store::change_turn`] keeps the text once it is whole.
    /// `at` is the length of what came before, in UTF-16 units, as a browser counts.
    pub fn delta(&self, turn: &Turn, at: usize, text: &str) {
        self.emit(Event::Delta {
            turn_id: turn.id.clone(),
            debate_id: turn.debate_id.clone(),
            question_id: turn.question_id.clone(),
            at,
            text: text.to_owned(),
        });
    }

    /// A sign-in moved on. It is not stored: it dies with the server.
    pub fn sign_in(&self, provider_id: &str) {
        self.emit(Event::SignIn { provider_id: provider_id.to_owned() });
    }

    fn emit(&self, event: Event) {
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

/// Runs the migrations this database has not seen yet.
fn migrate(db: &mut Connection) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let done = tx.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))? as usize;
    if done > MIGRATIONS.len() {
        return Err(Error::internal("this database was made by another version of Agora"));
    }
    MIGRATIONS[done..].iter().try_for_each(|sql| tx.execute_batch(sql))?;
    tx.pragma_update(None, "user_version", MIGRATIONS.len() as u32)?;
    Ok(tx.commit()?)
}

/// Short random id, safe in URLs.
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
    use std::fs;
    use std::pin::pin;
    use std::task::{Context, Waker};

    use agora_types::{DebateStatus, SettingsPatch};

    use super::*;
    use crate::LinkTo;
    use crate::people::tests::person;

    #[tokio::test]
    async fn an_older_database_in_the_folder_is_left_as_it_was() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("agora.db");
        let before = Connection::open(&old).unwrap();
        before
            .execute_batch(
                "PRAGMA user_version = 4; CREATE TABLE problems (title); INSERT INTO problems VALUES ('Pricing')",
            )
            .unwrap();
        drop(before);
        let bytes = fs::read(&old).unwrap();

        let path = dir.path().join("questions.db");
        let store = Store::open(&path).unwrap();
        store.create_question("Which price?", "", None).await.unwrap();
        assert_eq!(store.folder(), dir.path().canonicalize().ok());
        drop(store);
        assert_eq!(Store::open(&path).unwrap().questions("", false).await.unwrap().len(), 1, "it is all kept");

        assert!(Store::open(&old).is_err(), "it would not even open");
        assert!(fs::read(&old).unwrap() == bytes);
        let mut files: Vec<_> = fs::read_dir(dir.path()).unwrap().map(|f| f.unwrap().file_name()).collect();
        files.sort();
        assert_eq!(files, ["agora.db", "questions.db"]);
    }

    #[tokio::test]
    async fn a_database_of_the_first_version_keeps_everything_and_names_nobody() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("questions.db");
        let first = Connection::open(&path).unwrap();
        first.execute_batch(MIGRATIONS[0]).unwrap();
        first
            .execute_batch(
                "PRAGMA user_version = 1;
                 UPDATE settings SET locale = 'fr', rounds = 4, about = 'I ship alone.';
                 INSERT INTO questions (id, title, context, decision, decided_at, created_at, updated_at, deleted_at)
                   VALUES ('q', 'Which price?', 'We sell to schools', 'Ten', 3, 1, 2, NULL), ('d', 'Old one', '', NULL, NULL, 1, 2, 5);
                 INSERT INTO debates (id, question_id, text, agent_ids, skipped, rounds, status, created_at, ended_at)
                   VALUES ('x', 'q', '', '[\"a\"]', '[]', 3, 'stopped', 1, 2);",
            )
            .unwrap();
        drop(first);

        let store = Store::open(&path).unwrap();
        let question = store.question("1").await.unwrap();
        assert_eq!(
            (question.summary.title.as_str(), question.context.as_str()),
            ("Which price?", "We sell to schools")
        );
        assert_eq!((question.summary.decision.as_deref(), question.decided_at), (Some("Ten"), Some(3)));
        assert_eq!((question.summary.asked_by, question.decided_by), (None, None));
        let debate = &question.debates[0];
        assert_eq!((debate.status, &debate.asked_by, &debate.stopped_by), (DebateStatus::Stopped, &None, &None));
        let deleted = store.questions("", true).await.unwrap().remove(0);
        assert_eq!((deleted.id.as_str(), deleted.deleted_by), ("d", None));
        let settings = store.settings(None).await.unwrap();
        assert_eq!((settings.rounds, settings.about.as_str()), (4, "I ship alone."));
        assert!(store.is_empty().await.unwrap());
        // What comes next has a name, on what was there before too.
        let ada = person(&store, "ada", LinkTo::Admin).await.id;
        store.delete_question("1", Some(&ada)).await.unwrap();
        drop(store);
        let store = Store::open(&path).unwrap();
        assert_eq!(store.question("1").await.unwrap().summary.deleted_by, Some(ada));
    }

    #[tokio::test]
    async fn a_refused_write_is_neither_kept_nor_announced() {
        let store = Store::memory().unwrap();
        let mut events = store.events();
        let write = |refused: bool| {
            store.write(move |tx, events| {
                tx.execute(
                    "INSERT INTO questions (id, title, context, created_at, updated_at) VALUES ('q', '', '', 0, 0)",
                    [],
                )?;
                events.push(Event::Settings);
                if refused { Err(Error::invalid("refused")) } else { Ok(()) }
            })
        };
        write(true).await.unwrap_err();
        assert!(events.try_recv().is_err());
        write(false).await.expect("the first one left nothing behind");
        assert_eq!(events.try_recv().unwrap(), Event::Settings);
    }

    #[tokio::test]
    async fn a_change_is_announced_even_when_nobody_waits_for_it() {
        let store = Store::memory().unwrap();
        let mut events = store.events();
        {
            let patch = SettingsPatch { rounds: Some(5), ..Default::default() };
            let mut gone = pin!(store.change_settings(None, patch));
            let _ = gone.as_mut().poll(&mut Context::from_waker(Waker::noop()));
        }
        while store.settings(None).await.unwrap().rounds != 5 {}
        assert_eq!(events.try_recv().unwrap(), Event::Settings);
    }

    #[test]
    fn a_stopping_runtime_cancels_queries_quietly() {
        let store = Store::memory().unwrap();
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let handle = runtime.handle().clone();
        drop(runtime);
        let _inside = handle.enter();
        let mut query = pin!(store.settings(None));
        assert!(query.as_mut().poll(&mut Context::from_waker(Waker::noop())).is_pending());
    }
}
