//! Decides who answers a message, and keeps track of the work until it is done.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use agora_store::{Error, ErrorKind, MessageChange, MessageDraft, NewNotification, Result, Store, text};
use agora_types::*;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

use crate::live::{Live, Run, Seat};
use crate::prompts::{self, Scene};
use crate::{Ask, Backend, Secrets, api, cli, debate};

#[cfg(test)]
mod tests;

/// An answer slower than this is worth a notification: the person has probably moved on.
const SLOW: Duration = Duration::from_secs(20);

/// How to reach a provider. A field of the engine so that tests can play the models.
pub(crate) type Backends = Arc<dyn Fn(Vendor, Access) -> Option<Box<dyn Backend>> + Send + Sync>;

/// Runs answers and debates in the background. Cheap to clone.
#[derive(Clone)]
pub struct Engine {
    pub(crate) store: Store,
    pub(crate) secrets: Secrets,
    pub(crate) backends: Backends,
    pub(crate) live: Arc<Mutex<Live>>,
    /// Providers are saved one at a time: each save depends on what is there.
    pub(crate) saving: Arc<tokio::sync::Mutex<()>>,
    pub(crate) tasks: TaskTracker,
    /// Parent of every run: cancelled when the server stops.
    pub(crate) closing: CancellationToken,
}

impl Engine {
    pub fn new(store: Store, secrets: Secrets) -> Self {
        let data = store.folder();
        let backends = move |vendor, access| match access {
            Access::Subscription => cli::backend(vendor, data.clone()),
            Access::ApiKey => Some(api::backend(vendor)),
        };
        Self::with_backends(store, secrets, Arc::new(backends))
    }

    pub(crate) fn with_backends(store: Store, secrets: Secrets, backends: Backends) -> Self {
        Self {
            store,
            secrets,
            backends,
            live: Arc::default(),
            saving: Arc::default(),
            tasks: TaskTracker::new(),
            closing: CancellationToken::new(),
        }
    }

    /// Starts what a person's message calls for: nothing, one answer, or a debate. Returns once the placeholder
    /// message exists. Never fails: problems are said in the conversation.
    pub async fn dispatch(&self, message: &Message) {
        if message.author_kind != ActorKind::User || message.deleted {
            return;
        }
        if let Err(e) = self.start(message, &message.author_id).await {
            self.say(message, public(e), true).await;
        }
    }

    /// Asks again: same message for an answer, a new debate for a card.
    pub async fn retry(&self, message_id: &str, user_id: &str) -> Result<()> {
        // Held until the new answer is on its way: a double click starts only one.
        let run = self.run(message_id, &self.closing)?;
        let message = self.present(message_id).await?.ok_or_else(|| Error::not_found("message_not_found"))?;
        let Some(request_id) = message.reply_to.as_deref().filter(|_| message.author_kind != ActorKind::User) else {
            return Err(Error::invalid("retry_only_answers"));
        };
        match message.status {
            MessageStatus::Pending | MessageStatus::Streaming => return Err(Error::conflict("answer_running")),
            MessageStatus::Done => return Err(Error::conflict("answer_done")),
            MessageStatus::Error | MessageStatus::Stopped => {}
        }
        let request = self.present(request_id).await?.ok_or_else(|| Error::conflict("request_deleted"))?;
        if message.author_kind == ActorKind::Agent {
            return self.answer_again(message, &request, user_id, run).await;
        }
        if self.is_answering(&request).await? {
            return Err(Error::conflict("answer_running"));
        }
        if message.kind == MessageKind::Debate && convene(&request.text, &self.store.agents().await?).team.len() < 2 {
            return Err(Error::conflict("debate_needs_two"));
        }
        self.start(&request, user_id).await?;
        // The notice of a refusal is no longer true. The card of a debate stays: its thread holds what was said.
        if message.kind != MessageKind::Debate
            && let Some(user) = self.store.user(user_id).await?
        {
            self.store.delete_message(&message.id, &user).await?;
        }
        Ok(())
    }

