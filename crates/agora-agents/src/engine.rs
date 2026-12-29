//! Decides who answers a question, and keeps track of the work until it is done.

use std::sync::{Arc, Mutex};

use agora_store::{DebateChange, Error, ErrorKind, NewDebate, Result, Store, new_id};
use agora_types::*;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

use crate::debate::Session;
use crate::live::Live;
use crate::prompts::Topic;
use crate::sign_in::Desks;
use crate::{Backend, Secrets, api, cli};

#[cfg(test)]
mod tests;

/// Debates at once.
const MAX_DEBATES: usize = 3;

/// How to reach a provider. A field of the engine so that tests can play the models.
pub(crate) type Backends = Arc<dyn Fn(Vendor, Access) -> Option<Box<dyn Backend>> + Send + Sync>;

/// Runs debates in the background. Cheap to clone.
#[derive(Clone)]
pub struct Engine {
    pub(crate) store: Store,
    pub(crate) secrets: Secrets,
    pub(crate) backends: Backends,
    /// Models may search the web.
    web: bool,
    pub(crate) live: Arc<Mutex<Live>>,
    pub(crate) desks: Arc<Mutex<Desks>>,
    /// Room for debates.
    seats: Arc<Semaphore>,
    /// Providers are saved one at a time: each save depends on what is there.
    pub(crate) saving: Arc<tokio::sync::Mutex<()>>,
    pub(crate) tasks: TaskTracker,
    /// Parent of every run: cancelled when the server stops.
    pub(crate) closing: CancellationToken,
}

impl Engine {
    /// `no_web` keeps every model off the web.
    pub fn new(store: Store, secrets: Secrets, no_web: bool) -> Self {
        let data = store.folder();
        let backends = move |vendor, access| match access {
            Access::Subscription => cli::backend(vendor, data.clone()),
            Access::ApiKey => Some(api::backend(vendor)),
        };
        Self::with_backends(store, secrets, no_web, Arc::new(backends))
    }

    pub(crate) fn with_backends(store: Store, secrets: Secrets, no_web: bool, backends: Backends) -> Self {
        Self {
            store,
            secrets,
            backends,
            web: !no_web,
            live: Arc::default(),
            desks: Arc::default(),
            seats: Arc::new(Semaphore::new(MAX_DEBATES)),
            saving: Arc::default(),
            tasks: TaskTracker::new(),
            closing: CancellationToken::new(),
        }
    }

    /// This engine, writing in another store: that of the person who adds a key, who may lose their rights while it is checked.
    pub fn writing_in(&self, store: Store) -> Self {
        Self { store, ..self.clone() }
    }

    /// Creates a question and starts its debate, or creates nothing when no debate can start.
    /// `by`: the person who asks, here and below. `None` where nobody signs in.
    pub async fn open(&self, new: NewQuestion, by: Option<&str>) -> Result<Question> {
        let panel = self.panel(new.agent_ids).await?;
        let id = self.store.create_question(&new.title, &new.context, by).await?.summary.id;
        self.start(panel, &id, "", by).await?;
        self.store.question(&id).await
    }

    /// Starts a debate on a question, with what the person adds to it, and returns at once. One agent answers alone.
    /// `None` asks every agent that can answer.
    pub async fn ask(
        &self,
        question_id: &str,
        text: &str,
        agent_ids: Option<Vec<String>>,
        by: Option<&str>,
    ) -> Result<Debate> {
        self.start(self.panel(agent_ids).await?, question_id, text, by).await
    }

    async fn panel(&self, agent_ids: Option<Vec<String>>) -> Result<Panel> {
        let agents = self.store.agents().await?;
        let (team, skipped) = convene(&agents, agent_ids)?;
        let seat = Arc::clone(&self.seats).try_acquire_owned();
        let seat = seat.map_err(|_| Error::new(ErrorKind::TooMany, "too_many_debates").with("max", MAX_DEBATES))?;
        Ok(Panel { agents, team, skipped, seat })
    }

    async fn start(&self, panel: Panel, question_id: &str, text: &str, by: Option<&str>) -> Result<Debate> {
        let Panel { agents, team, skipped, seat } = panel;
        // Read before the debate exists: it holds the earlier ones, and not this one.
        let question = self.store.question(question_id).await?;
        let settings = self.store.settings(by).await?;
        let id = new_id();
        // Before it exists: whoever hears of a debate can stop it.
        let run = self.run(&id)?;
        let new = NewDebate {
            id,
            question_id: question.summary.id.clone(),
            text: text.to_owned(),
            asked_by: by.map(str::to_owned),
            agent_ids: team.iter().map(|agent| agent.id.clone()).collect(),
            skipped,
            rounds: if team.len() == 1 { 1 } else { settings.rounds },
        };
        let debate = self.store.create_debate(new).await?;
        let topic = Topic::new(settings, question, &agents, &debate, self.web);
        let session = Session { engine: self.clone(), topic, debate: debate.clone(), team, run };
        self.tasks.spawn(async move {
            session.conduct().await;
            drop(seat);
        });
        Ok(debate)
    }

    /// Stops a debate, and returns once it has ended with what was written so far. Does nothing when it is over.
    pub async fn stop(&self, debate_id: &str, by: Option<&str>) -> Result<()> {
        self.cancel(debate_id, by).await;
        // Ignored when it has ended, as it should have by now. Nothing can leave a question in debate for ever.
        let (status, stopped_by) = (Some(DebateStatus::Stopped), by.map(str::to_owned));
        let stopped = DebateChange { status, stopped_by, ..Default::default() };
        self.store.change_debate(debate_id, stopped).await
    }

    /// Stops everything and waits for the processes to be gone.
    pub async fn shutdown(&self) {
        self.closing.cancel();
        self.tasks.close();
        self.tasks.wait().await;
    }
}

/// Everything a debate needs before it starts.
struct Panel {
    /// Every agent, for their names.
    agents: Vec<Agent>,
    team: Vec<Agent>,
    skipped: Vec<SkippedAgent>,
    seat: OwnedSemaphorePermit,
}

/// Who takes part, and who is left out because they cannot answer. Someone named is asked whatever we believe about them:
/// it is also how we learn that they are back.
fn convene(agents: &[Agent], named: Option<Vec<String>>) -> Result<(Vec<Agent>, Vec<SkippedAgent>)> {
    let present = || agents.iter().filter(|agent| !agent.deleted);
    let Some(ids) = named else {
        let (team, absent): (Vec<_>, Vec<_>) = present().filter(|a| a.enabled).cloned().partition(|a| a.available);
        let reason = |agent: &Agent| agent.unavailable.clone().unwrap_or_else(|| Note::new("provider_unavailable"));
        let skipped = absent.iter().map(|a| SkippedAgent { agent_id: a.id.clone(), reason: reason(a) }).collect();
        return if team.is_empty() { Err(Error::conflict("no_agent_available")) } else { Ok((team, skipped)) };
    };
    if ids.iter().any(|id| !present().any(|agent| agent.id == *id)) {
        return Err(Error::not_found("agent_not_found"));
    }
    let team: Vec<Agent> = present().filter(|agent| ids.contains(&agent.id)).cloned().collect();
    if team.is_empty() { Err(Error::conflict("no_agent_available")) } else { Ok((team, Vec::new())) }
}

/// What people may read of an error. The details of an internal one go to the log.
pub(crate) fn public(e: Error) -> Note {
    if e.kind == ErrorKind::Internal {
        tracing::error!(cause = e.cause, "the engine failed");
    }
    e.note
}
