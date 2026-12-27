use std::sync::LazyLock;

use agora_types::*;
use regex::Regex;
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::text::limited;
use crate::{Error, Result, Store, debates, new_id, notifications, now, problems, row};

/// Longest message a person can send, in characters.
const MAX_TEXT: usize = 20_000;
/// Longest emoji, in bytes: a family of four with skin tones takes 41.
const MAX_EMOJI: usize = 64;

/// A message about to be written.
pub struct MessageDraft {
    pub problem_id: String,
    pub thread_id: Option<String>,
    pub author: Actor,
    pub kind: MessageKind,
    pub status: MessageStatus,
    pub text: String,
    pub error: Option<Note>,
    pub round: Option<u8>,
    pub debate_id: Option<String>,
    pub reply_to: Option<String>,
}

impl MessageDraft {
    /// An empty message of the main conversation.
    pub fn new(problem_id: &str, author: Actor, kind: MessageKind, status: MessageStatus) -> Self {
        Self {
            problem_id: problem_id.to_owned(),
            thread_id: None,
            author,
            kind,
            status,
            text: String::new(),
            error: None,
            round: None,
            debate_id: None,
            reply_to: None,
        }
    }
}

#[derive(Default)]
pub struct MessageChange {
    pub text: Option<String>,
    pub status: Option<MessageStatus>,
    pub error: Option<Option<Note>>,
}

impl Store {
    pub async fn message(&self, id: &str) -> Result<Option<Message>> {
        let id = id.to_owned();
        self.read(move |tx| Ok(find(tx, &id)?)).await
    }

    /// Main conversation, oldest first. That of an archived problem can still be read. A deleted message stays only
    /// while it carries a thread.
    pub async fn messages(&self, problem_id: &str, before: Option<Millis>, limit: usize) -> Result<Vec<Message>> {
        let problem_id = problem_id.to_owned();
        let limit = i64::try_from(limit).unwrap_or(i64::MAX);
        self.read(move |tx| {
            problems::exists(tx, &problem_id)?;
            let mut query = tx.prepare_cached(
                "SELECT * FROM messages m WHERE problem_id = ? AND thread_id IS NULL AND created_at < ?
                   AND (deleted_at IS NULL OR EXISTS (SELECT 1 FROM messages r WHERE r.thread_id = m.id AND r.deleted_at IS NULL))
                 ORDER BY created_at DESC, rowid DESC LIMIT ?",
            )?;
            let mut page = query
                .query_map(params![problem_id, before.unwrap_or(Millis::MAX), limit], |r| read(tx, r))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            page.reverse();
            Ok(page)
        })
        .await
    }

    pub async fn thread(&self, root_id: &str) -> Result<Thread> {
        let root_id = root_id.to_owned();
        self.read(move |tx| {
            let missing = || Error::not_found("thread_not_found");
            let root = find(tx, &root_id)?.filter(|m| m.thread_id.is_none()).ok_or_else(missing)?;
            let mut query = tx.prepare_cached(
                "SELECT * FROM messages WHERE thread_id = ? AND deleted_at IS NULL ORDER BY created_at, rowid",
            )?;
            let replies = query.query_map([&root_id], |r| read(tx, r))?.collect::<rusqlite::Result<Vec<_>>>()?;
            if root.deleted && replies.is_empty() {
                return Err(missing());
            }
            Ok(Thread { root, replies })
        })
        .await
    }

