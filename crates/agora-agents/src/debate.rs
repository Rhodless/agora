//! Runs a debate from the first positions to the consensus.

use agora_store::{DebateChange, Error, MessageChange, MessageDraft, NewDebate, NewNotification, Result};
use agora_types::*;
use futures_util::future::join_all;
use tokio::sync::mpsc;

use crate::consensus;
use crate::engine::failed;
use crate::live::{Run, Seat};
use crate::prompts::{self, Mistake, Scene};
use crate::{AgentError, Ask, Engine};

/// A debate under way.
struct Session {
    engine: Engine,
    debate: Debate,
    card: Message,
    request: Message,
    team: Vec<Agent>,
    run: Run,
}

impl Engine {
    /// Opens a debate where it was asked for: a card, and the positions in its thread, or in the current one.
    /// Returns once the card exists.
    pub(crate) async fn start_debate(
        &self,
        request: &Message,
        team: Vec<Agent>,
        skipped: Vec<SkippedAgent>,
        user_id: &str,
        seat: Seat,
    ) -> Result<()> {
        let Scene { settings, problem, question, .. } = Scene::load(&self.store, request).await?;
        let author = Actor { kind: ActorKind::System, id: ALL_AGENTS.to_owned() };
        let card = MessageDraft {
            thread_id: request.thread_id.clone(),
            reply_to: Some(request.id.clone()),
            ..MessageDraft::new(&request.problem_id, author, MessageKind::Debate, MessageStatus::Streaming)
        };
        let card = self.store.insert_message(card).await?;
        let run = self.run(&card.id, &self.closing)?;
        let debate = NewDebate {
            problem_id: request.problem_id.clone(),
            message_id: card.id.clone(),
            question: if question.is_empty() { problem.summary.title } else { question },
            agent_ids: team.iter().map(|a| a.id.clone()).collect(),
            skipped,
            rounds: settings.debate_rounds.clamp(1, MAX_ROUNDS),
            synthesizer: settings.synthesizer,
            started_by: user_id.to_owned(),
        };
        let debate = match self.store.create_debate(debate).await {
            Ok(debate) => debate,
            Err(e) => {
                self.write(&card.id, failed(Note::new("internal"))).await;
                return Err(e);
            }
        };
        self.store.move_status(&request.problem_id, &[ProblemStatus::Open], ProblemStatus::Debating).await?;
        let session = Session { engine: self.clone(), debate, card, request: request.clone(), team, run };
        self.tasks.spawn(async move {
            session.conduct().await;
            drop(seat);
        });
        Ok(())
    }
}

impl Session {
    async fn conduct(&self) {
        let end = self.talk().await;
        if let Err(e) = self.close(end).await {
            tracing::error!(error = ?e, debate = self.debate.id, "cannot close a debate");
        }
    }

    /// The rounds, then the consensus.
    async fn talk(&self) -> Result<Consensus, AgentError> {
        let mut alive = self.team.clone();
        let mut heard = Vec::new();
        for round in 1..=self.debate.rounds {
            self.change(DebateChange { round: Some(round), ..Default::default() }).await?;
            alive = self.round(round, &alive).await?;
            self.checkpoint().await?;
            if round == 1 {
                heard.clone_from(&alive);
            }
            if heard.is_empty() {
                return Err(AgentError::Failed(Note::new("debate_silent")));
            }
            if alive.len() < 2 {
                break; // Nobody left to answer to: report what was said.
            }
        }
        let consensus = self.synthesize(&heard, &alive).await?;
        self.checkpoint().await?;
        Ok(consensus)
    }

    /// Everyone speaks at once. Returns the agents who did: the others leave the debate.
    async fn round(&self, round: u8, speakers: &[Agent]) -> Result<Vec<Agent>, AgentError> {
        let scene = self.scene().await?;
        let turns = self.turns(round).await?;
        let mut speeches = Vec::new();
        for agent in speakers {
            let message = self.engine.store.insert_message(self.position(agent, round)).await?;
            let run = self.engine.run(&message.id, &self.run.token)?;
            let ask = prompts::position(&scene, agent, &self.team, round, self.debate.rounds, &turns);
            speeches.push(async move {
                let spoke = self.engine.speak(&message, agent, &ask, &run).await.is_ok();
                spoke.then(|| agent.clone())
            });
        }
        Ok(join_all(speeches).await.into_iter().flatten().collect())
    }

