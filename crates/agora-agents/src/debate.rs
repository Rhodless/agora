//! Runs a debate from the first answers to the result.

use agora_store::{DebateChange, NewTurn, Result};
use agora_types::*;
use futures_util::future::join_all;
use tokio::sync::mpsc;

use crate::headers::Floor;
use crate::live::Run;
use crate::prompts::{self, Mistake, Topic};
use crate::result;
use crate::{AgentError, Engine};

/// A debate under way.
pub(crate) struct Session {
    pub engine: Engine,
    pub topic: Topic,
    pub debate: Debate,
    /// With the names they had when it began: the result is read by name, and someone may rename one meanwhile.
    pub team: Vec<Agent>,
    pub run: Run,
}

impl Session {
    pub async fn conduct(&self) {
        let end = self.talk().await;
        if let Err(e) = self.close(end).await {
            tracing::error!(error = ?e, debate = self.debate.id, "cannot close a debate");
        }
    }

    /// The rounds, then the result. An agent asked alone just answers.
    async fn talk(&self) -> Result<Option<DebateResult>, AgentError> {
        let mut alive = self.team.clone();
        let mut heard = Vec::new();
        let mut turns = Vec::new();
        for round in 1..=self.debate.rounds {
            self.change(DebateChange { round: Some(round), ..Default::default() }).await?;
            let said = self.round(round, &alive, &turns).await?;
            alive.retain(|agent| said.iter().any(|turn| turn.agent_id == agent.id));
            turns.extend(said);
            if round == 1 {
                match (&alive[..], self.team.len()) {
                    ([], _) => return Err(AgentError::Failed(Note::new("debate_silent"))),
                    ([_], 1) => return Ok(None),
                    ([only], _) => {
                        return Err(AgentError::Failed(Note::new("debate_alone").with("agent", &only.name)));
                    }
                    _ => heard.clone_from(&alive),
                }
            }
            if alive.len() < 2 {
                break; // Nobody left to answer to: report what was said.
            }
        }
        self.conclude(&heard, &alive, &turns).await.map(Some)
    }

    /// Everyone speaks at once. Returns the turns of those who did: the others leave the debate.
    async fn round(&self, round: u8, speakers: &[Agent], turns: &[Turn]) -> Result<Vec<Turn>, AgentError> {
        let kind = match round {
            _ if self.team.len() == 1 => Move::Answer,
            1 => Move::First,
            _ if round == self.debate.rounds => Move::LastWord,
            _ => Move::Attack,
        };
        let stop = self.run.token();
        let mut speeches = Vec::new();
        for (place, agent) in speakers.iter().enumerate() {
            let new = NewTurn { debate_id: self.debate.id.clone(), agent_id: agent.id.clone(), round, kind };
            let turn = self.engine.store.create_turn(new).await?;
            // Left to choose, they all go for the same one, and the answer that wins may never have been attacked.
            let next = || 1 + (usize::from(round) - 2) % (speakers.len() - 1);
            let rival = (kind == Move::Attack).then(|| &speakers[(place + next()) % speakers.len()]);
            let ask = prompts::turn(&self.topic, agent, &self.team, rival, kind, turns);
            let floor = Floor { kind, speaker: agent, team: &self.team, rival, heard: turns };
            speeches.push(async move { self.engine.speak(turn, agent, &ask, &floor, stop).await.ok() });
        }
        let said = join_all(speeches).await.into_iter().flatten().collect();
        if stop.is_cancelled() { Err(AgentError::Stopped) } else { Ok(said) }
    }

    /// Two tries by an agent, then two by another. What the debate changed is read from the turns: whoever writes the
    /// result has no say in it.
    async fn conclude(&self, heard: &[Agent], alive: &[Agent], turns: &[Turn]) -> Result<DebateResult, AgentError> {
        self.change(DebateChange { status: Some(DebateStatus::Concluding), ..Default::default() }).await?;
        let gone = heard.iter().filter(|agent| !alive.iter().any(|a| a.id == agent.id));
        for writer in alive.iter().chain(gone).take(2) {
            let mut mistake = None;
            for _ in 0..2 {
                let ask = prompts::result(&self.topic, writer, heard, turns, mistake.as_ref());
                let (sink, _unread) = mpsc::unbounded_channel();
                let answer = match self.engine.put(writer, &ask, sink, self.run.token().clone()).await {
                    Ok(answer) => answer,
                    Err(AgentError::Stopped) => return Err(AgentError::Stopped),
                    Err(AgentError::Failed(_)) => break, // It no longer answers: on to the next one.
                };
                match result::parse(&answer, heard) {
                    Ok(result) => return Ok(DebateResult { changed: result::changed(heard, turns), ..result }),
                    Err(error) => {
                        // Not why: that quotes the answer.
                        tracing::warn!(agent = writer.name, "unreadable result");
                        mistake = Some(Mistake { answer, error });
                    }
                }
            }
        }
        Err(AgentError::Failed(Note::new("result_unwritten")))
    }

    async fn change(&self, change: DebateChange) -> Result<()> {
        self.engine.store.change_debate(&self.debate.id, change).await
    }

    async fn close(&self, end: Result<Option<DebateResult>, AgentError>) -> Result<()> {
        let error = |note| DebateChange { status: Some(DebateStatus::Error), error: Some(note), ..Default::default() };
        self.change(match end {
            Ok(result) => DebateChange { status: Some(DebateStatus::Done), result, ..Default::default() },
            // Nobody asked to stop when it is the server that does: people read why, and can go again.
            Err(AgentError::Stopped) if self.engine.closing.is_cancelled() => error(Note::new("server_restarted")),
            Err(AgentError::Stopped) => DebateChange { status: Some(DebateStatus::Stopped), ..Default::default() },
            Err(AgentError::Failed(note)) => error(note),
        })
        .await
    }
}
