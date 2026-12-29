use agora_types::*;
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::questions::{self, MAX_TEXT};
use crate::text::limited;
use crate::{Error, Result, Store, new_id, now, row};

pub struct NewDebate {
    /// Chosen by the caller, who can then be ready for it before anybody hears of it.
    pub id: String,
    pub question_id: String,
    /// What the person added. Empty for the first one.
    pub text: String,
    /// The person who starts it. `None` where nobody signs in.
    pub asked_by: Option<String>,
    pub agent_ids: Vec<String>,
    pub skipped: Vec<SkippedAgent>,
    pub rounds: u8,
}

/// `None` leaves a field as it is.
#[derive(Default)]
pub struct DebateChange {
    pub round: Option<u8>,
    pub status: Option<DebateStatus>,
    pub result: Option<DebateResult>,
    pub error: Option<Note>,
    /// With `Stopped`: the person who did it.
    pub stopped_by: Option<String>,
}

pub struct NewTurn {
    pub debate_id: String,
    pub agent_id: String,
    pub round: u8,
    pub kind: Move,
}

/// `None` leaves a field as it is.
#[derive(Default)]
pub struct TurnChange {
    pub status: Option<TurnStatus>,
    pub claim: Option<String>,
    pub against: Option<Against>,
    pub dropped: Option<Vec<Dropped>>,
    pub text: Option<String>,
    pub error: Option<Note>,
}

/// What has ended stays as it ended: a change that comes too late, after a stop, is ignored.
impl Store {
    /// `debate_running` while the question already has one.
    pub async fn create_debate(&self, new: NewDebate) -> Result<Debate> {
        let text = limited(new.text.trim(), MAX_TEXT, "text_too_long")?;
        self.write(move |tx, events| {
            let question_id = questions::find_live(tx, &new.question_id)?;
            let running = "SELECT 1 FROM debates WHERE question_id = ? AND ended_at IS NULL";
            if tx.prepare_cached(running)?.exists([&question_id])? {
                return Err(Error::conflict("debate_running"));
            }
            let id = new.id;
            tx.execute(
                "INSERT INTO debates (id, question_id, text, asked_by, agent_ids, skipped, rounds, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    id,
                    question_id,
                    text,
                    new.asked_by,
                    row::to_json(&new.agent_ids),
                    row::to_json(&new.skipped),
                    new.rounds,
                    now()
                ],
            )?;
            let debate = load(tx, &id)?;
            events.push(Event::Debate { debate: Box::new(debate.clone()) });
            questions::touch(tx, events, &question_id)?;
            Ok(debate)
        })
        .await
    }

    /// A final status ends the debate, and stops the turns still open: save their text first.
    pub async fn change_debate(&self, id: &str, change: DebateChange) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| change_debate(tx, events, &id, &change)).await
    }

    /// `debate_ended` when it was stopped meanwhile.
    pub async fn create_turn(&self, new: NewTurn) -> Result<Turn> {
        self.write(move |tx, events| {
            if load(tx, &new.debate_id)?.ended_at.is_some() {
                return Err(Error::conflict("debate_ended"));
            }
            let id = new_id();
            tx.execute(
                "INSERT INTO turns (id, debate_id, agent_id, round, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                params![id, new.debate_id, new.agent_id, new.round, new.kind.as_str(), now()],
            )?;
            let turn = load_turn(tx, &id)?;
            events.push(Event::Turn { turn: Box::new(turn.clone()) });
            Ok(turn)
        })
        .await
    }

    /// A final status ends the turn.
    pub async fn change_turn(&self, id: &str, change: TurnChange) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            if load_turn(tx, &id)?.ended_at.is_some() {
                return Ok(());
            }
            let over = change.status.is_some_and(|s| !matches!(s, TurnStatus::Pending | TurnStatus::Writing));
            tx.execute(
                "UPDATE turns SET status = coalesce(?, status), claim = coalesce(?, claim), against = coalesce(?, against),
                   dropped = coalesce(?, dropped), text = coalesce(?, text), error = coalesce(?, error), ended_at = ? WHERE id = ?",
                params![
                    change.status.map(TurnStatus::as_str),
                    change.claim,
                    change.against.as_ref().map(row::to_json),
                    change.dropped.as_ref().map(row::to_json),
                    change.text,
                    change.error.as_ref().map(row::to_json),
                    over.then(now),
                    id
                ],
            )?;
            events.push(Event::Turn { turn: Box::new(load_turn(tx, &id)?) });
            Ok(())
        })
        .await
    }

    /// Closes the debates a previous run left open, and says so in their error. For a server that starts.
    pub async fn interrupted(&self) -> Result<()> {
        self.write(|tx, events| {
            let open: Vec<String> = tx
                .prepare("SELECT id FROM debates WHERE ended_at IS NULL")?
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            let cut = DebateChange {
                status: Some(DebateStatus::Error),
                error: Some(Note::new("server_restarted")),
                ..Default::default()
            };
            open.iter().try_for_each(|id| change_debate(tx, events, id, &cut))
        })
        .await
    }
}