    /// Checked entry point for people: length, thread, archived problem. Notifies mentions and followers, marks as read.
    pub async fn post_message(&self, problem_id: &str, user_id: &str, input: NewMessage) -> Result<Message> {
        let text = checked_text(&input.text)?;
        let names = self.names().await?;
        let author = Actor { kind: ActorKind::User, id: user_id.to_owned() };
        let draft = MessageDraft {
            thread_id: input.thread_id,
            text,
            ..MessageDraft::new(problem_id, author, MessageKind::Text, MessageStatus::Done)
        };
        self.write(move |tx, events| {
            problems::require(tx, &draft.problem_id)?;
            if let Some(root_id) = &draft.thread_id {
                find(tx, root_id)?
                    .filter(|root| root.thread_id.is_none() && !root.deleted && root.problem_id == draft.problem_id)
                    .ok_or_else(|| Error::not_found("thread_not_found"))?;
            }
            let message = insert(tx, &draft, events)?;
            let mut inboxes = notifications::notify_readers(tx, &message, &names)?;
            let author = &draft.author.id;
            let thread_id = draft.thread_id.as_deref();
            if notifications::mark_read(tx, author, &draft.problem_id, thread_id, message.created_at)? {
                inboxes.push(author.clone());
            }
            events.extend(inboxes.into_iter().map(|user_id| Event::Notification { user_id }));
            Ok(message)
        })
        .await
    }

    /// Unchecked entry point for the engine.
    pub async fn insert_message(&self, draft: MessageDraft) -> Result<Message> {
        self.write(move |tx, events| insert(tx, &draft, events)).await
    }

    /// Broadcasts the whole message, and the root of its thread. Returns `false`, and changes nothing, when the message
    /// was deleted.
    pub async fn change_message(&self, id: &str, change: MessageChange) -> Result<bool> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let Some(before) = find(tx, &id)?.filter(|m| !m.deleted) else { return Ok(false) };
            tx.execute(
                "UPDATE messages SET text = coalesce(?2, text), status = coalesce(?3, status),
                   error = iif(?4, ?5, error),
                   done_at = CASE WHEN ?3 IS NULL THEN done_at WHEN ?3 IN ('done', 'error') THEN ?6 END
                 WHERE id = ?1",
                params![
                    id,
                    change.text,
                    change.status.map(MessageStatus::as_str),
                    change.error.is_some(),
                    change.error.flatten().map(|note| row::to_json(&note)),
                    now()
                ],
            )?;
            announce(tx, &id, events)?;
            if change.status.is_some_and(|status| status != before.status) {
                events.push(Event::Problems); // The list shows which problems are busy.
            }
            Ok(true)
        })
        .await
    }

    pub async fn edit_message(&self, id: &str, user_id: &str, text: &str) -> Result<Message> {
        let text = checked_text(text)?;
        let names = self.names().await?;
        let (id, user_id) = (id.to_owned(), user_id.to_owned());
        self.write(move |tx, events| {
            let message = require_message(tx, &id)?;
            let own = message.author_kind == ActorKind::User && message.author_id == user_id;
            if !own || message.kind != MessageKind::Text {
                return Err(Error::forbidden("message_edit_forbidden"));
            }
            if message.text == text {
                return Ok(message);
            }
            tx.execute("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?", params![text, now(), id])?;
            announce(tx, &id, events)?;
            // The inbox would still show what was removed.
            let mut query =
                tx.prepare_cached("UPDATE notifications SET preview = ? WHERE message_id = ? RETURNING user_id")?;
            for user_id in query.query_map([&notifications::preview(&text, &names), &id], |r| r.get(0))? {
                events.push(Event::Notification { user_id: user_id? });
            }
            require_message(tx, &id)
        })
        .await
    }

    /// Anyone can delete what an agent wrote; only its author or an admin what a person wrote. Stop the engine first
    /// when the message is still being written.
    pub async fn delete_message(&self, id: &str, user: &User) -> Result<()> {
        let (id, user_id, admin) = (id.to_owned(), user.id.clone(), user.role == Role::Admin);
        self.write(move |tx, events| {
            let message = require_message(tx, &id)?;
            if message.author_kind == ActorKind::User && message.author_id != user_id && !admin {
                return Err(Error::forbidden("message_delete_forbidden"));
            }
            tx.execute("UPDATE messages SET deleted_at = ? WHERE id = ?", params![now(), id])?;
            announce(tx, &id, events)?;
            events.push(Event::Problems);
            // Their preview would still show the deleted text.
            let mut query = tx.prepare_cached("DELETE FROM notifications WHERE message_id = ? RETURNING user_id")?;
            for user_id in query.query_map([&id], |r| r.get(0))? {
                events.push(Event::Notification { user_id: user_id? });
            }
            Ok(())
        })
        .await
    }

    /// Adds one emoji, or takes it back.
    pub async fn react(&self, id: &str, user_id: &str, emoji: &str, on: bool) -> Result<Message> {
        if !is_emoji(emoji) {
            return Err(Error::invalid("emoji_invalid"));
        }
        let (id, user_id, emoji) = (id.to_owned(), user_id.to_owned(), emoji.to_owned());
        self.write(move |tx, events| {
            require_message(tx, &id)?;
            if on {
                tx.execute(
                    "INSERT OR IGNORE INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)",
                    params![id, user_id, emoji, now()],
                )?;
            } else {
                tx.execute(
                    "DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?",
                    [&id, &user_id, &emoji],
                )?;
            }
            announce(tx, &id, events)?;
            require_message(tx, &id)
        })
        .await
    }

    /// Ids of the messages agents are still writing, debate cards first.
    pub async fn running_messages(&self, problem_id: &str) -> Result<Vec<String>> {
        let problem_id = problem_id.to_owned();
        self.read(move |tx| {
            let mut query = tx.prepare_cached(
                "SELECT id FROM messages WHERE problem_id = ? AND status IN ('pending', 'streaming') AND deleted_at IS NULL
                 ORDER BY kind = 'debate' DESC, rowid",
            )?;
            Ok(query.query_map([problem_id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
        })
        .await
    }
}

/// Answers and debates that were running when the server stopped. A debated problem goes back to `open`, or to
/// `to_decide` when a debate that overlapped the lost one had reached a consensus.
pub(crate) fn fail_interrupted(tx: &rusqlite::Transaction<'_>) -> Result<()> {
    let error = row::to_json(&Note::new("server_restarted"));
    let now = now();
    tx.execute(
        "UPDATE messages SET status = 'error', error = ?, done_at = ? WHERE status IN ('pending', 'streaming')",
        params![error, now],
    )?;
    // Before the debates are closed: they tell which problems only the restart left in debate.
    let mut cut = tx.prepare(
        "SELECT cut.problem_id, max(EXISTS (
           SELECT 1 FROM debates ok WHERE ok.problem_id = cut.problem_id AND ok.status = 'done' AND ok.ended_at >= cut.created_at))
         FROM debates cut WHERE cut.status IN ('running', 'synthesizing') GROUP BY cut.problem_id",
    )?;
    for problem in cut.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?)))? {
        let (id, reached) = problem?;
        let to = if reached { StatusKind::ToDecide } else { StatusKind::Open };
        problems::shift_status(tx, &id, &[StatusKind::Debating], to)?;
    }
    tx.execute(
        "UPDATE debates SET status = 'error', error = ?, ended_at = ? WHERE status IN ('running', 'synthesizing')",
        params![error, now],
    )?;
    Ok(())
}

