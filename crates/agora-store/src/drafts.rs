//! Pages written by an agent: what it has written so far, its questions, and the way back.

use agora_types::*;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::text::limited;
use crate::{Error, Result, Store, labels, now, page, problems, row, solutions};

/// Longest request, and longest set of answers, in characters.
const MAX_REQUEST: usize = 8000;

/// What changes while an agent writes, and how it ends when nothing reaches the page. `None` leaves a field alone.
#[derive(Debug, Clone, Default)]
pub struct DraftChange {
    pub title: Option<String>,
    /// The whole markdown so far, not a piece of it.
    pub text: Option<String>,
    pub status: Option<DraftStatus>,
    pub error: Option<Note>,
}

/// What an agent wrote, once read. What it left out is blank, and leaves the problem as it is.
#[derive(Debug, Clone, Default)]
pub struct Drafted {
    pub title: String,
    pub icon: String,
    /// Id of a priority of the workspace.
    pub priority: Option<String>,
    pub tags: Vec<String>,
    pub markdown: String,
    pub questions: Vec<DraftQuestion>,
    /// Added in the name of the agent, in place of those of its previous draft that nobody touched.
    pub solutions: Vec<SolutionPatch>,
}

/// What an agent fills in, at some point.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Page {
    title: String,
    icon: String,
    priority: String,
    tags: Vec<String>,
    body_version: i64,
}

/// The problem as the agent found it.
#[derive(Serialize, Deserialize)]
struct Before {
    page: Page,
    /// As stored: JSON, or nothing.
    body: Option<String>,
    body_text: String,
    /// Solutions of the previous draft, which those of this one replaced.
    replaced: Vec<Solution>,
    /// The draft this one improves, which comes back when this one is undone, stopped or given up.
    previous: Option<Box<Kept>>,
}

/// The problem as the agent left it.
#[derive(Serialize, Deserialize)]
struct After {
    page: Page,
    solutions: Vec<Solution>,
}

/// A row of the table.
#[derive(Serialize, Deserialize)]
struct Kept {
    draft: Draft,
    before: Before,
    /// `None` until the page is in place, and when someone edited it meanwhile: there is nothing to undo.
    after: Option<After>,
}

impl Kept {
    /// Agents fill in what nobody chose: what is still blank, or what the draft before this one wrote.
    fn may_write<T: PartialEq>(&self, now: &Page, field: impl Fn(&Page) -> &T, blank: &T) -> bool {
        let current = field(now);
        let written = self.before.previous.as_ref().and_then(|previous| previous.after.as_ref());
        current == field(&self.before.page)
            && (current == blank || written.is_some_and(|after| current == field(&after.page)))
    }
}

impl Store {
    pub async fn draft(&self, problem_id: &str) -> Result<Option<Draft>> {
        let id = problem_id.to_owned();
        self.read(move |tx| find(tx, &id)).await
    }

    /// Replaces the previous one, and remembers the problem as it is. Refused with `draft_running` while one is being
    /// written, and with `page_not_empty` when the page has text and `input` has no answers.
    ///
    /// The title someone already chose is in the draft from the start: the agent does not write another one.
    pub async fn start_draft(&self, problem_id: &str, user_id: &str, input: &NewDraft) -> Result<Draft> {
        let (id, user, input) = (problem_id.to_owned(), user_id.to_owned(), input.clone());
        self.write(move |tx, events| {
            problems::require(tx, &id)?;
            let last = load(tx, &id)?;
            if last.as_ref().is_some_and(|last| last.draft.status == DraftStatus::Writing) {
                return Err(Error::conflict("draft_running"));
            }
            let answers: String = input.answers.iter().map(|a| a.answer.trim()).collect();
            limited(&answers, MAX_REQUEST, "text_too_long")?;
            let previous = last.filter(|_| !answers.is_empty()).and_then(improved);
            let (page, body, body_text) = current(tx, &id)?;
            if previous.is_none() && !body_text.trim().is_empty() {
                return Err(Error::conflict("page_not_empty"));
            }
            let prompt = match (input.prompt.trim(), &previous) {
                ("", Some(previous)) => previous.draft.prompt.clone(),
                ("", None) => return Err(Error::invalid("draft_prompt_missing")),
                (prompt, _) => limited(prompt, MAX_REQUEST, "text_too_long")?,
            };
            let questions = previous.as_ref().map(|previous| previous.draft.questions.clone()).unwrap_or_default();
            let mut kept = Kept {
                draft: Draft {
                    agent_id: input.agent_id,
                    status: DraftStatus::Writing,
                    prompt,
                    title: String::new(),
                    text: String::new(),
                    questions,
                    error: None,
                    started_by: user,
                    undoable: false,
                    created_at: now(),
                },
                before: Before { page, body, body_text, replaced: Vec::new(), previous },
                after: None,
            };
            if !kept.may_write(&kept.before.page, |page| &page.title, &String::new()) {
                kept.draft.title.clone_from(&kept.before.page.title);
            }
            save(tx, &id, &kept)?;
            events.push(Event::Problems);
            announce(tx, events, &id)?;
            Ok(shown(kept.draft))
        })
        .await
    }

