use std::collections::HashMap;

use agora_types::*;
use rusqlite::{Connection, Row, params};

use crate::{Result, Store, new_id, now, row, text};

/// Longest preview, in characters.
const PREVIEW: usize = 240;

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
    pub async fn notify(&self, notification: NewNotification) -> Result<()> {
        let names = self.names().await?;
        self.write(move |tx, events| {
            if insert(tx, &notification, &names)? {
                events.push(Event::Notification { user_id: notification.user_id });
            }
            Ok(())
        })
        .await
    }

    /// The latest hundred.
    pub async fn notifications(&self, user_id: &str) -> Result<Vec<Notification>> {
        let user_id = user_id.to_owned();
        self.read(move |tx| {
            let mut query = tx.prepare_cached(
                "SELECT n.*, p.title, p.icon FROM notifications n JOIN problems p ON p.id = n.problem_id
                 WHERE n.user_id = ? AND p.archived_at IS NULL ORDER BY n.created_at DESC, n.rowid DESC LIMIT 100",
            )?;
            Ok(query.query_map([user_id], read)?.collect::<rusqlite::Result<_>>()?)
        })
        .await
    }

    /// All of them when `ids` is `None`.
    pub async fn mark_notifications(&self, user_id: &str, ids: Option<Vec<String>>) -> Result<()> {
        let user_id = user_id.to_owned();
        self.write(move |tx, events| {
            let marked = tx.execute(
                "UPDATE notifications SET read_at = ?1 WHERE user_id = ?2 AND read_at IS NULL
                   AND (?3 IS NULL OR id IN (SELECT value FROM json_each(?3)))",
                params![now(), user_id, ids.map(|ids| row::to_json(&ids))],
            )?;
            if marked > 0 {
                events.push(Event::Notification { user_id });
            }
            Ok(())
        })
        .await
    }
}

/// Tells the people mentioned in a message, then those who wrote in its thread. Returns who was told.
pub(crate) fn notify_readers(
    db: &Connection,
    message: &Message,
    names: &HashMap<String, String>,
) -> Result<Vec<String>> {
    let mut query = db.prepare_cached(
        "SELECT id, id IN (SELECT value FROM json_each(?1)) AS mentioned FROM users WHERE status = 'active'
           AND (mentioned OR id IN (SELECT author_id FROM messages
                WHERE (id = ?2 OR thread_id = ?2) AND author_kind = 'user' AND deleted_at IS NULL))",
    )?;
    let readers = query
        .query_map(params![row::to_json(&text::mention_ids(&message.text)), message.thread_id], |r| {
            let kind = if r.get("mentioned")? { NotificationKind::Mention } else { NotificationKind::Reply };
            Ok((r.get("id")?, kind))
        })?
        .collect::<rusqlite::Result<Vec<(String, _)>>>()?;

    let mut told = Vec::new();
    for (user_id, kind) in readers {
        let notification = NewNotification {
            user_id,
            kind,
            problem_id: message.problem_id.clone(),
            message_id: Some(message.id.clone()),
            thread_id: message.thread_id.clone(),
            actor: Actor { kind: message.author_kind, id: message.author_id.clone() },
            preview: message.text.clone(),
        };
        if insert(db, &notification, names)? {
            told.push(notification.user_id);
        }
    }
    Ok(told)
}

/// Marks a problem as read up to `at`, with the notifications that reading explains: those of the main conversation,
/// or those of `thread_id`. Returns whether the inbox changed.
pub(crate) fn mark_read(
    db: &Connection,
    user_id: &str,
    problem_id: &str,
    thread_id: Option<&str>,
    at: Millis,
) -> Result<bool> {
    db.execute(
        "INSERT INTO reads (user_id, problem_id, read_at) VALUES (?, ?, ?)
         ON CONFLICT DO UPDATE SET read_at = max(read_at, excluded.read_at)",
        params![user_id, problem_id, at],
    )?;
    let marked = db.execute(
        "UPDATE notifications SET read_at = ? WHERE user_id = ? AND problem_id = ? AND thread_id IS ?
           AND read_at IS NULL AND created_at <= ?",
        params![now(), user_id, problem_id, thread_id, at],
    )?;
    Ok(marked > 0)
}

/// The beginning of a message, as it reads.
pub(crate) fn preview(markdown: &str, names: &HashMap<String, String>) -> String {
    // Cut before parsing too: an answer can be very long and only its beginning shows.
    let start: String = markdown.chars().take(2000).collect();
    text::plain(&start, names).chars().take(PREVIEW).collect()
}

/// Returns whether there was someone to tell.
pub(crate) fn insert(db: &Connection, n: &NewNotification, names: &HashMap<String, String>) -> Result<bool> {
    if n.actor.kind == ActorKind::User && n.actor.id == n.user_id {
        return Ok(false);
    }
    db.execute(
        "INSERT INTO notifications (id, user_id, kind, problem_id, message_id, thread_id, actor_kind, actor_id, preview, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            new_id(),
            n.user_id,
            n.kind.as_str(),
            n.problem_id,
            n.message_id,
            n.thread_id,
            n.actor.kind.as_str(),
            n.actor.id,
            preview(&n.preview, names),
            now()
        ],
    )?;
    Ok(true)
}