/// Reads a message, deleted or not.
fn find(db: &Connection, id: &str) -> rusqlite::Result<Option<Message>> {
    db.prepare_cached("SELECT * FROM messages WHERE id = ?")?.query_row([id], |r| read(db, r)).optional()
}

/// A message people can still act on: those of an archived problem are read-only.
pub(crate) fn require_message(db: &Connection, id: &str) -> Result<Message> {
    let message = find(db, id)?.filter(|m| !m.deleted).ok_or_else(|| Error::not_found("message_not_found"))?;
    problems::require(db, &message.problem_id)?;
    Ok(message)
}

fn insert(db: &Connection, draft: &MessageDraft, events: &mut Vec<Event>) -> Result<Message> {
    let id = new_id();
    // Pages are cut by date, so two messages of a problem never share one.
    let last: Millis = db.query_row(
        "SELECT coalesce(max(created_at), 0) FROM messages WHERE problem_id = ?",
        [&draft.problem_id],
        |r| r.get(0),
    )?;
    let created_at = now().max(last + 1);
    db.execute(
        "INSERT INTO messages (id, problem_id, thread_id, author_kind, author_id, kind, status, text, error, round, debate_id, reply_to, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            id,
            draft.problem_id,
            draft.thread_id,
            draft.author.kind.as_str(),
            draft.author.id,
            draft.kind.as_str(),
            draft.status.as_str(),
            draft.text,
            draft.error.as_ref().map(row::to_json),
            draft.round,
            draft.debate_id,
            draft.reply_to,
            created_at
        ],
    )?;
    db.execute("UPDATE problems SET updated_at = ? WHERE id = ?", params![created_at, draft.problem_id])?;
    announce(db, &id, events)?;
    events.push(Event::Problems);
    find(db, &id)?.ok_or_else(|| Error::not_found("message_not_found"))
}