fn change_debate(db: &Connection, events: &mut Vec<Event>, id: &str, change: &DebateChange) -> Result<()> {
    if load(db, id)?.ended_at.is_some() {
        return Ok(());
    }
    let over = change.status.is_some_and(|s| !matches!(s, DebateStatus::Running | DebateStatus::Concluding));
    let ended_at = over.then(now);
    db.execute(
        "UPDATE debates SET round = coalesce(?, round), status = coalesce(?, status), result = coalesce(?, result),
           error = coalesce(?, error), stopped_by = ?, ended_at = ? WHERE id = ?",
        params![
            change.round,
            change.status.map(DebateStatus::as_str),
            change.result.as_ref().map(row::to_json),
            change.error.as_ref().map(row::to_json),
            change.stopped_by,
            ended_at,
            id
        ],
    )?;
    if over {
        let sql = "UPDATE turns SET status = 'stopped', ended_at = ? WHERE debate_id = ? AND ended_at IS NULL";
        db.execute(sql, params![ended_at, id])?;
    }
    let debate = load(db, id)?;
    let question_id = debate.question_id.clone();
    events.push(Event::Debate { debate: Box::new(debate) });
    if over { questions::touch(db, events, &question_id) } else { Ok(()) }
}

/// Oldest first.
pub(crate) fn list(db: &Connection, question_id: &str) -> Result<Vec<Debate>> {
    let mut query = db.prepare_cached("SELECT * FROM debates WHERE question_id = ? ORDER BY rowid")?;
    query.query_map([question_id], read)?.map(|debate| with_turns(db, debate?)).collect()
}

pub(crate) fn load(db: &Connection, id: &str) -> Result<Debate> {
    let debate = db.prepare_cached("SELECT * FROM debates WHERE id = ?")?.query_row([id], read).optional()?;
    with_turns(db, debate.ok_or_else(|| Error::not_found("debate_not_found"))?)
}

/// In the order they were created: the blind answers of a round start together, and their dates may be the same.
fn with_turns(db: &Connection, debate: Debate) -> Result<Debate> {
    let mut query = db.prepare_cached(&format!("{TURN} WHERE t.debate_id = ? ORDER BY t.rowid"))?;
    let turns = query.query_map([&debate.id], read_turn)?.collect::<rusqlite::Result<_>>()?;
    Ok(Debate { turns, ..debate })
}

fn read(row: &Row<'_>) -> rusqlite::Result<Debate> {
    Ok(Debate {
        id: row.get("id")?,
        question_id: row.get("question_id")?,
        text: row.get("text")?,
        asked_by: row.get("asked_by")?,
        stopped_by: row.get("stopped_by")?,
        agent_ids: row::json(row, "agent_ids")?,
        skipped: row::json(row, "skipped")?,
        rounds: row.get("rounds")?,
        round: row.get("round")?,
        status: row::text(row, "status")?,
        turns: Vec::new(),
        result: row::json(row, "result")?,
        error: row::json(row, "error")?,
        created_at: row.get("created_at")?,
        ended_at: row.get("ended_at")?,
    })
}

const TURN: &str = "SELECT t.*, d.question_id FROM turns t JOIN debates d ON d.id = t.debate_id";

fn load_turn(db: &Connection, id: &str) -> Result<Turn> {
    let turn = db.prepare_cached(&format!("{TURN} WHERE t.id = ?"))?.query_row([id], read_turn).optional()?;
    turn.ok_or_else(|| Error::not_found("turn_not_found"))
}

