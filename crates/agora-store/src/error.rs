use agora_types::Note;

/// How a failure maps to an HTTP status.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorKind {
    Invalid,
    Unauthorized,
    Forbidden,
    NotFound,
    Conflict,
    TooLarge,
    TooMany,
    Internal,
}

/// A failure someone can read: `note.code` is translated by the web app.
#[derive(Debug, Clone, thiserror::Error)]
#[error("{}", note.code)]
pub struct Error {
    pub kind: ErrorKind,
    pub note: Note,
}

pub type Result<T, E = Error> = std::result::Result<T, E>;

impl Error {
    pub fn new(kind: ErrorKind, code: &str) -> Self {
        Self { kind, note: Note::new(code) }
    }
    pub fn invalid(code: &str) -> Self {
        Self::new(ErrorKind::Invalid, code)
    }
    pub fn forbidden(code: &str) -> Self {
        Self::new(ErrorKind::Forbidden, code)
    }
    pub fn not_found(code: &str) -> Self {
        Self::new(ErrorKind::NotFound, code)
    }
    pub fn conflict(code: &str) -> Self {
        Self::new(ErrorKind::Conflict, code)
    }
    #[must_use]
    pub fn with(mut self, key: &str, value: impl ToString) -> Self {
        self.note = self.note.with(key, value);
        self
    }
}

impl From<rusqlite::Error> for Error {
    /// The cause goes to the caller's log through `Display` of the source, never to the client.
    fn from(e: rusqlite::Error) -> Self {
        Self::new(ErrorKind::Internal, "internal").with("cause", e)
    }
}