/// Tells clients the current state of a message, and of the root of its thread: its counter and participants.
pub(crate) fn announce(db: &Connection, id: &str, events: &mut Vec<Event>) -> Result<()> {
    let Some(message) = find(db, id)? else { return Ok(()) };
    let root = message.thread_id.as_deref().map(|root_id| find(db, root_id)).transpose()?.flatten();
    events.extend([Some(message), root].into_iter().flatten().map(|message| {
        if message.deleted && message.thread.is_none() {
            Event::MessageRemoved { id: message.id, problem_id: message.problem_id, thread_id: message.thread_id }
        } else {
            Event::Message { message: Box::new(message) }
        }
    }));
    Ok(())
}

fn read(db: &Connection, row: &Row<'_>) -> rusqlite::Result<Message> {
    let id: String = row.get("id")?;
    let thread_id: Option<String> = row.get("thread_id")?;
    let kind = row::text(row, "kind")?;
    let deleted = row.get::<_, Option<Millis>>("deleted_at")?.is_some();
    let debate = match row.get::<_, Option<String>>("debate_id")? {
        Some(debate_id) if kind == MessageKind::Debate && !deleted => debates::find(db, &debate_id)?,
        _ => None,
    };
    Ok(Message {
        problem_id: row.get("problem_id")?,
        author_kind: row::text(row, "author_kind")?,
        author_id: row.get("author_id")?,
        kind,
        status: row::text(row, "status")?,
        text: if deleted { String::new() } else { row.get("text")? },
        error: row::json(row, "error")?,
        round: row.get("round")?,
        debate,
        reply_to: row.get("reply_to")?,
        reactions: reactions(db, &id)?,
        thread: if thread_id.is_none() { thread_summary(db, &id)? } else { None },
        created_at: row.get("created_at")?,
        edited_at: row.get("edited_at")?,
        deleted,
        id,
        thread_id,
    })
}

/// Oldest first, like the people behind each of them.
fn reactions(db: &Connection, message_id: &str) -> rusqlite::Result<Vec<Reaction>> {
    db.prepare_cached(
        "SELECT emoji, json_group_array(user_id ORDER BY created_at) AS user_ids FROM reactions WHERE message_id = ?
         GROUP BY emoji ORDER BY min(created_at), emoji",
    )?
    .query_map([message_id], |r| Ok(Reaction { emoji: r.get("emoji")?, user_ids: row::json(r, "user_ids")? }))?
    .collect()
}

fn thread_summary(db: &Connection, root_id: &str) -> rusqlite::Result<Option<ThreadSummary>> {
    let (count, last_at) = db
        .prepare_cached("SELECT count(*), max(created_at) FROM messages WHERE thread_id = ? AND deleted_at IS NULL")?
        .query_row([root_id], |r| Ok((r.get(0)?, r.get::<_, Option<Millis>>(1)?)))?;
    let Some(last_at) = last_at else { return Ok(None) };
    let participants = db
        .prepare_cached(
            "SELECT author_kind, author_id FROM messages WHERE thread_id = ? AND deleted_at IS NULL
             GROUP BY author_kind, author_id ORDER BY min(created_at) LIMIT 6",
        )?
        .query_map([root_id], |r| Ok(Actor { kind: row::text(r, "author_kind")?, id: r.get("author_id")? }))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Some(ThreadSummary { count, last_at, participants }))
}

fn checked_text(text: &str) -> Result<String> {
    let text = text.trim();
    if text.is_empty() {
        return Err(Error::invalid("message_empty"));
    }
    limited(text, MAX_TEXT, "message_too_long")
}

