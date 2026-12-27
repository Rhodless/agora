//! What is running right now, and how an agent writes into a message under everyone's eyes.

use std::collections::HashMap;
use std::pin::pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use agora_store::{Error, ErrorKind, MessageChange, ProviderRow, Result};
use agora_types::{Agent, Event, Message, MessageStatus, Note, ProviderState};
use tokio::sync::mpsc;
use tokio::time::{Instant, sleep_until};
use tokio_util::sync::CancellationToken;

use crate::backend::state_after;
use crate::draft::PageSheet;
use crate::engine::public;
use crate::{AgentError, Ask, Engine, Target, TextSink};

/// Agents working at once, for the whole instance.
const MAX_AGENTS: usize = 24;
/// Answers, debates and pages one person may have under way.
const MAX_REQUESTS: usize = 3;
/// Time between two pieces of text on screen: about thirty a second.
const FRAME: Duration = Duration::from_millis(33);
/// Time a piece of text may stay unsaved.
const SAVE: Duration = Duration::from_millis(500);

#[derive(Default)]
pub(crate) struct Live {
    /// Answers and debates under way, by message id, pages being written, by problem id, and providers being asked for
    /// their status, by provider id.
    runs: HashMap<String, CancellationToken>,
    /// Who asked, and how many agents are at work for them.
    requests: Vec<(String, usize)>,
}

fn lock(live: &Mutex<Live>) -> MutexGuard<'_, Live> {
    // Every change is a single insert or remove: a panic elsewhere cannot leave it half done.
    live.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Work under way, which `stop` can cancel until this is dropped.
pub(crate) struct Run {
    live: Arc<Mutex<Live>>,
    id: String,
    pub token: CancellationToken,
}

impl Drop for Run {
    fn drop(&mut self) {
        lock(&self.live).runs.remove(&self.id);
    }
}

/// Room taken by a request until this is dropped.
pub(crate) struct Seat {
    live: Arc<Mutex<Live>>,
    request: (String, usize),
}

impl Drop for Seat {
    fn drop(&mut self) {
        let requests = &mut lock(&self.live).requests;
        if let Some(i) = requests.iter().position(|r| *r == self.request) {
            requests.swap_remove(i);
        }
    }
}

/// What an agent is writing on.
pub(crate) enum Sheet<'a> {
    /// `sent`: how much of the text is on screen.
    Message {
        message: &'a Message,
        sent: usize,
    },
    Page(PageSheet<'a>),
}

impl Sheet<'_> {
    /// `text` is everything written so far.
    async fn show(&mut self, engine: &Engine, text: &str, save: bool) {
        let (message, sent) = match self {
            Self::Message { message, sent } => (message, sent),
            Self::Page(page) => return page.show(engine, text, save).await,
        };
        if save {
            let status = Some(MessageStatus::Streaming);
            engine.write(&message.id, MessageChange { text: Some(text.to_owned()), status, error: None }).await;
        } else {
            engine.store.emit(Event::Delta {
                id: message.id.clone(),
                problem_id: message.problem_id.clone(),
                thread_id: message.thread_id.clone(),
                text: text[*sent..].to_owned(),
            });
        }
        *sent = text.len();
    }
}

impl Engine {
    /// Registers the work on a message or a provider. It also stops with `parent`.
    pub(crate) fn run(&self, id: &str, parent: &CancellationToken) -> Result<Run> {
        let mut live = lock(&self.live);
        if live.runs.contains_key(id) {
            return Err(Error::conflict("answer_running"));
        }
        let token = parent.child_token();
        live.runs.insert(id.to_owned(), token.clone());
        Ok(Run { live: Arc::clone(&self.live), id: id.to_owned(), token })
    }

    /// Stops an answer, or a whole debate when the message is its card. Does nothing when it is already over.
    pub fn stop(&self, id: &str) {
        if let Some(token) = lock(&self.live).runs.get(id) {
            token.cancel();
        }
    }

    pub(crate) fn seat(&self, user_id: &str, agents: usize) -> Result<Seat> {
        let mut live = lock(&self.live);
        if live.requests.iter().filter(|(id, _)| id == user_id).count() >= MAX_REQUESTS {
            return Err(Error::new(ErrorKind::TooMany, "too_many_requests").with("max", MAX_REQUESTS));
        }
        if live.requests.iter().map(|(_, n)| n).sum::<usize>() + agents > MAX_AGENTS {
            return Err(Error::new(ErrorKind::TooMany, "agents_busy"));
        }
        let request = (user_id.to_owned(), agents);
        live.requests.push(request.clone());
        Ok(Seat { live: Arc::clone(&self.live), request })
    }

