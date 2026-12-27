use agora_types::*;
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::{Error, Result, Store, messages, new_id, now, problems, row, solutions};

pub struct NewDebate {
    pub problem_id: String,
    pub message_id: String,
    pub question: String,
    pub agent_ids: Vec<String>,
    pub skipped: Vec<SkippedAgent>,
    pub rounds: u8,
    pub synthesizer: Option<String>,
    pub started_by: String,
}

#[derive(Default)]
pub struct DebateChange {
    pub round: Option<u8>,
    pub status: Option<DebateStatus>,
    pub synthesizer: Option<String>,
    pub consensus: Option<Consensus>,
    pub error: Option<Note>,
}

impl Store {
    /// Creates the debate and links it to its card, already inserted.
    pub async fn create_debate(&self, debate: NewDebate) -> Result<Debate> {
        self.write(move |tx, events| {
            let id = new_id();
            tx.execute(
                "INSERT INTO debates (id, problem_id, message_id, question, agent_ids, skipped, rounds, round, status, synthesizer, started_by, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'running', ?, ?, ?)",
                params![
                    id,
                    debate.problem_id,
                    debate.message_id,
                    debate.question,
                    row::to_json(&debate.agent_ids),
                    row::to_json(&debate.skipped),
                    debate.rounds,
                    debate.synthesizer,
                    debate.started_by,
                    now()
                ],
            )?;
            tx.execute("UPDATE messages SET debate_id = ? WHERE id = ?", [&id, &debate.message_id])?;
            messages::announce(tx, &debate.message_id, events)?;
            require(tx, &id)
        })
        .await
    }

    pub async fn debate(&self, id: &str) -> Result<Option<Debate>> {
        let id = id.to_owned();
        self.read(move |tx| Ok(find(tx, &id)?)).await
    }

    /// Broadcasts the card. A final status sets `ended_at`.
    pub async fn change_debate(&self, id: &str, change: DebateChange) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let over = change.status.is_some_and(|s| !matches!(s, DebateStatus::Running | DebateStatus::Synthesizing));
            let card: Option<String> = tx
                .query_row(
                    "UPDATE debates SET round = coalesce(?, round), status = coalesce(?, status), synthesizer = coalesce(?, synthesizer),
                       consensus = coalesce(?, consensus), error = coalesce(?, error), ended_at = coalesce(?, ended_at)
                     WHERE id = ? RETURNING message_id",
                    params![
                        change.round,
                        change.status.map(DebateStatus::as_str),
                        change.synthesizer,
                        change.consensus.as_ref().map(row::to_json),
                        change.error.as_ref().map(row::to_json),
                        over.then(now),
                        id
                    ],
                    |r| r.get(0),
                )
                .optional()?;
            card.map_or(Ok(()), |card| messages::announce(tx, &card, events))
        })
        .await
    }

    /// How many other debates of the same problem are still running, and whether one that overlapped this one reached a
    /// consensus.
    pub async fn sibling_debates(&self, debate_id: &str) -> Result<(usize, bool)> {
        let debate_id = debate_id.to_owned();
        self.read(move |tx| {
            Ok(tx.query_row(
                "SELECT count(*) FILTER (WHERE d.status IN ('running', 'synthesizing')),
                   count(*) FILTER (WHERE d.status = 'done' AND d.ended_at >= this.created_at) > 0
                 FROM debates this JOIN debates d ON d.problem_id = this.problem_id AND d.id != this.id WHERE this.id = ?",
                [debate_id],
                |r| Ok((r.get::<_, u32>(0)? as usize, r.get(1)?)),
            )?)
        })
        .await
    }

    /// Adds a proposal to the page with the agents' votes. Adopting twice returns the same solution.
    ///
    /// The agents sign it together: the clerk only wrote it down, and may have voted against. The votes say who is for.
    pub async fn adopt_proposal(&self, debate_id: &str, index: usize) -> Result<Solution> {
        let debate_id = debate_id.to_owned();
        self.write(move |tx, events| {
            let mut debate = require(tx, &debate_id)?;
            messages::require_message(tx, &debate.message_id)?;
            let consensus = debate
                .consensus
                .as_mut()
                .filter(|_| debate.status == DebateStatus::Done)
                .ok_or_else(|| Error::conflict("debate_no_consensus"))?;
            let proposal = consensus.proposals.get_mut(index).ok_or_else(|| Error::not_found("proposal_not_found"))?;
            if let Some(id) = &proposal.adopted_id
                && tx.prepare_cached("SELECT 1 FROM solutions WHERE id = ?")?.exists([id])?
            {
                return solutions::load(tx, id);
            }

            // Something was given up, but a debate that ends in a disagreement has not found a compromise.
            let status = if proposal.compromise.trim().is_empty() || consensus.outcome == Outcome::Disagreement {
                SolutionStatus::Proposed
            } else {
                SolutionStatus::Compromise
            };
            let id = insert_solution(tx, &debate.problem_id, &debate.id, status, proposal)?;
            proposal.adopted_id = Some(id.clone());
            tx.execute("UPDATE debates SET consensus = ? WHERE id = ?", [row::to_json(consensus), debate.id])?;
            messages::announce(tx, &debate.message_id, events)?;
            problems::touch(tx, events, &debate.problem_id)?;
            solutions::load(tx, &id)
        })
        .await
    }
}