    /// Agents keep the name they started with: the votes are matched by name, and someone may rename one meanwhile.
    async fn scene(&self) -> Result<Scene> {
        let mut scene = Scene::load(&self.engine.store, &self.request).await?;
        for Agent { id, name, .. } in &self.team {
            scene.names.insert(id.clone(), name.clone());
            if let Some(agent) = scene.agents.iter_mut().find(|a| a.id == *id) {
                agent.name.clone_from(name);
            }
        }
        Ok(scene)
    }

    fn position(&self, agent: &Agent, round: u8) -> MessageDraft {
        let author = Actor { kind: ActorKind::Agent, id: agent.id.clone() };
        MessageDraft {
            thread_id: Some(self.thread_id().to_owned()),
            round: Some(round),
            debate_id: Some(self.debate.id.clone()),
            reply_to: Some(self.request.id.clone()),
            ..MessageDraft::new(&self.debate.problem_id, author, MessageKind::Position, MessageStatus::Pending)
        }
    }

    /// Two tries by the clerk, two by another agent, then the last positions as they are.
    async fn synthesize(&self, heard: &[Agent], alive: &[Agent]) -> Result<Consensus, AgentError> {
        let scene = self.scene().await?;
        let turns = self.turns(u8::MAX).await?;
        for clerk in self.clerks(&scene, alive) {
            let synthesizer = Some(clerk.id.clone());
            let status = Some(DebateStatus::Synthesizing);
            self.change(DebateChange { status, synthesizer, ..Default::default() }).await?;
            let mut mistake = None;
            for _ in 0..2 {
                let ask = prompts::synthesis(&scene, clerk, heard, &turns, mistake.as_ref());
                let answer = match self.ask(clerk, &ask).await {
                    Ok(answer) => answer,
                    Err(AgentError::Stopped) => return Err(AgentError::Stopped),
                    Err(AgentError::Failed(_)) => break, // It no longer answers: on to the next one.
                };
                match consensus::parse(&answer, heard) {
                    Ok(consensus) => return Ok(consensus),
                    Err(error) => {
                        tracing::warn!(agent = clerk.name, error, "unreadable consensus");
                        mistake = Some(Mistake { answer, error });
                    }
                }
            }
        }
        self.change(DebateChange { error: Some(Note::new("consensus_unwritten")), ..Default::default() }).await?;
        // The error says what happened, in the language of the reader. The title only says what it was about.
        Ok(Consensus {
            outcome: Outcome::Disagreement,
            headline: self.debate.question.clone(),
            text: prompts::last_words(heard, &turns),
            disagreements: Vec::new(),
            proposals: Vec::new(),
        })
    }

    /// The agent chosen in the settings, even from outside the debate, unless it just failed in it; then the others.
    fn clerks<'a>(&self, scene: &'a Scene, alive: &'a [Agent]) -> impl Iterator<Item = &'a Agent> {
        let preferred = scene.settings.synthesizer.as_deref();
        let took_part = self.team.iter().any(|a| Some(a.id.as_str()) == preferred);
        let pool = if took_part { alive } else { &scene.agents };
        let clerk = pool.iter().find(|a| Some(a.id.as_str()) == preferred && (took_part || a.available));
        clerk.into_iter().chain(alive.iter().filter(move |a| Some(a.id.as_str()) != preferred)).take(2)
    }

    async fn ask(&self, agent: &Agent, ask: &Ask) -> Result<String, AgentError> {
        let (sink, _unread) = mpsc::unbounded_channel();
        self.engine.ask(agent, ask, sink, self.run.token.clone()).await
    }

    /// What was said before `round`.
    async fn turns(&self, round: u8) -> Result<Vec<Message>> {
        Ok(turns(&self.engine.store.thread(self.thread_id()).await?, &self.card, round))
    }

    fn thread_id(&self) -> &str {
        self.card.thread_id.as_ref().unwrap_or(&self.card.id)
    }

    /// Ends the debate when someone stopped it or deleted its card.
    async fn checkpoint(&self) -> Result<(), AgentError> {
        let gone = self.engine.present(&self.card.id).await?.is_none();
        if gone || self.run.token.is_cancelled() { Err(AgentError::Stopped) } else { Ok(()) }
    }

    async fn change(&self, change: DebateChange) -> Result<()> {
        self.engine.store.change_debate(&self.debate.id, change).await
    }