/// Exactly one emoji: a pictograph with its variant or skin tone, several joined into one, a keycap, or a flag.
fn is_emoji(text: &str) -> bool {
    static EMOJI: LazyLock<Regex> = LazyLock::new(|| {
        const ONE: &str = r"\p{Extended_Pictographic}(?:\x{FE0F}|\p{Emoji_Modifier})?";
        Regex::new(&format!(
            r"^(?:{ONE}(?:\x{{200D}}{ONE})*[\x{{E0020}}-\x{{E007F}}]*|[0-9#*]\x{{FE0F}}?\x{{20E3}}|\p{{Regional_Indicator}}{{2}})$"
        ))
        .expect("a constant pattern, covered by a test")
    });
    text.len() <= MAX_EMOJI && EMOJI.is_match(text)
}

#[cfg(test)]
pub(crate) mod tests {
    use tokio::sync::broadcast::Receiver;

    use super::*;

    /// `ana` and `bob` are members, `gone` is disabled. Problems `p` and `other` are open.
    pub(crate) async fn store() -> Store {
        let store = Store::memory().unwrap();
        fill(&store).await;
        store
    }

    async fn fill(store: &Store) {
        store
            .write(|tx, _| {
                Ok(tx.execute_batch(
                    "INSERT INTO users (id, name, role, status, color, created_at) VALUES
                       ('ana', 'Ana', 'member', 'active', 'blue', 0), ('bob', 'Bob', 'member', 'active', 'red', 0),
                       ('gone', 'Gone', 'member', 'disabled', 'gray', 0);
                     INSERT INTO problems (id, number, title, icon, status, priority, tags, created_by, created_at, updated_at) VALUES
                       ('p', 1, 'Pricing', '', 'open', 'medium', '[]', 'ana', 0, 0),
                       ('other', 2, 'Other', '', 'open', 'medium', '[]', 'ana', 0, 0);",
                )?)
            })
            .await
            .unwrap();
    }

    pub(crate) async fn sql(store: &Store, statement: &'static str) {
        store.write(move |tx, _| Ok(tx.execute_batch(statement)?)).await.unwrap();
    }

    pub(crate) async fn say(store: &Store, user_id: &str, text: &str, thread_id: Option<&str>) -> Message {
        let input = NewMessage { text: text.to_owned(), thread_id: thread_id.map(str::to_owned) };
        store.post_message("p", user_id, input).await.unwrap()
    }

    pub(crate) fn by_agent(kind: MessageKind, status: MessageStatus) -> MessageDraft {
        MessageDraft::new("p", Actor { kind: ActorKind::Agent, id: "claude".into() }, kind, status)
    }

    pub(crate) fn drain(events: &mut Receiver<Event>) -> Vec<Event> {
        std::iter::from_fn(|| events.try_recv().ok()).collect()
    }

    fn user(id: &str, role: Role) -> User {
        User {
            id: id.into(),
            email: None,
            name: id.into(),
            role,
            status: UserStatus::Active,
            color: "blue".into(),
            avatar: None,
            locale: None,
            owner: false,
            has_password: false,
            created_at: 0,
            last_seen_at: None,
        }
    }

    fn code<T: std::fmt::Debug>(result: Result<T>) -> String {
        result.unwrap_err().note.code
    }

    #[tokio::test]
    async fn pages_neither_skip_nor_repeat_messages_written_at_once() {
        let store = store().await;
        for i in 0..9 {
            let draft = MessageDraft { text: i.to_string(), ..by_agent(MessageKind::Text, MessageStatus::Done) };
            store.insert_message(draft).await.unwrap();
        }
        let (mut texts, mut before) = (Vec::new(), None);
        loop {
            let page = store.messages("p", before, 4).await.unwrap();
            let Some(first) = page.first() else { break };
            before = Some(first.created_at);
            texts.splice(0..0, page.into_iter().map(|m| m.text));
        }
        assert_eq!(texts.concat(), "012345678");
    }

