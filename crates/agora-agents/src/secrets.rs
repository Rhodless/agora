use std::path::Path;

/// Seals API keys and the mail password, so that a copy of the database gives nothing away.
#[derive(Clone)]
pub struct Secrets {}

impl Secrets {
    /// Reads the key file, creating it (mode 0600) on first run.
    pub fn load_or_create(_path: &Path) -> std::io::Result<Self> {
        todo!()
    }
    /// A throwaway key, for tests.
    pub fn ephemeral() -> Self {
        todo!()
    }
    pub fn seal(&self, _clear: &str) -> String {
        todo!()
    }
    /// `None` when the value was sealed with another key.
    pub fn open(&self, _sealed: &str) -> Option<String> {
        todo!()
    }
}
