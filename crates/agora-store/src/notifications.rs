use agora_types::*;

use crate::{Result, Store};

pub struct NewNotification {
    pub user_id: String,
    pub kind: NotificationKind,
    pub problem_id: String,
    pub message_id: Option<String>,
    pub thread_id: Option<String>,
    pub actor: Actor,
    /// Markdown: stored as plain text, 240 characters at most.
    pub preview: String,
}

impl Store {
    /// Does nothing when people would be notified of their own action.
    pub async fn notify(&self, _notification: NewNotification) -> Result<()> {
        todo!()
    }
    /// The latest hundred.
    pub async fn notifications(&self, _user_id: &str) -> Result<Vec<Notification>> {
        todo!()
    }
    /// All of them when `ids` is `None`.
    pub async fn mark_notifications(&self, _user_id: &str, _ids: Option<Vec<String>>) -> Result<()> {
        todo!()
    }
}