    async fn close(&self, end: Result<Consensus, AgentError>) -> Result<()> {
        let end = end.map_err(|e| self.engine.cut(e));
        let headline = end.as_ref().ok().map(|consensus| consensus.headline.clone());
        let (debate, card) = match end {
            Ok(consensus) => (
                DebateChange { status: Some(DebateStatus::Done), consensus: Some(consensus), ..Default::default() },
                MessageChange { text: headline.clone(), status: Some(MessageStatus::Done), error: None },
            ),
            Err(AgentError::Stopped) => (
                DebateChange { status: Some(DebateStatus::Stopped), ..Default::default() },
                MessageChange { status: Some(MessageStatus::Stopped), ..Default::default() },
            ),
            Err(AgentError::Failed(note)) => (
                DebateChange { status: Some(DebateStatus::Error), error: Some(note.clone()), ..Default::default() },
                failed(note),
            ),
        };
        self.change(debate).await?;
        self.engine.write(&self.card.id, card).await;
        self.settle(headline.is_some()).await?;
        let Some(preview) = headline else { return Ok(()) };
        let notification = NewNotification {
            user_id: self.debate.started_by.clone(),
            kind: NotificationKind::Debate,
            problem_id: self.debate.problem_id.clone(),
            message_id: Some(self.card.id.clone()),
            thread_id: self.card.thread_id.clone(),
            actor: self.card_author(),
            preview,
        };
        self.engine.store.notify(notification).await
    }

    fn card_author(&self) -> Actor {
        Actor { kind: self.card.author_kind, id: self.card.author_id.clone() }
    }

    /// The problem stays in debate while another debate goes on. One that overlapped this one may have reached a
    /// consensus even though this one did not.
    async fn settle(&self, reached: bool) -> Result<()> {
        use ProblemStatus::{Debating, Open, ToDecide};
        let store = &self.engine.store;
        match store.sibling_debates(&self.debate.id).await? {
            (0, sibling_reached) if reached || sibling_reached => {
                store.move_status(&self.debate.problem_id, &[Open, Debating], ToDecide).await
            }
            (0, _) => store.move_status(&self.debate.problem_id, &[Debating], Open).await,
            _ => Ok(()),
        }
    }
}

/// Positions of a debate before `round`, and what people wrote in its thread since it started.
///
/// A debate started again inside a thread answers the same request there: its positions begin at the next card.
fn turns(thread: &Thread, card: &Message, round: u8) -> Vec<Message> {
    let after = |m: &&Message| m.created_at > card.created_at;
    let next_card = thread.replies.iter().filter(after).find(|m| is_card_of(m, card.reply_to.as_deref()));
    let end = next_card.map_or(Millis::MAX, |m| m.created_at);
    let counts = |m: &&Message| match (m.kind, m.round) {
        (MessageKind::Position, Some(r)) => m.reply_to == card.reply_to && r < round && m.created_at < end,
        _ => m.author_kind == ActorKind::User,
    };
    let said = thread.replies.iter().filter(|m| m.status == MessageStatus::Done && !m.deleted);
    said.filter(after).filter(counts).cloned().collect()
}

fn is_card_of(m: &Message, request_id: Option<&str>) -> bool {
    m.kind == MessageKind::Debate && m.reply_to.as_deref() == request_id
}

/// The question an agent failed to answer in a debate that is now over.
pub(crate) fn position_again(
    scene: &Scene,
    agent: &Agent,
    thread: &Thread,
    position: &Message,
    round: u8,
) -> Result<Ask> {
    let card = std::iter::once(&thread.root)
        .chain(&thread.replies)
        .filter(|m| is_card_of(m, position.reply_to.as_deref()) && m.created_at < position.created_at)
        .max_by_key(|m| m.created_at);
    let (card, debate) = card
        .and_then(|card| Some((card, card.debate.as_ref()?)))
        .ok_or_else(|| Error::not_found("debate_not_found"))?;
    if matches!(debate.status, DebateStatus::Running | DebateStatus::Synthesizing) {
        return Err(Error::conflict("debate_running"));
    }
    let team: Vec<_> = scene.agents.iter().filter(|a| debate.agent_ids.contains(&a.id)).cloned().collect();
    Ok(prompts::position(scene, agent, &team, round, debate.rounds, &turns(thread, card, round)))
}
