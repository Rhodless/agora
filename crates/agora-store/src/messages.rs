use agora_types::*;

use crate::{Result, Store};

/// A message about to be written.
pub struct MessageDraft {
    pub problem_id: String,
    pub thread_id: Option<String>,
    pub author: Actor,
    pub kind: MessageKind,
    pub status: MessageStatus,
    pub text: String,
    pub round: Option<u8>,
    pub debate_id: Option<String>,
    pub reply_to: Option<String>,
}

#[derive(Default)]
pub struct MessageChange {
    pub text: Option<String>,
    pub status: Option<MessageStatus>,
    pub error: Option<Option<Note>>,
}

impl Store {
    pub async fn message(&self, _id: &str) -> Result<Option<Message>> {
        todo!()
    }
    /// Main conversation, oldest first. A deleted message stays only while it carries a thread.
    pub async fn messages(&self, _problem_id: &str, _before: Option<Millis>, _limit: usize) -> Result<Vec<Message>> {
        todo!()
    }
    pub async fn thread(&self, _root_id: &str) -> Result<Thread> {
        todo!()
    }
    /// Checked entry point for people: length, thread, archived problem. Notifies mentions and followers, marks as read.
    pub async fn post_message(&self, _problem_id: &str, _user_id: &str, _input: NewMessage) -> Result<Message> {
        todo!()
    }
    /// Unchecked entry point for the engine.
    pub async fn insert_message(&self, _draft: MessageDraft) -> Result<Message> {
        todo!()
    }
    /// Broadcasts the whole message, and the root of its thread.
    pub async fn change_message(&self, _id: &str, _change: MessageChange) -> Result<()> {
        todo!()
    }
    /// Stores the text written so far without broadcasting it: clients already got the deltas.
    pub async fn store_text(&self, _id: &str, _text: &str) -> Result<()> {
        todo!()
    }
    pub async fn edit_message(&self, _id: &str, _user_id: &str, _text: &str) -> Result<Message> {
        todo!()
    }
    pub async fn delete_message(&self, _id: &str, _user: &User) -> Result<()> {
        todo!()
    }
    /// Toggles one emoji.
    pub async fn react(&self, _id: &str, _user_id: &str, _emoji: &str) -> Result<Message> {
        todo!()
    }
    /// Ids of the messages agents are still writing, debate cards first.
    pub async fn running_messages(&self, _problem_id: &str) -> Result<Vec<String>> {
        todo!()
    }
}

/// Answers and debates that were running when the server stopped. A debated problem goes back to `open`, or to
/// `to_decide` when a debate that overlapped the lost one had reached a consensus.
pub(crate) fn fail_interrupted(_tx: &rusqlite::Transaction<'_>) -> Result<()> {
    Ok(())
}