    /// Stops everything under way on a problem: its answers, its debates, and the page being written.
    pub async fn stop_problem(&self, problem_id: &str) -> Result<()> {
        self.stop(problem_id);
        for id in self.store.running_messages(problem_id).await? {
            self.stop(&id);
        }
        Ok(())
    }

    /// Stops everything and waits for the processes to be gone.
    pub async fn shutdown(&self) {
        self.closing.cancel();
        self.tasks.close();
        self.tasks.wait().await;
    }

    async fn start(&self, request: &Message, user_id: &str) -> Result<()> {
        let agents = self.store.agents().await?;
        let Convened { mut team, skipped, off } = convene(&request.text, &agents);
        let called_all = text::mention_ids(&request.text).iter().any(|id| id == ALL_AGENTS);
        if team.is_empty() {
            return match (off.is_empty(), called_all) {
                (false, _) => Err(Error::conflict("agents_off").with("agents", off.join(", "))),
                (true, true) => Err(Error::conflict("no_agent_available")),
                (true, false) => Ok(()),
            };
        }
        let seat = self.seat(user_id, team.len())?;
        if !off.is_empty() {
            self.say(request, Note::new("agents_off").with("agents", off.join(", ")), false).await;
        }
        if team.len() > 1 {
            return self.start_debate(request, team, skipped, user_id, seat).await;
        }
        let agent = team.remove(0);
        if !skipped.is_empty() {
            let absent = |a: &&Agent| skipped.iter().any(|s| s.agent_id == a.id);
            let names: Vec<_> = agents.iter().filter(absent).map(|a| a.name.as_str()).collect();
            self.say(request, Note::new("agents_unavailable").with("agents", names.join(", ")), false).await;
        }
        let author = Actor { kind: ActorKind::Agent, id: agent.id.clone() };
        let placeholder = MessageDraft {
            thread_id: request.thread_id.clone(),
            reply_to: Some(request.id.clone()),
            ..MessageDraft::new(&request.problem_id, author, MessageKind::Text, MessageStatus::Pending)
        };
        let message = self.store.insert_message(placeholder).await?;
        let run = self.run(&message.id, &self.closing)?;
        let engine = self.clone();
        let (request, user_id) = (request.clone(), user_id.to_owned());
        self.tasks.spawn(async move {
            // Read here, not before: the person sees the placeholder at once.
            match Scene::load(&engine.store, &request).await {
                Ok(scene) => {
                    engine.answer(message, &agent, prompts::answer(&scene, &agent), &user_id, run, seat).await;
                }
                Err(e) => engine.write(&message.id, failed(public(e))).await,
            }
        });
        Ok(())
    }

    /// Has an agent write its answer again, in the same message.
    async fn answer_again(&self, message: Message, request: &Message, user_id: &str, run: Run) -> Result<()> {
        let agent = self.on_duty(&message.author_id).await?;
        let scene = Scene::load(&self.store, request).await?;
        let ask = match (message.kind, message.round, &message.thread_id) {
            (MessageKind::Position, Some(round), Some(thread_id)) => {
                let thread = self.store.thread(thread_id).await?;
                debate::position_again(&scene, &agent, &thread, &message, round)?
            }
            _ => prompts::answer(&scene, &agent),
        };
        let seat = self.seat(user_id, 1)?;
        let blank =
            MessageChange { text: Some(String::new()), status: Some(MessageStatus::Pending), error: Some(None) };
        self.store.change_message(&message.id, blank).await?;
        let engine = self.clone();
        let user_id = user_id.to_owned();
        self.tasks.spawn(async move { engine.answer(message, &agent, ask, &user_id, run, seat).await });
        Ok(())
    }

    /// The agent, unless it is turned off or removed.
    pub(crate) async fn on_duty(&self, id: &str) -> Result<Agent> {
        let agents = self.store.agents().await?;
        if let Some(agent) = agents.into_iter().find(|a| a.id == id && a.enabled && !a.deleted) {
            return Ok(agent);
        }
        let name = self.store.names().await?.remove(id).ok_or_else(|| Error::not_found("agent_not_found"))?;
        Err(Error::conflict("agents_off").with("agents", name))
    }