    #[tokio::test]
    async fn a_thread_is_counted_on_its_root() {
        let store = store().await;
        let root = say(&store, "ana", "  Root ", None).await;
        assert_eq!((root.text.as_str(), root.thread), ("Root", None));

        let mut events = store.events();
        let reply = say(&store, "bob", "One", Some(&root.id)).await;
        let sent = drain(&mut events);
        assert!(matches!(&sent[0], Event::Message { message } if message.id == reply.id));
        assert!(matches!(&sent[1], Event::Message { message } if message.thread.as_ref().unwrap().count == 1));
        let last = say(&store, "ana", "Two", Some(&root.id)).await;

        let thread = store.thread(&root.id).await.unwrap();
        let summary = thread.root.thread.unwrap();
        assert_eq!((summary.count, summary.last_at), (2, last.created_at));
        assert_eq!(summary.participants.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), ["bob", "ana"]);
        assert_eq!(thread.replies.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(), ["One", "Two"]);
        assert_eq!(store.messages("p", None, 60).await.unwrap().len(), 1);
        assert_eq!(code(store.thread(&reply.id).await), "thread_not_found");
    }

    #[tokio::test]
    async fn people_cannot_post_anything_anywhere() {
        let store = store().await;
        let root = say(&store, "ana", "Root", None).await;
        let reply = say(&store, "bob", "Reply", Some(&root.id)).await;
        let post = async |problem_id: &str, text: &str, thread_id: Option<&String>| {
            code(
                store
                    .post_message(problem_id, "bob", NewMessage { text: text.into(), thread_id: thread_id.cloned() })
                    .await,
            )
        };
        assert_eq!(post("p", " \n ", None).await, "message_empty");
        assert_eq!(post("p", &"é".repeat(MAX_TEXT + 1), None).await, "message_too_long");
        assert_eq!(post("p", "In a reply", Some(&reply.id)).await, "thread_not_found");
        assert_eq!(post("other", "Elsewhere", Some(&root.id)).await, "thread_not_found");
        sql(&store, "UPDATE problems SET archived_at = 1 WHERE id = 'p'").await;
        assert_eq!(post("p", "Too late", None).await, "problem_archived");
        assert_eq!(code(store.react(&root.id, "bob", "👍", true).await), "problem_archived");
        assert_eq!(store.messages("p", None, 60).await.unwrap().len(), 1, "it can still be read");
        assert_eq!(store.thread(&root.id).await.unwrap().replies.len(), 1);
        assert_eq!(code(store.messages("nowhere", None, 60).await), "problem_not_found");
    }

    #[tokio::test]
    async fn a_deleted_root_stays_until_its_last_reply_goes() {
        let store = store().await;
        let root = say(&store, "ana", "Root", None).await;
        let reply = say(&store, "bob", "Reply", Some(&root.id)).await;
        let (ana, bob) = (user("ana", Role::Member), user("bob", Role::Member));
        assert_eq!(code(store.delete_message(&root.id, &bob).await), "message_delete_forbidden");

        store.delete_message(&root.id, &ana).await.unwrap();
        let kept = store.messages("p", None, 60).await.unwrap();
        assert_eq!((kept.len(), kept[0].deleted, kept[0].text.as_str()), (1, true, ""));
        assert_eq!(code(store.delete_message(&root.id, &ana).await), "message_not_found");

        let mut events = store.events();
        store.delete_message(&reply.id, &user("chief", Role::Admin)).await.unwrap();
        let removed: Vec<_> = drain(&mut events)
            .into_iter()
            .filter_map(|e| if let Event::MessageRemoved { id, .. } = e { Some(id) } else { None })
            .collect();
        assert_eq!(removed, [reply.id, root.id.clone()]);
        assert_eq!(store.messages("p", None, 60).await.unwrap(), []);
        assert_eq!(code(store.thread(&root.id).await), "thread_not_found");
    }

    #[tokio::test]
    async fn a_deleted_message_leaves_the_inbox() {
        let store = store().await;
        let message = say(&store, "ana", "Hello <@bob>", None).await;
        let mut events = store.events();
        store.delete_message(&message.id, &user("ana", Role::Member)).await.unwrap();
        assert_eq!(store.notifications("bob").await.unwrap(), []);
        assert!(drain(&mut events).contains(&Event::Notification { user_id: "bob".into() }));
    }

    #[tokio::test]
    async fn an_edit_reaches_the_inbox() {
        let store = store().await;
        let message = say(&store, "ana", "<@bob> password is hunter2", None).await;
        let mut events = store.events();
        store.edit_message(&message.id, "ana", "<@bob> **removed**").await.unwrap();
        assert_eq!(store.notifications("bob").await.unwrap()[0].preview, "@Bob removed");
        assert!(drain(&mut events).contains(&Event::Notification { user_id: "bob".into() }));
    }

    #[tokio::test]
    async fn only_the_author_edits_a_message() {
        let store = store().await;
        let message = say(&store, "ana", "Draft", None).await;
        assert_eq!(code(store.edit_message(&message.id, "bob", "Mine").await), "message_edit_forbidden");
        let mut events = store.events();
        assert_eq!(store.edit_message(&message.id, "ana", " Draft ").await.unwrap().edited_at, None);
        assert_eq!(drain(&mut events), []);
        let edited = store.edit_message(&message.id, "ana", "Final").await.unwrap();
        assert_eq!(edited.text, "Final");
        assert!(edited.edited_at.is_some());
        assert_eq!(drain(&mut events), [Event::Message { message: edited.into() }]);
    }

    #[tokio::test]
    async fn an_answer_is_written_then_done() {
        let store = store().await;
        let id = store.insert_message(by_agent(MessageKind::Text, MessageStatus::Pending)).await.unwrap().id;
        let done_at = async || {
            let id = id.clone();
            let read = move |tx: &rusqlite::Transaction<'_>| {
                Ok(tx.query_row("SELECT done_at FROM messages WHERE id = ?", [id], |r| r.get::<_, Option<Millis>>(0))?)
            };
            store.read(read).await.unwrap()
        };
        let mut events = store.events();
        let half = MessageChange { text: Some("Half".into()), ..Default::default() };
        store.change_message(&id, half).await.unwrap();
        let message = store.message(&id).await.unwrap().unwrap();
        assert_eq!(drain(&mut events), [Event::Message { message: message.into() }]);

        let failed = MessageChange {
            status: Some(MessageStatus::Error),
            error: Some(Some(Note::new("agent_timeout"))),
            ..Default::default()
        };
        store.change_message(&id, failed).await.unwrap();
        let message = store.message(&id).await.unwrap().unwrap();
        assert_eq!((message.text.as_str(), message.error.clone()), ("Half", Some(Note::new("agent_timeout"))));
        assert_eq!(drain(&mut events), [Event::Message { message: message.into() }, Event::Problems]);
        assert!(done_at().await.is_some());

        let text = MessageChange { text: Some("More".into()), ..Default::default() };
        store.change_message(&id, text).await.unwrap();
        assert!(store.message(&id).await.unwrap().unwrap().error.is_some(), "only what is given changes");
        assert!(done_at().await.is_some());

        let again =
            MessageChange { text: Some(String::new()), status: Some(MessageStatus::Pending), error: Some(None) };
        store.change_message(&id, again).await.unwrap();
        let message = store.message(&id).await.unwrap().unwrap();
        assert_eq!((message.text.as_str(), message.error), ("", None));
        assert_eq!(done_at().await, None);

        store.delete_message(&id, &store.user("ana").await.unwrap().unwrap()).await.unwrap();
        drain(&mut events);
        let late = MessageChange { text: Some("Too late".into()), ..Default::default() };
        assert!(!store.change_message(&id, late).await.unwrap(), "whoever writes it is told to stop");
        assert_eq!(drain(&mut events), []);
    }

    #[tokio::test]
    async fn a_reaction_sent_twice_is_there_once() {
        let store = store().await;
        let id = say(&store, "ana", "Vote", None).await.id;
        store.react(&id, "bob", "👍", true).await.unwrap();
        store.react(&id, "ana", "❤️", true).await.unwrap();
        store.react(&id, "ana", "👍", true).await.unwrap();
        let both = store.react(&id, "ana", "👍", true).await.unwrap().reactions;
        assert_eq!(both.iter().find(|r| r.emoji == "👍").unwrap().user_ids.len(), 2);
        store.react(&id, "bob", "👍", false).await.unwrap();
        let left = store.react(&id, "ana", "❤️", false).await.unwrap().reactions;
        assert_eq!(left, [Reaction { emoji: "👍".into(), user_ids: vec!["ana".into()] }]);
        assert_eq!(code(store.react(&id, "ana", "ok", true).await), "emoji_invalid");
    }

    #[test]
    fn one_emoji_and_nothing_else() {
        for emoji in ["👍", "❤️", "👍🏽", "👩‍💻", "👨🏽‍👩🏽‍👧🏽‍👦🏽", "🏳️‍🌈", "🇫🇷", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "1️⃣"]
        {
            assert!(is_emoji(emoji), "{emoji}");
        }
        for text in ["", "a", "1", "👍👍", "👍 ok", "🇫", "\u{200D}", &"👍\u{200D}".repeat(20)] {
            assert!(!is_emoji(text), "{text}");
        }
    }

    #[tokio::test]
    async fn debates_are_stopped_before_their_answers() {
        let store = store().await;
        let insert = async |kind, status| store.insert_message(by_agent(kind, status)).await.unwrap().id;
        let answer = insert(MessageKind::Position, MessageStatus::Streaming).await;
        insert(MessageKind::Text, MessageStatus::Done).await;
        let card = insert(MessageKind::Debate, MessageStatus::Pending).await;
        let deleted = insert(MessageKind::Text, MessageStatus::Pending).await;
        store.delete_message(&deleted, &user("bob", Role::Member)).await.unwrap();
        assert_eq!(store.running_messages("p").await.unwrap(), [card, answer]);
    }

    #[tokio::test]
    async fn a_restart_closes_what_was_running() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("agora.db");
        let store = Store::open(&path).unwrap();
        fill(&store).await;
        let id = store.insert_message(by_agent(MessageKind::Text, MessageStatus::Streaming)).await.unwrap().id;
        // `p`: another debate succeeded while the lost one ran. `other`: it had succeeded before. `calm`: no debate was lost.
        sql(
            &store,
            "INSERT INTO problems (id, number, title, icon, status, priority, tags, created_by, created_at, updated_at)
               VALUES ('calm', 3, '', '', 'debating', 'medium', '[]', 'ana', 0, 0);
             UPDATE problems SET status = 'debating';
             INSERT INTO debates (id, problem_id, message_id, question, agent_ids, skipped, rounds, round, status, started_by, created_at, ended_at) VALUES
               ('cut', 'p', 'm', '?', '[]', '[]', 1, 1, 'running', 'ana', 5, NULL), ('ok', 'p', 'm', '?', '[]', '[]', 1, 1, 'done', 'ana', 1, 9),
               ('cut2', 'other', 'm', '?', '[]', '[]', 1, 1, 'synthesizing', 'ana', 5, NULL), ('ok2', 'other', 'm', '?', '[]', '[]', 1, 1, 'done', 'ana', 1, 2);",
        )
        .await;
        drop(store);

        let store = Store::open(&path).unwrap();
        let restarted = Some(Note::new("server_restarted"));
        let message = store.message(&id).await.unwrap().unwrap();
        assert_eq!((message.status, message.error), (MessageStatus::Error, restarted.clone()));
        let debate = store.debate("cut2").await.unwrap().unwrap();
        assert_eq!((debate.status, debate.error), (DebateStatus::Error, restarted));
        assert!(debate.ended_at.is_some());
        assert_eq!(store.debate("ok").await.unwrap().unwrap().ended_at, Some(9));
        let statuses = store.write(|tx, _| {
            let mut query = tx.prepare("SELECT status FROM problems ORDER BY id")?;
            Ok(query.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?)
        });
        assert_eq!(statuses.await.unwrap(), ["debating", "open", "to_decide"]);
    }
}