fn read_turn(row: &Row<'_>) -> rusqlite::Result<Turn> {
    Ok(Turn {
        id: row.get("id")?,
        debate_id: row.get("debate_id")?,
        question_id: row.get("question_id")?,
        agent_id: row.get("agent_id")?,
        round: row.get("round")?,
        kind: row::text(row, "kind")?,
        status: row::text(row, "status")?,
        claim: row.get("claim")?,
        against: row::json(row, "against")?,
        dropped: row::json(row, "dropped")?,
        text: row.get("text")?,
        error: row::json(row, "error")?,
        created_at: row.get("created_at")?,
        ended_at: row.get("ended_at")?,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use tokio::sync::broadcast::Receiver;

    use super::*;

    pub(crate) fn drain(events: &mut Receiver<Event>) -> Vec<Event> {
        std::iter::from_fn(|| events.try_recv().ok()).collect()
    }

    fn new(question_id: &str) -> NewDebate {
        NewDebate {
            id: new_id(),
            question_id: question_id.into(),
            text: " A new fact ".into(),
            asked_by: None,
            agent_ids: vec!["claude".into(), "codex".into()],
            skipped: vec![SkippedAgent { agent_id: "gemini".into(), reason: Note::new("agent_limited") }],
            rounds: 3,
        }
    }

    pub(crate) async fn ask(store: &Store, question_id: &str) -> Debate {
        store.create_debate(new(question_id)).await.unwrap()
    }

    /// A turn being written.
    pub(crate) async fn say(store: &Store, debate: &Debate, agent: &str, round: u8, text: &str) -> Turn {
        let kind = if round == 1 { Move::First } else { Move::Attack };
        let new = NewTurn { debate_id: debate.id.clone(), agent_id: agent.into(), round, kind };
        let turn = store.create_turn(new).await.unwrap();
        let text = TurnChange { status: Some(TurnStatus::Writing), text: Some(text.into()), ..Default::default() };
        store.change_turn(&turn.id, text).await.unwrap();
        turn
    }

    pub(crate) async fn end(store: &Store, debate: &Debate, change: DebateChange) {
        store.change_debate(&debate.id, change).await.unwrap();
    }

    pub(crate) fn agreed(answer: &str) -> DebateChange {
        let option = |title: &str| Opt {
            title: title.into(),
            detail: String::new(),
            stands: vec![StandOf { agent_id: "codex".into(), stand: Stand::Unsure, reason: "Measure it".into() }],
        };
        let result = DebateResult {
            agreement: Agreement::Partly,
            answer: answer.into(),
            why: "Costs rose".into(),
            changed: vec![],
            options: vec![option("Raise it by 10%"), option("Wait a year")],
            disagreements: vec![],
            check: vec![],
        };
        DebateChange { status: Some(DebateStatus::Done), result: Some(result), ..Default::default() }
    }

    async fn last(store: &Store, question_id: &str) -> Debate {
        store.question(question_id).await.unwrap().debates.pop().unwrap()
    }

    async fn store() -> (Store, String) {
        let store = Store::memory().unwrap();
        let id = store.create_question("Raise the price?", "", None).await.unwrap().summary.id;
        (store, id)
    }

    #[tokio::test]
    async fn a_debate_goes_from_its_first_turn_to_its_result() {
        let (store, id) = store().await;
        let mut events = store.events();
        let debate = ask(&store, &id).await;
        assert_eq!((debate.text.as_str(), debate.round, debate.status), ("A new fact", 1, DebateStatus::Running));
        assert_eq!(debate.skipped[0].reason.code, "agent_limited");
        assert_eq!(drain(&mut events)[0], Event::Debate { debate: Box::new(debate.clone()) });
        assert_eq!(store.create_debate(new(&id)).await.unwrap_err().note.code, "debate_running");

        // The blind answers of a round start together and end in any order.
        let codex = say(&store, &debate, "codex", 1, "B").await;
        let claude = say(&store, &debate, "claude", 1, "A").await;
        drain(&mut events);
        store.delta(&claude, 1, "nd then");
        let delta = Event::Delta {
            turn_id: claude.id.clone(),
            debate_id: debate.id.clone(),
            question_id: id.clone(),
            at: 1,
            text: "nd then".into(),
        };
        assert_eq!(drain(&mut events), [delta]);
        let done = || TurnChange { status: Some(TurnStatus::Done), ..Default::default() };
        store.change_turn(&claude.id, done()).await.unwrap();
        store.change_turn(&codex.id, done()).await.unwrap();
        store.change_debate(&debate.id, DebateChange { round: Some(2), ..Default::default() }).await.unwrap();

        let attack = say(&store, &debate, "claude", 2, "C").await;
        let against = Against { agent_id: "codex".into(), quote: Some("B".into()), why: "Schools".into() };
        let dropped = Dropped { what: "A".into(), because: "B".into(), moved_by: Some("codex".into()) };
        let change = TurnChange { against: Some(against.clone()), dropped: Some(vec![dropped.clone()]), ..done() };
        store.change_turn(&attack.id, change).await.unwrap();
        end(&store, &debate, agreed("Yes")).await;

        let after = last(&store, &id).await;
        let turns: Vec<_> = after.turns.iter().map(|t| (t.agent_id.as_str(), t.round, t.text.as_str())).collect();
        assert_eq!(turns, [("codex", 1, "B"), ("claude", 1, "A"), ("claude", 2, "C")]);
        assert_eq!((&after.turns[2].against, &after.turns[2].dropped), (&Some(against), &vec![dropped]));
        assert!(after.turns.iter().all(|t| t.status == TurnStatus::Done && t.ended_at.is_some()));
        assert_eq!((after.round, after.status), (2, DebateStatus::Done));
        assert!(after.result.is_some() && after.ended_at.is_some());
        let told = drain(&mut events);
        assert!(told.contains(&Event::Turn { turn: Box::new(after.turns[2].clone()) }));
        assert!(told.contains(&Event::Debate { debate: Box::new(after.clone()) }));

        let second = ask(&store, &id).await;
        assert_eq!(store.question(&id).await.unwrap().debates, [after, second], "the oldest first");
    }

    #[tokio::test]
    async fn what_was_stopped_stays_stopped() {
        let (store, id) = store().await;
        let debate = ask(&store, &id).await;
        let turn = say(&store, &debate, "claude", 1, "So far").await;
        end(&store, &debate, DebateChange { status: Some(DebateStatus::Stopped), ..Default::default() }).await;
        let stopped = last(&store, &id).await;
        assert_eq!((stopped.turns[0].status, stopped.turns[0].text.as_str()), (TurnStatus::Stopped, "So far"));
        assert!(stopped.ended_at.is_some() && stopped.turns[0].ended_at == stopped.ended_at);

        // A run that had not heard of it yet.
        let mut events = store.events();
        let late = TurnChange { text: Some("Too late".into()), ..Default::default() };
        store.change_turn(&turn.id, late).await.unwrap();
        end(&store, &debate, agreed("Too late")).await;
        let next = NewTurn { debate_id: debate.id.clone(), agent_id: "codex".into(), round: 1, kind: Move::First };
        assert_eq!(store.create_turn(next).await.unwrap_err().note.code, "debate_ended");
        assert_eq!(last(&store, &id).await, stopped);
        assert_eq!(drain(&mut events), []);
    }

    #[tokio::test]
    async fn a_debate_cut_by_the_end_of_the_server_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("questions.db");
        let store = Store::open(&path).unwrap();
        let id = store.create_question("Raise the price?", "", None).await.unwrap().summary.id;
        let over = ask(&store, &id).await;
        end(&store, &over, agreed("Yes")).await;
        let before = last(&store, &id).await;
        let cut = ask(&store, &id).await;
        say(&store, &cut, "claude", 1, "So far").await;
        store
            .change_debate(&cut.id, DebateChange { status: Some(DebateStatus::Concluding), ..Default::default() })
            .await
            .unwrap();
        drop(store);

        let store = Store::open(&path).unwrap();
        assert_eq!(store.question(&id).await.unwrap().summary.state, QuestionState::Debating);
        store.interrupted().await.unwrap();
        let question = store.question(&id).await.unwrap();
        assert_eq!(
            (question.summary.state, question.summary.answer.as_deref()),
            (QuestionState::YourTurn, Some("Yes"))
        );
        assert_eq!(question.debates[0], before);
        let cut = &question.debates[1];
        assert_eq!((cut.status, cut.error.clone()), (DebateStatus::Error, Some(Note::new("server_restarted"))));
        assert_eq!((cut.turns[0].status, cut.turns[0].text.as_str()), (TurnStatus::Stopped, "So far"));
        ask(&store, &id).await;
    }
}
