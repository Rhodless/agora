use agora_types::*;
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::text::limited;
use crate::{Error, Result, Store, debates, messages, new_id, now, problems, row};

const MAX_POINTS: usize = 30;

impl Store {
    /// Choosing a solution decides the problem.
    pub async fn create_solution(&self, problem_id: &str, author: Actor, input: SolutionPatch) -> Result<Solution> {
        let problem = problem_id.to_owned();
        self.write(move |tx, events| {
            problems::require(tx, &problem)?;
            add(tx, events, &problem, &author, &input)
        })
        .await
    }

    pub async fn patch_solution(&self, id: &str, patch: SolutionPatch) -> Result<Solution> {
        let id = id.to_owned();
        self.write(move |tx, events| change(tx, events, &id, &patch)).await
    }

    pub async fn delete_solution(&self, id: &str, user: &User) -> Result<()> {
        let (id, user) = (id.to_owned(), user.clone());
        self.write(move |tx, events| {
            let solution = load(tx, &id)?;
            let theirs = solution.author_kind == ActorKind::User && solution.author_id != user.id;
            if theirs && user.role != Role::Admin {
                return Err(Error::forbidden("delete_solution_forbidden"));
            }
            tx.execute("DELETE FROM solutions WHERE id = ?", [&id])?;
            renumber(tx, &solution.problem_id, None)?;
            sync_decision(tx, &solution.problem_id, solution.status, SolutionStatus::Rejected)?;
            if let Some(debate) = &solution.debate_id {
                offer_again(tx, events, debate, &id)?;
            }
            problems::touch(tx, events, &solution.problem_id)
        })
        .await
    }

    pub async fn vote(&self, solution_id: &str, user_id: &str, vote: VoteInput) -> Result<()> {
        let (id, user) = (solution_id.to_owned(), user_id.to_owned());
        self.write(move |tx, events| {
            let problem = load(tx, &id)?.problem_id;
            cast(tx, &id, &user, &vote)?;
            problems::touch(tx, events, &problem)
        })
        .await
    }
}

/// Solutions of a problem in the order of the page, with their votes.
pub(crate) fn list(db: &Connection, problem_id: &str) -> Result<Vec<Solution>> {
    let mut query = db.prepare_cached("SELECT * FROM solutions WHERE problem_id = ? ORDER BY position, created_at")?;
    let solutions = query.query_map([problem_id], read)?.collect::<rusqlite::Result<Vec<_>>>()?;
    solutions.into_iter().map(|solution| with_votes(db, solution)).collect()
}

/// A solution people can still act on: those of an archived problem are read-only.
pub(crate) fn load(db: &Connection, id: &str) -> Result<Solution> {
    let found = db.prepare_cached("SELECT * FROM solutions WHERE id = ?")?.query_row([id], read).optional()?;
    let solution = found.ok_or_else(|| Error::not_found("solution_not_found"))?;
    problems::require(db, &solution.problem_id)?;
    with_votes(db, solution)
}

