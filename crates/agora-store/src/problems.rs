use std::collections::{BTreeMap, HashMap};

use agora_types::*;
use rusqlite::{Connection, OptionalExtension, Row, named_params, params};
use serde::Serialize;
use serde_json::Value;

use crate::text::limited;
use crate::{
    Error, ErrorKind, NewNotification, Result, Store, drafts, labels, new_id, notifications, now, row, solutions,
};

const MAX_TAGS: usize = 12;
/// Longest page, in bytes, its plain text included.
const MAX_PAGE: usize = 2_000_000;

impl Store {
    /// Most recently changed first.
    pub async fn problems(&self, user_id: &str) -> Result<Vec<ProblemSummary>> {
        self.listed(user_id, "p.archived_at IS NULL ORDER BY p.updated_at DESC").await
    }

    /// Most recently archived first.
    pub async fn archived_problems(&self, user_id: &str) -> Result<Vec<ProblemSummary>> {
        self.listed(user_id, "p.archived_at IS NOT NULL ORDER BY p.archived_at DESC").await
    }

    async fn listed(&self, user_id: &str, which: &'static str) -> Result<Vec<ProblemSummary>> {
        let user = user_id.to_owned();
        self.read(move |tx| {
            // Without the pages: every tab reads this list again at every event.
            let columns = "p.id, p.number, p.title, p.icon, p.status, p.priority, p.tags, p.owner_id, p.created_by, p.created_at, p.updated_at, p.archived_at";
            let mut query = tx.prepare_cached(&format!("{} WHERE {which}", select(columns)))?;
            Ok(query.query_map(named_params! { ":user": user }, summary)?.collect::<rusqlite::Result<_>>()?)
        })
        .await
    }

    /// Archived or not: its page can still be read, and restored.
    pub async fn problem(&self, id: &str, user_id: &str) -> Result<ProblemDetail> {
        let (id, user) = (id.to_owned(), user_id.to_owned());
        self.read(move |tx| load(tx, &id, &user)).await
    }

    pub async fn problem_by_number(&self, number: i64, user_id: &str) -> Result<ProblemDetail> {
        let user = user_id.to_owned();
        self.read(move |tx| {
            let id: Option<String> =
                tx.query_row("SELECT id FROM problems WHERE number = ?", [number], |r| r.get(0)).optional()?;
            load(tx, &id.ok_or_else(not_found)?, &user)
        })
        .await
    }

    /// Plain text of the page, for prompts.
    pub async fn problem_text(&self, id: &str) -> Result<String> {
        let id = id.to_owned();
        self.read(move |tx| {
            tx.query_row("SELECT body_text FROM problems WHERE id = ?", [id], |r| r.get(0))
                .optional()?
                .ok_or_else(not_found)
        })
        .await
    }

    pub async fn create_problem(&self, user_id: &str, input: ProblemPatch) -> Result<ProblemDetail> {
        self.create_whole_problem(user_id, input, None, Vec::new()).await
    }

    /// With its page and its first solutions: everything is created, or nothing.
    pub async fn create_whole_problem(
        &self,
        user_id: &str,
        input: ProblemPatch,
        page: Option<BodyUpdate>,
        solutions: Vec<SolutionPatch>,
    ) -> Result<ProblemDetail> {
        let user = user_id.to_owned();
        self.write(move |tx, events| {
            let id = new_id();
            // Archived problems count: a number is never given twice.
            tx.execute(
                "INSERT INTO problems (id, number, title, icon, status, priority, tags, created_by, created_at, updated_at)
                 SELECT ?1, coalesce(max(number), 0) + 1, '', '', ?2, (SELECT id FROM priorities WHERE is_default = 1), '[]', ?3, ?4, ?4
                 FROM problems",
                params![id, labels::first_of(tx, StatusKind::Open)?, user, now()],
            )?;
            change(tx, events, &id, &user, input)?;
            if let Some(page) = page {
                save_page(tx, events, &id, &page)?;
            }
            let author = Actor { kind: ActorKind::User, id: user.clone() };
            for solution in &solutions {
                solutions::add(tx, events, &id, &author, solution)?;
            }
            load(tx, &id, &user)
        })
        .await
    }

    pub async fn patch_problem(&self, id: &str, user_id: &str, patch: ProblemPatch) -> Result<ProblemDetail> {
        let (id, user) = (id.to_owned(), user_id.to_owned());
        self.write(move |tx, events| change(tx, events, &id, &user, patch)).await
    }

