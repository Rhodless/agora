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
    /// What went wrong inside. For the log: it never leaves the server.
    pub cause: Option<String>,
}

pub type Result<T, E = Error> = std::result::Result<T, E>;

impl Error {
    pub fn new(kind: ErrorKind, code: &str) -> Self {
        Self { kind, note: Note::new(code), cause: None }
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
    /// Something people can do nothing about.
    pub fn internal(cause: impl ToString) -> Self {
        Self { cause: Some(cause.to_string()), ..Self::new(ErrorKind::Internal, "internal") }
    }
    #[must_use]
    pub fn with(mut self, key: &str, value: impl ToString) -> Self {
        self.note = self.note.with(key, value);
        self
    }
}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Self::internal(e)
    }
}