fn insert_solution(
    db: &Connection,
    problem_id: &str,
    debate_id: &str,
    status: SolutionStatus,
    proposal: &Proposal,
) -> Result<String> {
    let id = new_id();
    let now = now();
    db.execute(
        "INSERT INTO solutions (id, problem_id, title, summary, pros, cons, compromise, status, author_kind, author_id, debate_id, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'agent', ?9, ?10,
           (SELECT coalesce(max(position), -1) + 1 FROM solutions WHERE problem_id = ?2), ?11, ?11)",
        params![
            id,
            problem_id,
            proposal.title,
            proposal.summary,
            row::to_json(&proposal.pros),
            row::to_json(&proposal.cons),
            proposal.compromise,
            status.as_str(),
            ALL_AGENTS,
            debate_id,
            now
        ],
    )?;
    let mut vote = db.prepare_cached(
        "INSERT INTO votes (solution_id, voter_kind, voter_id, value, comment, created_at) VALUES (?, 'agent', ?, ?, ?, ?)
         ON CONFLICT DO NOTHING",
    )?;
    for v in &proposal.votes {
        vote.execute(params![id, v.agent_id, v.value.as_str(), v.comment, now])?;
    }
    Ok(id)
}

pub(crate) fn find(db: &Connection, id: &str) -> rusqlite::Result<Option<Debate>> {
    db.prepare_cached("SELECT * FROM debates WHERE id = ?")?.query_row([id], read).optional()
}

fn require(db: &Connection, id: &str) -> Result<Debate> {
    find(db, id)?.ok_or_else(|| Error::not_found("debate_not_found"))
}