    /// `false`: there is no draft being written any more, the agent can stop.
    pub async fn change_draft(&self, problem_id: &str, change: DraftChange) -> Result<bool> {
        let id = problem_id.to_owned();
        self.write(move |tx, events| {
            let changed = tx.execute(
                "UPDATE drafts SET title = coalesce(?, title), text = coalesce(?, text), status = coalesce(?, status), error = ?
                 WHERE problem_id = ? AND status = 'writing'",
                params![
                    change.title,
                    change.text,
                    change.status.map(DraftStatus::as_str),
                    change.error.as_ref().map(row::to_json),
                    id
                ],
            )?;
            if change.status.is_some() {
                events.push(Event::Problems); // The list shows who is at work.
            }
            announce(tx, events, &id)?;
            Ok(changed > 0)
        })
        .await
    }

    /// Puts the page, its properties and its solutions in place, all at once, and ends the draft. Nothing a person wrote
    /// meanwhile is replaced: when the page is not as the agent found it, the draft keeps its text.
    pub async fn finish_draft(&self, problem_id: &str, drafted: Drafted) -> Result<()> {
        let id = problem_id.to_owned();
        self.write(move |tx, events| {
            let Some(mut kept) = load(tx, &id)?.filter(|kept| kept.draft.status == DraftStatus::Writing) else {
                return Ok(());
            };
            problems::require(tx, &id)?;
            let (found, ..) = current(tx, &id)?;
            let free = found.body_version == kept.before.page.body_version;
            if free {
                let content = page::from_markdown(&drafted.markdown);
                let body_text = page::plain_text(&content);
                let body = json!({ "type": "doc", "content": content });
                problems::save_page(
                    tx,
                    events,
                    &id,
                    &BodyUpdate { body, body_text, body_version: found.body_version },
                )?;
            }
            let mut patch = filled_in(&kept, &found, &drafted, &default_priority(tx)?);
            // Someone may have deleted it while the agent was writing.
            patch.priority = patch.priority.filter(|p| labels::require_priority(tx, p).is_ok());
            problems::change(tx, events, &id, &kept.draft.started_by, patch)?;
            let added = propose(tx, events, &id, &mut kept, &drafted.solutions)?;

            kept.draft.status = DraftStatus::Done;
            (kept.draft.title, kept.draft.text) = Default::default();
            if free {
                kept.draft.questions = drafted.questions;
                kept.after = Some(After { page: current(tx, &id)?.0, solutions: added });
            } else {
                kept.draft.questions.clear();
                (kept.draft.title, kept.draft.text) = (drafted.title, drafted.markdown);
            }
            save(tx, &id, &kept)?;
            announce(tx, events, &id)
        })
        .await
    }

    /// Skips the questions of a draft that is on the page, which can still be undone. Forgets one that never got there:
    /// the page it was improving takes its questions back.
    pub async fn dismiss_draft(&self, problem_id: &str) -> Result<()> {
        let id = problem_id.to_owned();
        self.write(move |tx, events| {
            problems::require(tx, &id)?;
            let Some(mut kept) = load(tx, &id)? else { return Ok(()) };
            match kept.draft.status {
                DraftStatus::Writing => return Ok(()),
                DraftStatus::Done if kept.draft.text.is_empty() => {
                    kept.draft.questions.clear();
                    save(tx, &id, &kept)?;
                }
                DraftStatus::Done => forget(tx, &id)?,
                DraftStatus::Stopped | DraftStatus::Error => put_back(tx, &id, kept.before.previous.as_deref())?,
            }
            announce(tx, events, &id)
        })
        .await
    }