fn read(row: &Row<'_>) -> rusqlite::Result<Notification> {
    Ok(Notification {
        id: row.get("id")?,
        kind: row::text(row, "kind")?,
        problem_id: row.get("problem_id")?,
        problem_title: row.get("title")?,
        problem_icon: row.get("icon")?,
        message_id: row.get("message_id")?,
        thread_id: row.get("thread_id")?,
        actor_kind: row::text(row, "actor_kind")?,
        actor_id: row.get("actor_id")?,
        preview: row.get("preview")?,
        created_at: row.get("created_at")?,
        read_at: row.get("read_at")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::messages::tests::{drain, say, sql, store};

    async fn unread(store: &Store, user_id: &str) -> Vec<(NotificationKind, String)> {
        let inbox = store.notifications(user_id).await.unwrap();
        inbox.into_iter().filter(|n| n.read_at.is_none()).map(|n| (n.kind, n.preview)).collect()
    }

    #[tokio::test]
    async fn mentions_and_replies_reach_people_once() {
        use NotificationKind::{Mention, Reply};
        let store = store().await;
        let root = say(&store, "ana", "<@bob> <@gone> <@ana> before **Friday**", None).await;
        assert_eq!(unread(&store, "bob").await, [(Mention, "@Bob @Gone @Ana before Friday".into())]);
        assert_eq!(unread(&store, "gone").await, []);
        assert_eq!(unread(&store, "ana").await, []);

        let mut events = store.events();
        say(&store, "bob", "Fine <@ana>", Some(&root.id)).await;
        assert!(drain(&mut events).contains(&Event::Notification { user_id: "ana".into() }));
        say(&store, "bob", "Or Monday", Some(&root.id)).await;
        assert_eq!(unread(&store, "ana").await, [(Reply, "Or Monday".into()), (Mention, "Fine @Ana".into())]);
        let latest = &store.notifications("ana").await.unwrap()[0];
        assert_eq!((latest.thread_id.as_ref(), latest.problem_title.as_str()), (Some(&root.id), "Pricing"));

        sql(&store, "UPDATE problems SET archived_at = 1").await;
        assert_eq!(store.notifications("ana").await.unwrap(), []);
    }

    #[tokio::test]
    async fn reading_covers_the_place_that_was_read() {
        let store = store().await;
        let root = say(&store, "ana", "<@bob> here", None).await;
        say(&store, "ana", "<@bob> in the thread", Some(&root.id)).await;
        let read = async |thread_id: Option<&str>| {
            let thread_id = thread_id.map(str::to_owned);
            store.write(move |tx, _| mark_read(tx, "bob", "p", thread_id.as_deref(), Millis::MAX)).await.unwrap()
        };
        assert!(read(None).await);
        assert!(!read(None).await, "nothing left to read");
        assert_eq!(unread(&store, "bob").await, [(NotificationKind::Mention, "@Bob in the thread".into())]);

        let mut events = store.events();
        say(&store, "bob", "Answered", Some(&root.id)).await;
        assert_eq!(unread(&store, "bob").await, []);
        assert!(drain(&mut events).contains(&Event::Notification { user_id: "bob".into() }));
    }

    #[tokio::test]
    async fn marking_is_personal_and_quiet_when_nothing_changes() {
        let store = store().await;
        for text in ["<@bob> 1", "<@bob> 2", "<@bob> 3"] {
            say(&store, "ana", text, None).await;
        }
        let first = store.notifications("bob").await.unwrap().remove(2).id;
        let mut events = store.events();
        store.mark_notifications("ana", None).await.unwrap();
        store.mark_notifications("bob", Some(vec![])).await.unwrap();
        assert_eq!(drain(&mut events), []);
        store.mark_notifications("bob", Some(vec![first])).await.unwrap();
        assert_eq!(unread(&store, "bob").await.len(), 2);
        store.mark_notifications("bob", None).await.unwrap();
        assert_eq!(unread(&store, "bob").await, []);
        assert_eq!(drain(&mut events).len(), 2);
    }

    #[tokio::test]
    async fn previews_are_short() {
        let store = store().await;
        let notification = NewNotification {
            user_id: "bob".into(),
            kind: NotificationKind::Answer,
            problem_id: "p".into(),
            message_id: None,
            thread_id: None,
            actor: Actor { kind: ActorKind::Agent, id: "claude".into() },
            preview: "é".repeat(5000),
        };
        store.notify(notification).await.unwrap();
        assert_eq!(store.notifications("bob").await.unwrap()[0].preview, "é".repeat(PREVIEW));
    }
}