fn read(row: &Row<'_>) -> rusqlite::Result<Debate> {
    Ok(Debate {
        id: row.get("id")?,
        problem_id: row.get("problem_id")?,
        message_id: row.get("message_id")?,
        question: row.get("question")?,
        agent_ids: row::json(row, "agent_ids")?,
        skipped: row::json(row, "skipped")?,
        rounds: row.get("rounds")?,
        round: row.get("round")?,
        status: row::text(row, "status")?,
        synthesizer: row.get("synthesizer")?,
        consensus: row::json(row, "consensus")?,
        error: row::json(row, "error")?,
        started_by: row.get("started_by")?,
        created_at: row.get("created_at")?,
        ended_at: row.get("ended_at")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::messages::tests::{by_agent, drain, say, sql, store};

    async fn start(store: &Store) -> Debate {
        let card = store.insert_message(by_agent(MessageKind::Debate, MessageStatus::Streaming)).await.unwrap();
        let debate = NewDebate {
            problem_id: "p".into(),
            message_id: card.id,
            question: "So?".into(),
            agent_ids: vec!["claude".into(), "codex".into()],
            skipped: vec![SkippedAgent { agent_id: "gemini".into(), reason: Note::new("agent_limited") }],
            rounds: 2,
            synthesizer: Some("claude".into()),
            started_by: "ana".into(),
        };
        store.create_debate(debate).await.unwrap()
    }

    fn agreed() -> DebateChange {
        let proposal = Proposal {
            title: "Pilot".into(),
            summary: "One month".into(),
            pros: vec!["Fast".into()],
            cons: vec![],
            compromise: "One client only".into(),
            votes: vec![AgentVote {
                agent_id: "codex".into(),
                value: VoteValue::Reserve,
                comment: "Measure it".into(),
            }],
            adopted_id: None,
        };
        let consensus = Consensus {
            outcome: Outcome::Compromise,
            headline: "Yes".into(),
            text: "Yes".into(),
            disagreements: vec![],
            proposals: vec![proposal],
        };
        DebateChange { status: Some(DebateStatus::Done), consensus: Some(consensus), ..Default::default() }
    }

    #[tokio::test]
    async fn the_card_follows_its_debate() {
        let store = store().await;
        let mut events = store.events();
        let debate = start(&store).await;
        assert_eq!((debate.round, debate.status, debate.skipped.len()), (1, DebateStatus::Running, 1));
        let shown = |event: Option<Event>| match event {
            Some(Event::Message { message }) => message.debate,
            _ => None,
        };
        assert_eq!(shown(drain(&mut events).pop()), Some(debate.clone()));

        store.change_debate(&debate.id, DebateChange { round: Some(2), ..Default::default() }).await.unwrap();
        let second = shown(drain(&mut events).pop()).unwrap();
        assert_eq!((second.round, second.status, second.ended_at), (2, DebateStatus::Running, None));

        store.change_debate(&debate.id, agreed()).await.unwrap();
        let done = shown(drain(&mut events).pop()).unwrap();
        assert_eq!((done.round, done.status), (2, DebateStatus::Done));
        assert!(done.ended_at.is_some() && done.consensus.is_some());
    }

    #[tokio::test]
    async fn siblings_are_the_other_debates_of_the_problem() {
        let store = store().await;
        let (one, two) = (start(&store).await.id, start(&store).await.id);
        assert_eq!(store.sibling_debates(&one).await.unwrap(), (1, false));
        store.change_debate(&two, agreed()).await.unwrap();
        assert_eq!(store.sibling_debates(&one).await.unwrap(), (0, true));
        assert_eq!(store.sibling_debates(&two).await.unwrap(), (1, false), "its own consensus does not count");
        sql(&store, "UPDATE debates SET ended_at = 1 WHERE status = 'done'").await;
        assert_eq!(store.sibling_debates(&one).await.unwrap(), (0, false), "it ended before the other began");
    }

    #[tokio::test]
    async fn a_deleted_card_takes_its_debate_with_it() {
        let store = store().await;
        let debate = start(&store).await;
        store.change_debate(&debate.id, agreed()).await.unwrap();
        // Something in its thread: the card stays, as a deleted message.
        say(&store, "ana", "Noted", Some(&debate.message_id)).await;
        let mut events = store.events();
        let ana = store.user("ana").await.unwrap().unwrap();
        store.delete_message(&debate.message_id, &ana).await.unwrap();

        let card = store.messages("p", None, 60).await.unwrap().remove(0);
        assert_eq!((card.deleted, &card.debate), (true, &None));
        assert!(drain(&mut events).contains(&Event::Message { message: card.into() }));
        let refused = store.adopt_proposal(&debate.id, 0).await.unwrap_err();
        assert_eq!(refused.note.code, "message_not_found");
    }

    #[tokio::test]
    async fn a_disagreement_gives_no_compromise() {
        let store = store().await;
        let debate = start(&store).await.id;
        let mut split = agreed();
        split.consensus.as_mut().unwrap().outcome = Outcome::Disagreement;
        store.change_debate(&debate, split).await.unwrap();
        let solution = store.adopt_proposal(&debate, 0).await.unwrap();
        assert_eq!((solution.status, solution.compromise.as_str()), (SolutionStatus::Proposed, "One client only"));
    }

    #[tokio::test]
    async fn a_proposal_is_adopted_once() {
        let store = store().await;
        let debate = start(&store).await.id;
        let code = async |index| store.adopt_proposal(&debate, index).await.unwrap_err().note.code;
        assert_eq!(code(0).await, "debate_no_consensus");
        store.change_debate(&debate, agreed()).await.unwrap();
        assert_eq!(code(4).await, "proposal_not_found");

        let mut events = store.events();
        let first = store.adopt_proposal(&debate, 0).await.unwrap();
        assert_eq!((first.author_id.as_str(), first.status), (ALL_AGENTS, SolutionStatus::Compromise));
        assert_eq!((first.votes[0].voter_id.as_str(), first.votes[0].value), ("codex", VoteValue::Reserve));
        assert!(drain(&mut events).contains(&Event::Problem { id: "p".into() }));
        let adopted = store.debate(&debate).await.unwrap().unwrap().consensus.unwrap().proposals.remove(0).adopted_id;
        assert_eq!(adopted.as_ref(), Some(&first.id));

        assert_eq!(store.adopt_proposal(&debate, 0).await.unwrap().id, first.id);
        assert_eq!(drain(&mut events), []);
        sql(&store, "DELETE FROM solutions").await;
        assert_ne!(store.adopt_proposal(&debate, 0).await.unwrap().id, first.id);
    }
}