    /// Puts the problem back as the agent found it, one draft at a time. Refused with `draft_changed` once anybody has
    /// changed what the agent wrote.
    pub async fn undo_draft(&self, problem_id: &str, user_id: &str) -> Result<ProblemDetail> {
        let (id, user) = (problem_id.to_owned(), user_id.to_owned());
        self.write(move |tx, events| {
            problems::require(tx, &id)?;
            let Some(Kept { before, after: Some(written), .. }) = load(tx, &id)? else {
                return Err(Error::conflict("draft_changed"));
            };
            if !untouched(tx, &id, &written)? {
                return Err(Error::conflict("draft_changed"));
            }
            let Before { page, body, body_text, replaced, mut previous } = before;
            let version = written.page.body_version + 1;
            // It may have been deleted since: nobody has this priority any more.
            let priority =
                labels::require_priority(tx, &page.priority).map_or(&written.page.priority, |()| &page.priority);
            tx.execute(
                "UPDATE problems SET title = ?, icon = ?, priority = ?, tags = ?, body = ?, body_text = ?, body_version = ? WHERE id = ?",
                params![page.title, page.icon, priority, row::to_json(&page.tags), body, body_text, version, id],
            )?;
            solutions::swap(tx, &id, &written.solutions, &replaced)?;
            problems::touch(tx, events, &id)?;
            // Nobody had touched the previous draft either: it can be undone in turn.
            if let Some(after) = previous.as_mut().and_then(|previous| previous.after.as_mut())
                && after.page.body_version == page.body_version
            {
                after.page.body_version = version;
            }
            put_back(tx, &id, previous.as_deref())?;
            announce(tx, events, &id)?;
            problems::load(tx, &id, &user)
        })
        .await
    }
}

/// The draft that new answers improve: the last one that reached the page. Only one step further back is kept with it.
fn improved(last: Kept) -> Option<Box<Kept>> {
    if last.after.is_none() {
        return last.before.previous;
    }
    Some(Box::new(Kept { before: Before { previous: None, ..last.before }, ..last }))
}

/// What the agent may change besides the text of the page.
fn filled_in(kept: &Kept, found: &Page, drafted: &Drafted, default_priority: &String) -> ProblemPatch {
    let blank = String::new();
    let title = kept.may_write(found, |page| &page.title, &blank) && !drafted.title.is_empty();
    let icon = kept.may_write(found, |page| &page.icon, &blank) && !drafted.icon.is_empty();
    let tags = kept.may_write(found, |page| &page.tags, &Vec::new()) && !drafted.tags.is_empty();
    let priority = kept.may_write(found, |page| &page.priority, default_priority);
    ProblemPatch {
        title: title.then(|| drafted.title.clone()),
        icon: icon.then(|| drafted.icon.clone()),
        tags: tags.then(|| drafted.tags.clone()),
        priority: drafted.priority.clone().filter(|_| priority),
        ..Default::default()
    }
}

/// What a problem has when nobody chose.
fn default_priority(db: &Connection) -> Result<String> {
    Ok(db.query_row("SELECT id FROM priorities WHERE is_default = 1", [], |r| r.get(0))?)
}

/// Adds the solutions of the agent, in place of those of its previous draft that nobody touched.
fn propose(
    db: &Connection,
    events: &mut Vec<Event>,
    id: &str,
    kept: &mut Kept,
    solutions: &[SolutionPatch],
) -> Result<Vec<Solution>> {
    if solutions.is_empty() {
        return Ok(Vec::new());
    }
    if let Some(Kept { after: Some(after), .. }) = kept.before.previous.as_deref() {
        let now = solutions::list(db, id)?;
        kept.before.replaced = after.solutions.iter().filter(|s| is_there(&now, s)).cloned().collect();
    }
    solutions::swap(db, id, &kept.before.replaced, &[])?;
    let agent = Actor { kind: ActorKind::Agent, id: kept.draft.agent_id.clone() };
    solutions.iter().map(|solution| solutions::add(db, events, id, &agent, solution)).collect()
}

/// Nobody has changed what the agent wrote: neither the page, nor a solution, nor a vote on one.
fn untouched(db: &Connection, id: &str, after: &After) -> Result<bool> {
    if current(db, id)?.0 != after.page {
        return Ok(false);
    }
    let now = solutions::list(db, id)?;
    Ok(after.solutions.iter().all(|s| is_there(&now, s)))
}

/// Its place in the list does not count.
fn is_there(now: &[Solution], solution: &Solution) -> bool {
    now.iter().any(|s| *s == Solution { position: s.position, ..solution.clone() })
}