fn read(row: &Row<'_>) -> rusqlite::Result<Solution> {
    Ok(Solution {
        id: row.get("id")?,
        problem_id: row.get("problem_id")?,
        title: row.get("title")?,
        summary: row.get("summary")?,
        pros: row::json(row, "pros")?,
        cons: row::json(row, "cons")?,
        compromise: row.get("compromise")?,
        status: row::text(row, "status")?,
        author_kind: row::text(row, "author_kind")?,
        author_id: row.get("author_id")?,
        debate_id: row.get("debate_id")?,
        position: row.get("position")?,
        votes: Vec::new(),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn with_votes(db: &Connection, solution: Solution) -> Result<Solution> {
    let mut query = db.prepare_cached("SELECT * FROM votes WHERE solution_id = ? ORDER BY created_at")?;
    let votes = query.query_map([&solution.id], |row| {
        Ok(Vote {
            voter_kind: row::text(row, "voter_kind")?,
            voter_id: row.get("voter_id")?,
            value: row::text(row, "value")?,
            comment: row.get("comment")?,
            created_at: row.get("created_at")?,
        })
    })?;
    Ok(Solution { votes: votes.collect::<rusqlite::Result<_>>()?, ..solution })
}

/// Adds a solution at the end of the page.
pub(crate) fn add(
    db: &Connection,
    events: &mut Vec<Event>,
    problem_id: &str,
    author: &Actor,
    input: &SolutionPatch,
) -> Result<Solution> {
    let id = insert_blank(db, problem_id, author)?;
    change(db, events, &id, input)
}

/// Adds an empty solution at the end of the page and returns its id.
fn insert_blank(db: &Connection, problem_id: &str, author: &Actor) -> Result<String> {
    let id = new_id();
    db.execute(
        "INSERT INTO solutions
           (id, problem_id, title, summary, pros, cons, compromise, status, author_kind, author_id, position, created_at, updated_at)
         SELECT ?1, ?2, '', '', '[]', '[]', '', ?3, ?4, ?5, coalesce(max(position), -1) + 1, ?6, ?6
         FROM solutions WHERE problem_id = ?2",
        params![id, problem_id, SolutionStatus::Proposed.as_str(), author.kind.as_str(), author.id, now()],
    )?;
    Ok(id)
}

fn change(db: &Connection, events: &mut Vec<Event>, id: &str, patch: &SolutionPatch) -> Result<Solution> {
    let before = load(db, id)?;
    let next = apply(&before, patch)?;
    if let Some(seen) = &patch.seen {
        problems::refuse_stale(&before, &next, seen)?;
    }
    db.execute(
        "UPDATE solutions SET title = ?, summary = ?, pros = ?, cons = ?, compromise = ?, status = ?, updated_at = ? WHERE id = ?",
        params![
            next.title,
            next.summary,
            row::to_json(&next.pros),
            row::to_json(&next.cons),
            next.compromise,
            next.status.as_str(),
            now(),
            id
        ],
    )?;
    if let Some(position) = patch.position {
        renumber(db, &before.problem_id, Some((id, position)))?;
    }
    sync_decision(db, &before.problem_id, before.status, next.status)?;
    problems::touch(db, events, &before.problem_id)?;
    load(db, id)
}

/// The solution once patched, or what is wrong with the patch. Its position depends on the others: see [`renumber`].
fn apply(before: &Solution, patch: &SolutionPatch) -> Result<Solution> {
    let mut next = before.clone();
    if let Some(title) = &patch.title {
        next.title = limited(title.trim(), 300, "title_too_long")?;
    }
    if next.title.is_empty() {
        return Err(Error::invalid("solution_title_missing"));
    }
    if let Some(summary) = &patch.summary {
        next.summary = limited(summary, 20_000, "text_too_long")?;
    }
    if let Some(compromise) = &patch.compromise {
        next.compromise = limited(compromise, 5000, "text_too_long")?;
    }
    if let Some(pros) = &patch.pros {
        next.pros = points(pros)?;
    }
    if let Some(cons) = &patch.cons {
        next.cons = points(cons)?;
    }
    next.status = patch.status.unwrap_or(next.status);
    Ok(next)
}

/// Deletes some solutions and puts back others, deleted earlier. Those nobody voted on: votes are not put back.
pub(crate) fn swap(db: &Connection, problem_id: &str, out: &[Solution], back: &[Solution]) -> Result<()> {
    for solution in out {
        db.execute("DELETE FROM solutions WHERE id = ?", [&solution.id])?;
    }
    for s in back {
        db.execute(
            "INSERT INTO solutions
               (id, problem_id, title, summary, pros, cons, compromise, status, author_kind, author_id, debate_id, position, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                s.id,
                problem_id,
                s.title,
                s.summary,
                row::to_json(&s.pros),
                row::to_json(&s.cons),
                s.compromise,
                s.status.as_str(),
                s.author_kind.as_str(),
                s.author_id,
                s.debate_id,
                s.position,
                s.created_at,
                s.updated_at
            ],
        )?;
    }
    renumber(db, problem_id, None)
}

/// Lines of a list of pros or cons, trimmed, without the blank ones.
fn points(lines: &[String]) -> Result<Vec<String>> {
    if lines.len() > MAX_POINTS {
        return Err(Error::invalid("too_many_points").with("max", MAX_POINTS));
    }
    let lines = lines.iter().map(|line| line.trim()).filter(|line| !line.is_empty());
    lines.map(|line| limited(line, 1000, "text_too_long")).collect()
}

/// Numbers the solutions from 0 without gaps, after moving one of them to a given position.
fn renumber(db: &Connection, problem_id: &str, moved: Option<(&str, u32)>) -> Result<()> {
    let mut query = db.prepare_cached("SELECT id FROM solutions WHERE problem_id = ? ORDER BY position, created_at")?;
    let mut ids = query.query_map([problem_id], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
    if let Some((id, position)) = moved {
        ids.retain(|other| other != id);
        ids.insert(ids.len().min(position as usize), id.to_owned());
    }
    let mut update = db.prepare_cached("UPDATE solutions SET position = ? WHERE id = ?")?;
    for (position, id) in (0u32..).zip(&ids) {
        update.execute(params![position, id])?;
    }
    Ok(())
}

/// A chosen solution decides the problem; when none is left, it is to decide again.
fn sync_decision(db: &Connection, problem_id: &str, before: SolutionStatus, after: SolutionStatus) -> Result<()> {
    use StatusKind::*;
    match (before == SolutionStatus::Chosen, after == SolutionStatus::Chosen) {
        (false, true) => problems::shift_status(db, problem_id, &[Open, Debating, ToDecide, Dropped], Decided)?,
        (true, false) if !has_chosen(db, problem_id)? => problems::shift_status(db, problem_id, &[Decided], ToDecide)?,
        _ => false,
    };
    Ok(())
}

fn has_chosen(db: &Connection, problem_id: &str) -> Result<bool> {
    let mut query = db.prepare_cached("SELECT 1 FROM solutions WHERE problem_id = ? AND status = 'chosen'")?;
    Ok(query.exists([problem_id])?)
}

/// Lets the debate that proposed a deleted solution propose it again.
fn offer_again(db: &Connection, events: &mut Vec<Event>, debate_id: &str, solution_id: &str) -> Result<()> {
    let Some(debate) = debates::find(db, debate_id)? else { return Ok(()) };
    let Some(mut consensus) = debate.consensus else { return Ok(()) };
    for proposal in &mut consensus.proposals {
        proposal.adopted_id.take_if(|adopted| adopted == solution_id);
    }
    db.execute("UPDATE debates SET consensus = ? WHERE id = ?", [&row::to_json(&consensus), debate_id])?;
    messages::announce(db, &debate.message_id, events)
}

fn cast(db: &Connection, solution_id: &str, user_id: &str, vote: &VoteInput) -> Result<()> {
    let voter = ActorKind::User.as_str();
    let Some(value) = vote.value else {
        db.execute(
            "DELETE FROM votes WHERE solution_id = ? AND voter_kind = ? AND voter_id = ?",
            [solution_id, voter, user_id],
        )?;
        return Ok(());
    };
    let comment = vote.comment.as_deref().map(|c| limited(c.trim(), 1000, "text_too_long")).transpose()?;
    // A comment explains one vote: it stays when the same vote is cast again, not when people change their mind.
    db.execute(
        "INSERT INTO votes (solution_id, voter_kind, voter_id, value, comment, created_at)
         VALUES (?1, ?2, ?3, ?4, coalesce(?5, ''), ?6)
         ON CONFLICT DO UPDATE SET value = excluded.value, created_at = excluded.created_at,
           comment = coalesce(?5, iif(value = excluded.value, comment, ''))",
        params![solution_id, voter, user_id, value.as_str(), comment, now()],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde_json::json;

    use super::*;
    use crate::problems::tests::{problem, store, user};
    use crate::{DebateChange, MessageDraft, NewDebate};

    fn titled(title: &str) -> SolutionPatch {
        SolutionPatch { title: Some(title.to_owned()), ..Default::default() }
    }

    fn status(status: SolutionStatus) -> SolutionPatch {
        SolutionPatch { status: Some(status), ..Default::default() }
    }

    async fn add(store: &Store, problem: &str, title: &str) -> Solution {
        let ana = Actor { kind: ActorKind::User, id: "ana".to_owned() };
        store.create_solution(problem, ana, titled(title)).await.unwrap()
    }

    #[tokio::test]
    async fn solutions_keep_an_order_without_gaps() {
        let store = store().await;
        let id = problem(&store).await;
        let [a, _, c] = [add(&store, &id, "A").await, add(&store, &id, "B").await, add(&store, &id, "C").await];
        let order = async || {
            let solutions = store.problem(&id, "ana").await.unwrap().solutions;
            solutions.into_iter().map(|s| (s.position, s.title)).collect::<Vec<_>>()
        };
        let place = |position| SolutionPatch { position: Some(position), ..Default::default() };
        store.patch_solution(&c.id, place(0)).await.unwrap();
        assert_eq!(order().await, [(0, "C".to_owned()), (1, "A".to_owned()), (2, "B".to_owned())]);
        store.patch_solution(&c.id, place(99)).await.unwrap();
        store.delete_solution(&a.id, &user("ana", Role::Member)).await.unwrap();
        assert_eq!(order().await, [(0, "B".to_owned()), (1, "C".to_owned())]);
        assert_eq!(add(&store, &id, "D").await.position, 2);
    }

    #[tokio::test]
    async fn choosing_decides_and_removing_the_last_choice_reopens() {
        let store = store().await;
        let id = problem(&store).await;
        let [a, b] = [add(&store, &id, "A").await, add(&store, &id, "B").await];
        let decision = async || {
            let problem = store.problem(&id, "ana").await.unwrap();
            (problem.summary.status, problem.decided_at.is_some())
        };
        store.patch_solution(&a.id, status(SolutionStatus::Chosen)).await.unwrap();
        store.patch_solution(&b.id, status(SolutionStatus::Chosen)).await.unwrap();
        assert_eq!(decision().await, ("decided".to_owned(), true));
        store.patch_solution(&a.id, status(SolutionStatus::Rejected)).await.unwrap();
        assert_eq!(decision().await, ("decided".to_owned(), true));

        let refused = store.delete_solution(&b.id, &user("bob", Role::Member)).await.unwrap_err();
        assert_eq!(refused.note.code, "delete_solution_forbidden");
        store.delete_solution(&b.id, &user("eve", Role::Admin)).await.unwrap();
        assert_eq!(decision().await, ("to_decide".to_owned(), false));
    }

    #[tokio::test]
    async fn only_the_text_changed_by_someone_else_is_protected() {
        let store = store().await;
        let id = problem(&store).await;
        let first = add(&store, &id, "A").await;
        let seen: BTreeMap<_, _> = serde_json::from_value(json!(first)).unwrap();
        let send =
            |patch: SolutionPatch| store.patch_solution(&first.id, SolutionPatch { seen: Some(seen.clone()), ..patch });
        let pros =
            |line: &str| SolutionPatch { pros: Some(vec![line.to_owned(), " ".to_owned()]), ..Default::default() };
        assert_eq!(send(pros("two")).await.unwrap().pros, ["two"]);
        assert_eq!(send(pros("three")).await.unwrap_err().note.code, "text_changed");
        assert_eq!(send(titled("B")).await.unwrap().title, "B");
        assert_eq!(send(titled(" ")).await.unwrap_err().note.code, "solution_title_missing");
    }

    #[tokio::test]
    async fn a_comment_does_not_follow_a_change_of_mind() {
        let store = store().await;
        let id = problem(&store).await;
        let solution = add(&store, &id, "A").await;
        let vote = async |value, comment: Option<&str>| {
            let input = VoteInput { value, comment: comment.map(str::to_owned) };
            store.vote(&solution.id, "bob", input).await.unwrap();
            let votes = store.problem(&id, "ana").await.unwrap().solutions.remove(0).votes;
            votes.into_iter().map(|v| (v.value, v.comment)).collect::<Vec<_>>()
        };
        let reject = Some(VoteValue::Reject);
        assert_eq!(vote(reject, Some(" Too dear ")).await, [(VoteValue::Reject, "Too dear".to_owned())]);
        assert_eq!(vote(reject, None).await, [(VoteValue::Reject, "Too dear".to_owned())]);
        assert_eq!(vote(Some(VoteValue::Approve), None).await, [(VoteValue::Approve, String::new())]);
        assert_eq!(vote(None, None).await, []);
    }

    #[tokio::test]
    async fn the_solutions_of_an_archived_problem_are_read_only() {
        let store = store().await;
        let id = problem(&store).await;
        let solution = add(&store, &id, "A").await;
        store.archive_problem(&id, &user("ana", Role::Member)).await.unwrap();
        let refused = store.patch_solution(&solution.id, titled("B")).await.unwrap_err();
        assert_eq!(refused.note.code, "problem_archived");
        assert_eq!(store.patch_solution("nowhere", titled("B")).await.unwrap_err().note.code, "solution_not_found");
        let ana = Actor { kind: ActorKind::User, id: "ana".to_owned() };
        let refused = store.create_solution(&id, ana, titled("B")).await.unwrap_err();
        assert_eq!(refused.note.code, "problem_archived");
        assert_eq!(store.problem(&id, "ana").await.unwrap().solutions, [solution]);
    }

    #[tokio::test]
    async fn a_debate_offers_again_a_solution_that_was_deleted() {
        let store = store().await;
        let id = problem(&store).await;
        let author = Actor { kind: ActorKind::Agent, id: ALL_AGENTS.to_owned() };
        let draft = MessageDraft::new(&id, author, MessageKind::Debate, MessageStatus::Done);
        let debate = NewDebate {
            problem_id: id,
            message_id: store.insert_message(draft).await.unwrap().id,
            question: "So?".to_owned(),
            agent_ids: vec![],
            skipped: vec![],
            rounds: 1,
            synthesizer: None,
            started_by: "ana".to_owned(),
        };
        let debate = store.create_debate(debate).await.unwrap().id;
        let consensus = json!({
            "outcome": "agreement", "headline": "", "text": "", "disagreements": [],
            "proposals": [{ "title": "Pilot", "summary": "", "pros": [], "cons": [], "compromise": "", "votes": [] }],
        });
        let consensus = serde_json::from_value(consensus).unwrap();
        let done = DebateChange { status: Some(DebateStatus::Done), consensus, ..Default::default() };
        store.change_debate(&debate, done).await.unwrap();
        let adopted = async || {
            let consensus = store.debate(&debate).await.unwrap().unwrap().consensus.unwrap();
            consensus.proposals[0].adopted_id.clone()
        };

        let solution = store.adopt_proposal(&debate, 0).await.unwrap().id;
        assert_eq!(adopted().await.as_ref(), Some(&solution));
        let mut events = store.events();
        store.delete_solution(&solution, &user("bob", Role::Member)).await.expect("anyone may delete an agent's");
        assert_eq!(adopted().await, None);
        assert!(matches!(events.try_recv(), Ok(Event::Message { .. })), "the card is broadcast");
    }
}