    pub async fn save_body(&self, id: &str, update: BodyUpdate) -> Result<BodySaved> {
        let id = id.to_owned();
        self.write(move |tx, events| save_page(tx, events, &id, &update)).await
    }

    /// Leaves the lists; nothing is erased. Only its author or an admin.
    pub async fn archive_problem(&self, id: &str, user: &User) -> Result<()> {
        let (id, user) = (id.to_owned(), user.clone());
        self.write(move |tx, events| {
            require(tx, &id)?;
            set_archived(tx, events, &id, &user, Some(now()))
        })
        .await
    }

    pub async fn restore_problem(&self, id: &str, user: &User) -> Result<ProblemDetail> {
        let (id, user) = (id.to_owned(), user.clone());
        self.write(move |tx, events| {
            set_archived(tx, events, &id, &user, None)?;
            load(tx, &id, &user.id)
        })
        .await
    }

    pub async fn set_favorite(&self, id: &str, user_id: &str, on: bool) -> Result<()> {
        let (id, user) = (id.to_owned(), user_id.to_owned());
        self.write(move |tx, events| {
            require(tx, &id)?;
            let sql = if on {
                "INSERT INTO favorites (user_id, problem_id) VALUES (?, ?) ON CONFLICT DO NOTHING"
            } else {
                "DELETE FROM favorites WHERE user_id = ? AND problem_id = ?"
            };
            // The star is personal, but the other windows of this person show it too.
            if tx.execute(sql, [&user, &id])? > 0 {
                events.extend([Event::Problem { id }, Event::Problems]);
            }
            Ok(())
        })
        .await
    }