/// The problem as it is, its page in JSON, and the text of its page.
fn current(db: &Connection, id: &str) -> Result<(Page, Option<String>, String)> {
    let sql = "SELECT title, icon, priority, tags, body_version, body, body_text FROM problems WHERE id = ?";
    let read = |row: &Row<'_>| {
        let page = Page {
            title: row.get("title")?,
            icon: row.get("icon")?,
            priority: row.get("priority")?,
            tags: row::json(row, "tags")?,
            body_version: row.get("body_version")?,
        };
        Ok((page, row.get("body")?, row.get("body_text")?))
    };
    Ok(db.prepare_cached(sql)?.query_row([id], read)?)
}

pub(crate) fn find(db: &Connection, problem_id: &str) -> Result<Option<Draft>> {
    let mut query = db.prepare_cached("SELECT * FROM drafts WHERE problem_id = ?")?;
    let found = query.query_row([problem_id], |row| Ok((read(row)?, row::json::<Option<After>>(row, "after")?)));
    let Some((draft, after)) = found.optional()? else { return Ok(None) };
    let undoable = after.map_or(Ok(false), |after| untouched(db, problem_id, &after))?;
    Ok(Some(shown(Draft { undoable, ..draft })))
}

/// The questions a draft answers only show again if it fails.
fn shown(mut draft: Draft) -> Draft {
    if draft.status == DraftStatus::Writing {
        draft.questions.clear();
    }
    draft
}

fn read(row: &Row<'_>) -> rusqlite::Result<Draft> {
    Ok(Draft {
        agent_id: row.get("agent_id")?,
        status: row::text(row, "status")?,
        prompt: row.get("prompt")?,
        title: row.get("title")?,
        text: row.get("text")?,
        questions: row::json(row, "questions")?,
        error: row::json(row, "error")?,
        started_by: row.get("started_by")?,
        undoable: false,
        created_at: row.get("created_at")?,
    })
}

fn load(db: &Connection, problem_id: &str) -> Result<Option<Kept>> {
    let mut query = db.prepare_cached("SELECT * FROM drafts WHERE problem_id = ?")?;
    let kept = query.query_row([problem_id], |row| {
        Ok(Kept { draft: read(row)?, before: row::json(row, "before")?, after: row::json(row, "after")? })
    });
    Ok(kept.optional()?)
}

fn save(db: &Connection, problem_id: &str, Kept { draft, before, after }: &Kept) -> Result<()> {
    db.execute(
        "INSERT OR REPLACE INTO drafts
           (problem_id, agent_id, status, prompt, title, text, questions, error, before, after, started_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            problem_id,
            draft.agent_id,
            draft.status.as_str(),
            draft.prompt,
            draft.title,
            draft.text,
            row::to_json(&draft.questions),
            draft.error.as_ref().map(row::to_json),
            row::to_json(before),
            after.as_ref().map(row::to_json),
            draft.started_by,
            draft.created_at
        ],
    )?;
    Ok(())
}

fn put_back(db: &Connection, problem_id: &str, previous: Option<&Kept>) -> Result<()> {
    previous.map_or_else(|| forget(db, problem_id), |previous| save(db, problem_id, previous))
}

fn forget(db: &Connection, problem_id: &str) -> Result<()> {
    db.execute("DELETE FROM drafts WHERE problem_id = ?", [problem_id])?;
    Ok(())
}

/// Drafts that were being written when the server stopped. One with questions was improving a page, which is still there:
/// half of another one is of no use.
pub(crate) fn fail_interrupted(db: &Connection) -> Result<()> {
    let error = row::to_json(&Note::new("server_restarted"));
    db.execute(
        "UPDATE drafts SET status = 'error', error = ?, title = iif(questions = '[]', title, ''), text = iif(questions = '[]', text, '')
         WHERE status = 'writing'",
        [error],
    )?;
    Ok(())
}