    /// `_seat` is given back when the answer is over.
    async fn answer(&self, message: Message, agent: &Agent, ask: Ask, user_id: &str, run: Run, _seat: Seat) {
        let start = Instant::now();
        let Ok(text) = self.speak(&message, agent, &ask, &run).await else { return };
        if start.elapsed() <= SLOW {
            return;
        }
        let notification = NewNotification {
            user_id: user_id.to_owned(),
            kind: NotificationKind::Answer,
            problem_id: message.problem_id,
            message_id: Some(message.id),
            thread_id: message.thread_id,
            actor: Actor { kind: ActorKind::Agent, id: agent.id.clone() },
            preview: text,
        };
        if let Err(e) = self.store.notify(notification).await {
            tracing::error!(error = ?e, "cannot notify of an answer");
        }
    }

    /// An answer or a debate this message asked for is under way.
    async fn is_answering(&self, request: &Message) -> Result<bool> {
        for id in self.store.running_messages(&request.problem_id).await? {
            let running = self.store.message(&id).await?;
            if running.is_some_and(|m| m.reply_to.as_ref() == Some(&request.id) && m.kind != MessageKind::Position) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Tells something about a request where it was made. `retry`: nothing was started, so asking again makes sense.
    async fn say(&self, request: &Message, note: Note, retry: bool) {
        let author = Actor { kind: ActorKind::System, id: ALL_AGENTS.to_owned() };
        let notice = MessageDraft {
            thread_id: request.thread_id.clone(),
            error: Some(note),
            reply_to: retry.then(|| request.id.clone()),
            ..MessageDraft::new(&request.problem_id, author, MessageKind::Text, MessageStatus::Error)
        };
        if let Err(e) = self.store.insert_message(notice).await {
            tracing::error!(error = ?e, "cannot say what went wrong");
        }
    }

    /// The message, unless it was deleted.
    pub(crate) async fn present(&self, id: &str) -> Result<Option<Message>> {
        Ok(self.store.message(id).await?.filter(|m| !m.deleted))
    }

    /// Changes a message, or stops the work on it when someone deleted it.
    pub(crate) async fn write(&self, id: &str, change: MessageChange) {
        match self.store.change_message(id, change).await {
            Ok(true) => {}
            Ok(false) => self.stop(id),
            Err(e) => tracing::error!(error = ?e, id, "cannot write a message"),
        }
    }
}

pub(crate) fn failed(note: Note) -> MessageChange {
    MessageChange { text: None, status: Some(MessageStatus::Error), error: Some(Some(note)) }
}

/// What people may read of an error. The details of an internal one go to the log.
pub(crate) fn public(e: Error) -> Note {
    if e.kind == ErrorKind::Internal {
        tracing::error!(cause = e.cause, "the engine failed");
    }
    e.note
}

/// Who speaks after a message: nobody, one agent (an answer) or several (a debate).
struct Convened {
    team: Vec<Agent>,
    /// Left out of `@Agents` because they cannot answer. An explicit mention still calls them.
    skipped: Vec<SkippedAgent>,
    /// Names of the agents called one by one, but turned off or removed.
    off: Vec<String>,
}

fn convene(text: &str, agents: &[Agent]) -> Convened {
    let ids = text::mention_ids(text);
    let all = ids.iter().any(|id| id == ALL_AGENTS);
    let mut out = Convened { team: Vec::new(), skipped: Vec::new(), off: Vec::new() };
    for agent in agents {
        let named = ids.contains(&agent.id);
        let on = agent.enabled && !agent.deleted;
        if on && (named || all && agent.available) {
            out.team.push(agent.clone());
        } else if on && all {
            let reason = agent.unavailable.clone().unwrap_or_else(|| Note::new("provider_unavailable"));
            out.skipped.push(SkippedAgent { agent_id: agent.id.clone(), reason });
        } else if named {
            out.off.push(agent.name.clone());
        }
    }
    out
}