    /// Marks the conversation as read, with the notifications it explains.
    pub async fn mark_read(&self, id: &str, user_id: &str) -> Result<()> {
        let (id, user_id) = (id.to_owned(), user_id.to_owned());
        self.write(move |tx, events| {
            exists(tx, &id)?;
            // Messages can be dated ahead of a clock that was set back: they were read all the same.
            let (last, read): (Millis, Millis) = tx.query_row(
                "SELECT coalesce(max(max(created_at, coalesce(done_at, 0))), 0),
                   coalesce((SELECT read_at FROM reads WHERE problem_id = ?1 AND user_id = ?2), 0)
                 FROM messages WHERE problem_id = ?1 AND deleted_at IS NULL",
                [&id, &user_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if last > read {
                // The dot is personal, but the other windows of this person show it too.
                // ponytail: everyone's list is read again, as for a star. Name the person in the event if that hurts.
                events.push(Event::Problems);
            }
            if notifications::mark_read(tx, &user_id, &id, None, now().max(last))? {
                events.push(Event::Notification { user_id });
            }
            Ok(())
        })
        .await
    }

    /// Moves the problem to a stage only if it is currently in one of `from`.
    pub async fn move_status(&self, id: &str, from: &[StatusKind], to: StatusKind) -> Result<()> {
        let (id, from) = (id.to_owned(), from.to_vec());
        self.write(move |tx, events| {
            if shift_status(tx, &id, &from, to)? {
                touch(tx, events, &id)?;
            }
            Ok(())
        })
        .await
    }
}

fn not_found() -> Error {
    Error::not_found("problem_not_found")
}

/// Fails unless the problem exists. Enough to read it; [`require`] is for changes.
pub(crate) fn exists(db: &Connection, id: &str) -> Result<()> {
    if db.prepare_cached("SELECT 1 FROM problems WHERE id = ?")?.exists([id])? { Ok(()) } else { Err(not_found()) }
}

/// Fails unless the problem exists and is not archived: an archived one is read-only.
pub(crate) fn require(db: &Connection, id: &str) -> Result<()> {
    let mut query = db.prepare_cached("SELECT archived_at IS NOT NULL FROM problems WHERE id = ?")?;
    match query.query_row([id], |r| r.get(0)).optional()? {
        Some(false) => Ok(()),
        Some(true) => Err(Error::conflict("problem_archived")),
        None => Err(not_found()),
    }
}

/// Dates the last change and tells open pages and lists about it.
pub(crate) fn touch(db: &Connection, events: &mut Vec<Event>, id: &str) -> Result<()> {
    db.execute("UPDATE problems SET updated_at = ? WHERE id = ?", params![now(), id])?;
    events.extend([Event::Problem { id: id.to_owned() }, Event::Problems]);
    Ok(())
}

/// Moves the problem to the first status of a stage if it is in one of `from`, and keeps the date of the decision in step.
/// Returns whether it moved: a workspace may have no status for that stage.
pub(crate) fn shift_status(db: &Connection, id: &str, from: &[StatusKind], to: StatusKind) -> Result<bool> {
    let Some(status) = labels::first_of(db, to)? else { return Ok(false) };
    let decided_at = (to == StatusKind::Decided).then(now);
    let moved = db.execute(
        "UPDATE problems SET status = ?, decided_at = ? WHERE id = ?
           AND status IN (SELECT id FROM statuses WHERE kind IN (SELECT value FROM json_each(?)))",
        params![status, decided_at, id, row::to_json(&from)],
    )?;
    Ok(moved > 0)
}

/// `seen` holds the texts a person had on screen when saving: refuses to replace one that someone else changed since.
/// Comparing dates would not do, a vote or a debate moves them too.
pub(crate) fn refuse_stale<T: Serialize>(before: &T, next: &T, seen: &BTreeMap<String, Value>) -> Result<()> {
    let fields = |v| serde_json::to_value(v).expect("wire types have text keys and derived impls, which cannot fail");
    let (before, next) = (fields(before), fields(next));
    if seen.iter().any(|(field, seen)| before[field] != *seen && before[field] != next[field]) {
        return Err(Error::conflict("text_changed"));
    }
    Ok(())
}

/// Problems, `:user` being the person who reads them.
fn select(columns: &str) -> String {
    // An agent's message is created before its answer: it is unread again once the answer is complete.
    format!(
        "SELECT {columns},
           (SELECT count(*) FROM solutions s WHERE s.problem_id = p.id) AS solution_count,
           (SELECT count(*) FROM messages m WHERE m.problem_id = p.id AND m.deleted_at IS NULL) AS message_count,
           f.user_id IS NOT NULL AS favorite,
           EXISTS (SELECT 1 FROM messages m WHERE m.problem_id = p.id AND m.deleted_at IS NULL AND m.author_id != :user
             AND max(m.created_at, coalesce(m.done_at, 0)) > coalesce(r.read_at, 0)) AS unread,
           EXISTS (SELECT 1 FROM messages m
             WHERE m.problem_id = p.id AND m.status IN ('pending', 'streaming') AND m.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM drafts d WHERE d.problem_id = p.id AND d.status = 'writing') AS busy
         FROM problems p
         LEFT JOIN favorites f ON f.problem_id = p.id AND f.user_id = :user
         LEFT JOIN reads r ON r.problem_id = p.id AND r.user_id = :user"
    )
}

fn summary(row: &Row<'_>) -> rusqlite::Result<ProblemSummary> {
    Ok(ProblemSummary {
        id: row.get("id")?,
        number: row.get("number")?,
        title: row.get("title")?,
        icon: row.get("icon")?,
        status: row.get("status")?,
        priority: row.get("priority")?,
        tags: row::json(row, "tags")?,
        owner_id: row.get("owner_id")?,
        created_by: row.get("created_by")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        archived_at: row.get("archived_at")?,
        solution_count: row.get("solution_count")?,
        message_count: row.get("message_count")?,
        favorite: row.get("favorite")?,
        unread: row.get("unread")?,
        busy: row.get("busy")?,
    })
}

pub(crate) fn load(db: &Connection, id: &str, user_id: &str) -> Result<ProblemDetail> {
    let mut query = db.prepare_cached(&format!("{} WHERE p.id = :id", select("p.*")))?;
    let problem = query
        .query_row(named_params! { ":user": user_id, ":id": id }, |row| {
            Ok(ProblemDetail {
                summary: summary(row)?,
                body: row::json(row, "body")?,
                body_version: row.get("body_version")?,
                decision: row.get("decision")?,
                decided_at: row.get("decided_at")?,
                solutions: Vec::new(),
                draft: None,
            })
        })
        .optional()?
        .ok_or_else(not_found)?;
    Ok(ProblemDetail { solutions: solutions::list(db, id)?, draft: drafts::find(db, id)?, ..problem })
}

pub(crate) fn change(
    db: &Connection,
    events: &mut Vec<Event>,
    id: &str,
    user_id: &str,
    patch: ProblemPatch,
) -> Result<ProblemDetail> {
    require(db, id)?;
    // A patch never holds the page: no need to compare it.
    let before = ProblemDetail { body: Value::Null, ..load(db, id, user_id)? };
    let mut next = apply(&before, &patch)?;
    labels::require_priority(db, &next.summary.priority)?;
    let decided = labels::kind_of(db, &next.summary.status)? == StatusKind::Decided;
    next.decided_at = decided.then(|| before.decided_at.unwrap_or_else(now));
    if let Some(seen) = &patch.seen {
        refuse_stale(&before, &next, seen)?;
    }
    let ProblemDetail { summary: p, decision, decided_at, .. } = &next;
    db.execute(
        "UPDATE problems SET title = ?, icon = ?, status = ?, priority = ?, tags = ?, owner_id = ?, decision = ?, decided_at = ? WHERE id = ?",
        params![p.title, p.icon, p.status, p.priority, row::to_json(&p.tags), p.owner_id, decision, decided_at, id],
    )?;
    if let Some(owner) = p.owner_id.as_ref().filter(|_| p.owner_id != before.summary.owner_id) {
        assign(db, events, &next, owner, user_id)?;
    }
    touch(db, events, id)?;
    load(db, id, user_id)
}

/// The problem once patched, or what is wrong with the patch. Its status and its priority are checked by [`change`].
fn apply(before: &ProblemDetail, patch: &ProblemPatch) -> Result<ProblemDetail> {
    let mut next = before.clone();
    let p = &mut next.summary;
    if let Some(title) = &patch.title {
        p.title = limited(title.trim(), 300, "title_too_long")?;
    }
    if let Some(icon) = &patch.icon {
        p.icon = limited(icon.trim(), 32, "text_too_long")?;
    }
    if let Some(tags) = &patch.tags {
        p.tags = distinct_tags(tags)?;
    }
    if let Some(decision) = &patch.decision {
        next.decision = limited(decision, 20_000, "text_too_long")?;
    }
    if let Some(status) = &patch.status {
        p.status.clone_from(status);
    }
    if let Some(priority) = &patch.priority {
        p.priority.clone_from(priority);
    }
    if let Some(owner) = &patch.owner_id {
        p.owner_id.clone_from(owner);
    }
    Ok(next)
}

/// Trimmed, without blanks, nor the same tag twice in another case.
fn distinct_tags(tags: &[String]) -> Result<Vec<String>> {
    let mut kept: Vec<String> = Vec::new();
    for tag in tags {
        let tag = limited(tag.trim(), 40, "tag_too_long")?;
        if !tag.is_empty() && !kept.iter().any(|k| k.to_lowercase() == tag.to_lowercase()) {
            kept.push(tag);
        }
    }
    if kept.len() > MAX_TAGS {
        return Err(Error::invalid("too_many_tags").with("max", MAX_TAGS));
    }
    Ok(kept)
}

fn assign(db: &Connection, events: &mut Vec<Event>, problem: &ProblemDetail, owner: &str, by: &str) -> Result<()> {
    if !db.prepare_cached("SELECT 1 FROM users WHERE id = ? AND status = 'active'")?.exists([owner])? {
        return Err(Error::invalid("owner_inactive"));
    }
    let notification = NewNotification {
        user_id: owner.to_owned(),
        kind: NotificationKind::Assigned,
        problem_id: problem.summary.id.clone(),
        message_id: None,
        thread_id: None,
        actor: Actor { kind: ActorKind::User, id: by.to_owned() },
        preview: problem.summary.title.clone(),
    };
    // A title has no mention, so no name is needed.
    if notifications::insert(db, &notification, &HashMap::new())? {
        events.push(Event::Notification { user_id: notification.user_id });
    }
    Ok(())
}

pub(crate) fn save_page(db: &Connection, events: &mut Vec<Event>, id: &str, update: &BodyUpdate) -> Result<BodySaved> {
    require(db, id)?;
    let body = page(update)?;
    // The version is compared by the write itself: two saves cannot overwrite each other.
    let saved = db.execute(
        "UPDATE problems SET body = ?, body_text = ?, body_version = body_version + 1 WHERE id = ? AND body_version = ?",
        params![body, update.body_text, id, update.body_version],
    )?;
    if saved == 0 {
        return Err(Error::conflict("page_changed"));
    }
    touch(db, events, id)?;
    Ok(BodySaved { body_version: update.body_version + 1 })
}

/// The page as stored: JSON, or nothing when it is empty.
fn page(update: &BodyUpdate) -> Result<Option<String>> {
    let body = match &update.body {
        Value::Null => None,
        body if body["type"] == "doc" => Some(body.to_string()),
        _ => return Err(Error::invalid("page_invalid")),
    };
    if body.as_ref().map_or(0, String::len) + update.body_text.len() > MAX_PAGE {
        return Err(Error::new(ErrorKind::TooLarge, "page_too_large"));
    }
    Ok(body)
}

fn set_archived(db: &Connection, events: &mut Vec<Event>, id: &str, user: &User, at: Option<Millis>) -> Result<()> {
    let author: Option<String> =
        db.query_row("SELECT created_by FROM problems WHERE id = ?", [id], |r| r.get(0)).optional()?;
    if author.ok_or_else(not_found)? != user.id && user.role != Role::Admin {
        return Err(Error::forbidden("archive_forbidden"));
    }
    db.execute("UPDATE problems SET archived_at = ? WHERE id = ?", params![at, id])?;
    touch(db, events, id)
}

#[cfg(test)]
pub(crate) mod tests {
    use serde_json::json;

    use super::*;

    /// A store with two members, `ana` and `bob`, an admin, `eve`, and `old`, whose account is disabled.
    pub(crate) async fn store() -> Store {
        let store = Store::memory().unwrap();
        store
            .write(|tx, _| {
                for (id, role, status) in [
                    ("ana", "member", "active"),
                    ("bob", "member", "active"),
                    ("eve", "admin", "active"),
                    ("old", "member", "disabled"),
                ] {
                    tx.execute(
                        "INSERT INTO users (id, name, role, status, color, created_at) VALUES (?1, ?1, ?2, ?3, 'gray', 0)",
                        [id, role, status],
                    )?;
                }
                Ok(())
            })
            .await
            .unwrap();
        store
    }

    pub(crate) fn user(id: &str, role: Role) -> User {
        User {
            id: id.to_owned(),
            email: None,
            name: id.to_owned(),
            role,
            status: UserStatus::Active,
            color: "gray".to_owned(),
            avatar: None,
            locale: None,
            owner: false,
            has_password: false,
            created_at: 0,
            last_seen_at: None,
        }
    }

    pub(crate) async fn problem(store: &Store) -> String {
        store.create_problem("ana", ProblemPatch::default()).await.unwrap().summary.id
    }

    /// A message with the dates and the status a test needs.
    pub(crate) async fn message(store: &Store, problem: &str, author: &str, status: &str, at: Millis, text: &str) {
        let values = [new_id(), problem.to_owned(), author.to_owned(), status.to_owned(), text.to_owned()];
        store
            .write(move |tx, _| {
                let [id, problem, author, status, text] = values;
                let sql =
                    "INSERT INTO messages (id, problem_id, author_kind, author_id, kind, status, text, created_at)
                           VALUES (?, ?, 'user', ?, 'text', ?, ?, ?)";
                tx.execute(sql, params![id, problem, author, status, text, at])?;
                Ok(())
            })
            .await
            .unwrap();
    }

    fn code<T>(result: Result<T>) -> String {
        result.err().expect("a failure").note.code
    }

    fn titled(title: &str) -> ProblemPatch {
        ProblemPatch { title: Some(title.to_owned()), ..Default::default() }
    }

    #[tokio::test]
    async fn numbers_are_never_reused_and_archiving_is_reversible() {
        let store = store().await;
        let [ana, bob, eve] = [user("ana", Role::Member), user("bob", Role::Member), user("eve", Role::Admin)];
        let first = store.create_problem("ana", ProblemPatch::default()).await.unwrap().summary;
        let second = store.create_problem("ana", titled(" Two ")).await.unwrap().summary;
        assert_eq!((first.number, first.title.as_str()), (1, ""));
        assert_eq!((second.number, second.title.as_str()), (2, "Two"));

        assert_eq!(code(store.archive_problem(&second.id, &bob).await), "archive_forbidden");
        store.archive_problem(&second.id, &ana).await.unwrap();
        assert!(store.problem(&second.id, "bob").await.unwrap().summary.archived_at.is_some(), "it can still be read");
        store.mark_read(&second.id, "bob").await.unwrap();
        assert_eq!(code(store.patch_problem(&second.id, "ana", titled("x")).await), "problem_archived");
        let page = BodyUpdate { body: Value::Null, body_text: String::new(), body_version: 0 };
        assert_eq!(code(store.save_body(&second.id, page).await), "problem_archived");
        assert_eq!(code(store.archive_problem(&second.id, &ana).await), "problem_archived");
        let ids = |problems: Vec<ProblemSummary>| problems.into_iter().map(|p| p.id).collect::<Vec<_>>();
        assert_eq!(ids(store.problems("ana").await.unwrap()), [first.id]);
        assert_eq!(ids(store.archived_problems("ana").await.unwrap()), std::slice::from_ref(&second.id));
        assert_eq!(store.create_problem("ana", ProblemPatch::default()).await.unwrap().summary.number, 3);

        assert_eq!(code(store.restore_problem(&second.id, &bob).await), "archive_forbidden");
        assert_eq!(store.restore_problem(&second.id, &eve).await.unwrap().summary.archived_at, None);
        assert_eq!(store.archived_problems("ana").await.unwrap(), []);
        assert_eq!(store.problem_by_number(2, "ana").await.unwrap().summary.title, "Two");
        assert_eq!(code(store.problem_by_number(9, "ana").await), "problem_not_found");
    }

    #[tokio::test]
    async fn a_patch_is_checked_as_a_whole() {
        let store = store().await;
        let id = problem(&store).await;
        let patch = |patch| store.patch_problem(&id, "ana", patch);

        let tags = [" price ", "Price", "", "law"].map(str::to_owned).to_vec();
        let saved = patch(ProblemPatch { tags: Some(tags), ..Default::default() }).await.unwrap();
        assert_eq!(saved.summary.tags, ["price", "law"]);

        let too_long = ProblemPatch { priority: Some("low".to_owned()), ..titled(&"é".repeat(301)) };
        assert_eq!(code(patch(too_long).await), "title_too_long");
        assert_eq!(store.problem(&id, "ana").await.unwrap().summary.priority, "medium");
        assert_eq!(patch(titled(&"é".repeat(300))).await.unwrap().summary.title.chars().count(), 300);

        let status = |status: &str| ProblemPatch { status: Some(status.to_owned()), ..Default::default() };
        let decided_at = patch(status("decided")).await.unwrap().decided_at;
        assert!(decided_at.is_some());
        assert_eq!(patch(titled("Later")).await.unwrap().decided_at, decided_at);
        assert_eq!(patch(status("open")).await.unwrap().decided_at, None);
        assert_eq!(code(patch(status("nope")).await), "status_not_found");
    }

    #[tokio::test]
    async fn an_owner_is_told_once() {
        let store = store().await;
        let id = problem(&store).await;
        let own = |who: Option<&str>| ProblemPatch { owner_id: Some(who.map(str::to_owned)), ..titled("Pricing") };
        let mut events = store.events();

        assert_eq!(code(store.patch_problem(&id, "ana", own(Some("old"))).await), "owner_inactive");
        assert!(events.try_recv().is_err(), "a refused change is silent");
        for _ in 0..2 {
            store.patch_problem(&id, "ana", own(Some("bob"))).await.unwrap();
        }
        assert_eq!(events.try_recv().unwrap(), Event::Notification { user_id: "bob".to_owned() });
        assert_eq!(events.try_recv().unwrap(), Event::Problem { id: id.clone() });

        let told = store.notifications("bob").await.unwrap();
        assert_eq!(told.len(), 1);
        assert_eq!((told[0].kind, told[0].preview.as_str()), (NotificationKind::Assigned, "Pricing"));
        assert_eq!(store.patch_problem(&id, "ana", own(None)).await.unwrap().summary.owner_id, None);
    }

    #[tokio::test]
    async fn a_page_saved_over_another_version_is_refused() {
        let store = store().await;
        let id = problem(&store).await;
        let body = json!({ "type": "doc", "content": [] });
        let save = |body_version, body: &Value, text: &str| {
            store.save_body(&id, BodyUpdate { body: body.clone(), body_text: text.to_owned(), body_version })
        };
        assert_eq!(save(0, &body, "one").await.unwrap().body_version, 1);
        assert_eq!(code(save(0, &body, "two").await), "page_changed");
        assert_eq!(store.problem_text(&id).await.unwrap(), "one");
        assert_eq!(store.problem(&id, "ana").await.unwrap().body, body);

        assert_eq!(code(save(1, &json!({ "type": "text" }), "").await), "page_invalid");
        assert_eq!(code(save(1, &body, &"x".repeat(MAX_PAGE)).await), "page_too_large");
        assert_eq!(save(1, &Value::Null, "").await.unwrap().body_version, 2);
        assert_eq!(store.problem(&id, "ana").await.unwrap().body, Value::Null);
    }

    #[tokio::test]
    async fn a_text_changed_by_someone_else_is_not_overwritten_unseen() {
        let store = store().await;
        let id = problem(&store).await;
        let decide = |decision: &str, seen: &str| {
            let seen = BTreeMap::from([("decision".to_owned(), json!(seen))]);
            let patch = ProblemPatch { decision: Some(decision.to_owned()), seen: Some(seen), ..Default::default() };
            store.patch_problem(&id, "ana", patch)
        };
        decide("Yes", "").await.unwrap();
        assert_eq!(code(decide("No", "").await), "text_changed");
        decide("Yes", "").await.expect("the same text sent twice loses nothing");
        assert_eq!(decide("No", "Yes").await.unwrap().decision, "No");
    }

    #[tokio::test]
    async fn the_list_shows_what_is_unread_busy_and_favorite() {
        let store = store().await;
        let id = problem(&store).await;
        let seen = async |who: &str| store.problems(who).await.unwrap().remove(0);

        message(&store, &id, "ana", "done", now(), "Hello").await;
        assert_eq!((seen("ana").await.unread, seen("bob").await.unread), (false, true));
        let mut events = store.events();
        store.mark_read(&id, "bob").await.unwrap();
        assert!(!seen("bob").await.unread);
        assert_eq!(events.try_recv().unwrap(), Event::Problems, "the dot goes away in every window");
        store.mark_read(&id, "bob").await.unwrap();
        assert!(events.try_recv().is_err(), "it was read already");

        store.set_favorite(&id, "bob", true).await.unwrap();
        assert_eq!(events.try_recv().unwrap(), Event::Problem { id: id.clone() });
        assert_eq!(events.try_recv().unwrap(), Event::Problems);
        store.set_favorite(&id, "bob", true).await.unwrap();
        assert!(events.try_recv().is_err(), "nothing has changed");
        assert_eq!((seen("ana").await.favorite, seen("bob").await.favorite), (false, true));
        store.set_favorite(&id, "bob", false).await.unwrap();
        assert!(!seen("bob").await.favorite);

        // An answer that ends after it was read is unread again, though its message is older.
        message(&store, &id, "agent", "streaming", 1, "").await;
        assert!(seen("ana").await.busy);
        store.mark_read(&id, "ana").await.unwrap();
        assert!(!seen("ana").await.unread);
        store
            .write(|tx, _| {
                let sql = "UPDATE messages SET status = 'done', done_at = ? WHERE author_id = 'agent'";
                Ok(tx.execute(sql, [now() + 1000])?)
            })
            .await
            .unwrap();
        let summary = seen("ana").await;
        assert_eq!((summary.busy, summary.unread, summary.message_count), (false, true, 2));
    }

    #[tokio::test]
    async fn a_message_dated_ahead_of_the_clock_can_be_read() {
        let store = store().await;
        let id = problem(&store).await;
        message(&store, &id, "ana", "done", now() + 3_600_000, "Written before the clock was set back").await;
        store.mark_read(&id, "bob").await.unwrap();
        assert!(!store.problems("bob").await.unwrap()[0].unread);
    }

    #[tokio::test]
    async fn a_status_moves_only_from_the_expected_ones() {
        let store = store().await;
        let id = problem(&store).await;
        let mut events = store.events();
        store.move_status(&id, &[StatusKind::Debating], StatusKind::ToDecide).await.unwrap();
        assert!(events.try_recv().is_err());
        let from = [StatusKind::Open, StatusKind::Debating];
        store.move_status(&id, &from, StatusKind::ToDecide).await.unwrap();
        assert_eq!(store.problem(&id, "ana").await.unwrap().summary.status, "to_decide");
    }
}
