use std::path::Path;
use std::sync::Arc;

use agora_types::{Event, Millis};
use tokio::sync::broadcast;

use crate::Result;

/// Handle on the database. Cheap to clone.
#[derive(Clone)]
pub struct Store {
    pub(crate) inner: Arc<Inner>,
}

pub(crate) struct Inner {
    pub(crate) events: broadcast::Sender<Event>,
}

impl Store {
    /// Opens the database, creating and migrating it as needed. Answers cut by a restart are marked as failed.
    pub fn open(_path: &Path) -> Result<Self> {
        todo!()
    }

    /// A private in-memory database, for tests.
    pub fn memory() -> Result<Self> {
        todo!()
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
    todo!()
}

pub fn now() -> Millis {
    todo!()
}