    /// Has an agent write into an existing message. The message tells how it ended when this returns.
    ///
    /// Clients add up the pieces they receive. Each save broadcasts the whole text, which holds exactly the pieces
    /// sent so far, so a client that connected midway catches up at the next one.
    pub(crate) async fn speak(
        &self,
        message: &Message,
        agent: &Agent,
        ask: &Ask,
        run: &Run,
    ) -> Result<String, AgentError> {
        let (text, result) = self.listen(agent, ask, run, Sheet::Message { message, sent: 0 }).await;
        let (status, error) = match &result {
            Ok(_) => (MessageStatus::Done, None),
            Err(AgentError::Stopped) => (MessageStatus::Stopped, None),
            Err(AgentError::Failed(note)) => (MessageStatus::Error, Some(note.clone())),
        };
        self.write(&message.id, MessageChange { text: Some(text), status: Some(status), error: Some(error) }).await;
        result
    }

    /// Asks an agent and copies its answer on `sheet` as it comes: thirty times a second to put it on screen, and twice
    /// a second to save it. Returns the whole answer, or what there is of it, and how it ended.
    pub(crate) async fn listen(
        &self,
        agent: &Agent,
        ask: &Ask,
        run: &Run,
        mut sheet: Sheet<'_>,
    ) -> (String, Result<String, AgentError>) {
        let (sink, mut pieces) = mpsc::unbounded_channel();
        let mut answer = pin!(self.ask(agent, ask, sink, run.token.clone()));
        let mut text = String::new();
        let mut shown = 0;
        let mut frame_at = Instant::now();
        let mut save_at = None;
        let result = loop {
            tokio::select! {
                result = &mut answer => break result,
                Some(piece) = pieces.recv() => text.push_str(&piece),
                () = sleep_until(frame_at), if text.len() > shown => {
                    sheet.show(self, &text, false).await;
                    shown = text.len();
                    frame_at = Instant::now() + FRAME;
                    save_at.get_or_insert(Instant::now() + SAVE);
                }
                () = sleep_until(save_at.unwrap_or(frame_at)), if save_at.is_some() => {
                    save_at = None;
                    sheet.show(self, &text, true).await;
                    shown = text.len();
                }
            }
        };
        match &result {
            Ok(whole) => text.clone_from(whole),
            Err(_) => {
                while let Ok(piece) = pieces.try_recv() {
                    text.push_str(&piece);
                }
            }
        }
        (text, result.map_err(|e| self.cut(e)))
    }

    /// Nobody asked to stop when it is the server that does: people read why, and can ask again.
    pub(crate) fn cut(&self, e: AgentError) -> AgentError {
        match e {
            AgentError::Stopped if self.closing.is_cancelled() => AgentError::Failed(Note::new("server_restarted")),
            e => e,
        }
    }

    /// Puts one question to an agent's provider.
    pub(crate) async fn ask(
        &self,
        agent: &Agent,
        ask: &Ask,
        sink: TextSink,
        cancel: CancellationToken,
    ) -> Result<String, AgentError> {
        let result = self.call(agent, ask, sink, cancel).await;
        if let Err(AgentError::Failed(note)) = &result {
            tracing::warn!(agent = agent.name, ?note, "an agent failed");
            if matches!(state_after(note), ProviderState::Limited | ProviderState::SignedOut) {
                self.refresh_soon(agent.provider_id.clone(), Some(note.clone()));
            }
        }
        result
    }

    async fn call(
        &self,
        agent: &Agent,
        ask: &Ask,
        sink: TextSink,
        cancel: CancellationToken,
    ) -> Result<String, AgentError> {
        let missing = || AgentError::Failed(Note::new("agent_missing"));
        let row = self.store.provider(&agent.provider_id).await?.ok_or_else(missing)?;
        let target = self.target(&row).ok_or_else(|| AgentError::Failed(Note::new("agent_signed_out")))?;
        let backend = (self.backends)(row.vendor, row.access).ok_or_else(missing)?;
        let answer = backend.ask(&target, ask, sink, cancel).await?;
        // It was thought to be out of quota or signed out, and is not any more.
        if row.status.is_some_and(|status| status.state != ProviderState::Ok) {
            self.refresh_soon(row.id, None);
        }
        Ok(answer)
    }

    /// `None` when the key was sealed by another instance.
    pub(crate) fn target(&self, row: &ProviderRow) -> Option<Target> {
        let key = match &row.key {
            Some(sealed) => Some(self.secrets.open(sealed)?),
            None => None,
        };
        Some(Target { base_url: row.base_url.clone(), key })
    }
}

impl From<Error> for AgentError {
    fn from(e: Error) -> Self {
        Self::Failed(public(e))
    }
}