fn announce(db: &Connection, events: &mut Vec<Event>, problem_id: &str) -> Result<()> {
    let draft = find(db, problem_id)?.map(Box::new);
    events.push(Event::Draft { problem_id: problem_id.to_owned(), draft });
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;
    use crate::problems::tests::{problem, store, user};

    fn ask(answer: &str) -> NewDraft {
        let answers = vec![DraftAnswer { question: "Who?".into(), answer: answer.into() }];
        NewDraft { agent_id: "claude".into(), prompt: "Deploys are slow".into(), solutions: true, answers }
    }

    fn drafted(title: &str, solution: &str) -> Drafted {
        Drafted {
            title: title.into(),
            icon: "🐢".into(),
            priority: Some("high".into()),
            tags: vec!["infra".into()],
            markdown: format!("## What happens\n\n{title}"),
            questions: vec![DraftQuestion { question: "Who?".into(), suggestions: vec!["Us".into(), "Them".into()] }],
            solutions: vec![SolutionPatch { title: Some(solution.into()), ..Default::default() }],
        }
    }

    /// Title, text, priority, solutions: what an agent touches.
    async fn seen(store: &Store, id: &str) -> (String, String, String, Vec<String>) {
        let p = store.problem(id, "ana").await.unwrap();
        let text = store.problem_text(id).await.unwrap();
        (p.summary.title, text, p.summary.priority, p.solutions.into_iter().map(|s| s.title).collect())
    }

    async fn draft(store: &Store, id: &str) -> Draft {
        store.draft(id).await.unwrap().expect("a draft")
    }

    async fn write(store: &Store, id: &str, answer: &str, page: Drafted) {
        store.start_draft(id, "ana", &ask(answer)).await.unwrap();
        store.finish_draft(id, page).await.unwrap();
    }

    fn code<T>(result: Result<T>) -> String {
        result.err().expect("a failure").note.code
    }

    #[tokio::test]
    async fn each_draft_can_be_undone_in_turn() {
        let store = store().await;
        let id = problem(&store).await;
        let blank = seen(&store, &id).await;
        write(&store, &id, "", drafted("Slow", "Cache")).await;
        let first = seen(&store, &id).await;
        assert_eq!(first, ("Slow".into(), "What happens\nSlow".into(), "high".into(), vec!["Cache".into()]));

        write(&store, &id, "Us", drafted("Slower", "Split")).await;
        assert_eq!(seen(&store, &id).await.0, "Slower");
        assert_eq!(seen(&store, &id).await.3, ["Split"], "ideas nobody touched are replaced");

        store.undo_draft(&id, "bob").await.unwrap();
        assert_eq!(seen(&store, &id).await, first);
        let back = draft(&store, &id).await;
        assert_eq!((back.questions.len(), back.undoable), (1, true), "its questions can be answered another way");
        store.undo_draft(&id, "bob").await.unwrap();
        assert_eq!(seen(&store, &id).await, blank);
        assert_eq!(store.draft(&id).await.unwrap(), None);
        assert_eq!(code(store.undo_draft(&id, "bob").await), "draft_changed");
    }

    #[tokio::test]
    async fn undoing_never_erases_the_work_of_a_person() {
        let store = store().await;
        for touch in 0..3 {
            let id = problem(&store).await;
            write(&store, &id, "", drafted("Slow", "Cache")).await;
            store.set_favorite(&id, "ana", true).await.unwrap();
            assert!(draft(&store, &id).await.undoable, "a star changes nothing of the page");
            let idea = store.problem(&id, "ana").await.unwrap().solutions.remove(0).id;
            let body = BodyUpdate { body: Value::Null, body_text: String::new(), body_version: 1 };
            let title = ProblemPatch { title: Some("Mine".into()), ..Default::default() };
            let vote = VoteInput { value: Some(VoteValue::Approve), comment: None };
            match touch {
                0 => drop(store.save_body(&id, body).await.unwrap()),
                1 => drop(store.patch_problem(&id, "bob", title).await.unwrap()),
                _ => store.vote(&idea, "bob", vote).await.unwrap(),
            }
            assert!(!draft(&store, &id).await.undoable);
            assert_eq!(code(store.undo_draft(&id, "ana").await), "draft_changed");
        }
    }

    #[tokio::test]
    async fn what_people_write_meanwhile_stays() {
        let store = store().await;
        let id = problem(&store).await;
        store.start_draft(&id, "ana", &ask("")).await.unwrap();
        assert!(store.problems("bob").await.unwrap()[0].busy);
        let body = BodyUpdate { body: json!({ "type": "doc" }), body_text: "By hand".into(), body_version: 0 };
        store.save_body(&id, body).await.unwrap();
        let patch = ProblemPatch { title: Some("Mine".into()), priority: Some("low".into()), ..Default::default() };
        store.patch_problem(&id, "bob", patch).await.unwrap();
        store.finish_draft(&id, drafted("Slow", "Cache")).await.unwrap();
        assert_eq!(seen(&store, &id).await, ("Mine".into(), "By hand".into(), "low".into(), vec!["Cache".into()]));
        let end = draft(&store, &id).await;
        assert_eq!((end.status, end.title.as_str(), end.undoable), (DraftStatus::Done, "Slow", false));
        assert!(end.text.contains("What happens"), "the app offers to add it");
        store.dismiss_draft(&id).await.unwrap();
        assert_eq!(store.draft(&id).await.unwrap(), None);
    }

    #[tokio::test]
    async fn what_people_chose_before_stays_too() {
        let store = store().await;
        let patch = ProblemPatch { title: Some("Mine".into()), tags: Some(vec!["ops".into()]), ..Default::default() };
        let id = store.create_problem("ana", patch).await.unwrap().summary.id;
        assert_eq!(store.start_draft(&id, "ana", &ask("")).await.unwrap().title, "Mine");
        store.finish_draft(&id, drafted("Slow", "Cache")).await.unwrap();
        let summary = store.problem(&id, "ana").await.unwrap().summary;
        assert_eq!((summary.title.as_str(), summary.tags), ("Mine", vec!["ops".to_owned()]));
        assert_eq!((summary.icon.as_str(), summary.priority.as_str()), ("🐢", "high"));
    }

    #[tokio::test]
    async fn a_draft_is_refused_when_it_would_take_the_place_of_something() {
        let store = store().await;
        let id = problem(&store).await;
        let start = async |ask: NewDraft| code(store.start_draft(&id, "ana", &ask).await);
        assert_eq!(start(NewDraft { prompt: " ".into(), ..ask("") }).await, "draft_prompt_missing");
        assert_eq!(start(NewDraft { prompt: "x".repeat(MAX_REQUEST + 1), ..ask("") }).await, "text_too_long");
        store.start_draft(&id, "ana", &ask("")).await.unwrap();
        assert_eq!(start(ask("")).await, "draft_running");
        store.finish_draft(&id, drafted("Slow", "Cache")).await.unwrap();
        assert_eq!(start(ask(" ")).await, "page_not_empty");
        store.archive_problem(&id, &user("ana", Role::Member)).await.unwrap();
        assert_eq!(start(ask("Us")).await, "problem_archived");
        assert_eq!(code(store.undo_draft(&id, "ana").await), "problem_archived");
    }

    #[tokio::test]
    async fn an_improvement_that_fails_gives_the_questions_back() {
        let store = store().await;
        let id = problem(&store).await;
        write(&store, &id, "", drafted("Slow", "Cache")).await;
        let page = seen(&store, &id).await;
        let fail = DraftChange { status: Some(DraftStatus::Error), ..Default::default() };
        for _ in 0..2 {
            let writing =
                store.start_draft(&id, "ana", &NewDraft { prompt: String::new(), ..ask("Us") }).await.unwrap();
            assert_eq!((writing.questions.len(), writing.prompt.as_str()), (0, "Deploys are slow"));
            assert!(store.change_draft(&id, fail.clone()).await.unwrap());
            assert_eq!(draft(&store, &id).await.questions.len(), 1);
        }
        assert!(!store.change_draft(&id, fail).await.unwrap(), "it is over");
        store.start_draft(&id, "ana", &ask("Us")).await.unwrap();
        let some = DraftChange { text: Some("## Half".into()), ..Default::default() };
        store.change_draft(&id, some).await.unwrap();
        store.write(|tx, _| fail_interrupted(tx)).await.unwrap();
        let cut = draft(&store, &id).await;
        assert_eq!(
            (cut.error.unwrap().code.as_str(), cut.text.as_str(), cut.questions.len()),
            ("server_restarted", "", 1)
        );
        store.dismiss_draft(&id).await.unwrap();
        let back = draft(&store, &id).await;
        assert_eq!((back.status, back.questions.len(), back.undoable), (DraftStatus::Done, 1, true));
        assert_eq!(seen(&store, &id).await, page);
        store.dismiss_draft(&id).await.unwrap();
        let skipped = draft(&store, &id).await;
        assert_eq!((skipped.questions.len(), skipped.undoable), (0, true), "skipping keeps what undoes the page");
    }

    #[tokio::test]
    async fn a_priority_deleted_meanwhile_does_not_lose_the_page() {
        let store = store().await;
        let id = problem(&store).await;
        store.start_draft(&id, "ana", &ask("")).await.unwrap();
        store.delete_priority("high", None).await.unwrap();
        store.finish_draft(&id, drafted("Deploys", "Cache")).await.unwrap();
        let (title, _, priority, _) = seen(&store, &id).await;
        assert_eq!((title.as_str(), priority.as_str()), ("Deploys", "medium"));
    }
}
