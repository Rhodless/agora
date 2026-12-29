//! What is running right now, and how a model writes its turn under the eyes of the person.

use std::collections::HashMap;
use std::pin::pin;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use agora_store::{Error, ProviderRow, Result, TurnChange};
use agora_types::{Agent, Note, ProviderState, Turn, TurnStatus};
use tokio::sync::mpsc;
use tokio::time::{Instant, sleep_until};
use tokio_util::sync::CancellationToken;

use crate::backend::state_after;
use crate::debate::LAST_ONE;
use crate::engine::public;
use crate::headers::{Floor, Spoken};
use crate::{AgentError, Ask, Engine, Target, TextSink};

/// Time between two pieces of text on screen: about thirty a second.
const FRAME: Duration = Duration::from_millis(33);
/// Time a piece of text may stay unsaved.
const SAVE: Duration = Duration::from_millis(500);

/// Debates under way, by id, and providers being asked for their status, by id.
#[derive(Default)]
pub(crate) struct Live(HashMap<String, Signals>);

#[derive(Clone)]
struct Signals {
    stop: CancellationToken,
    /// The first person who asked to stop.
    by: Arc<OnceLock<String>>,
    over: CancellationToken,
}

pub(crate) fn lock<T>(shared: &Mutex<T>) -> MutexGuard<'_, T> {
    // Every change is a single insert or remove: a panic elsewhere cannot leave it half done.
    shared.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Work under way until this is dropped.
pub(crate) struct Run {
    live: Arc<Mutex<Live>>,
    id: String,
    signals: Signals,
}

impl Run {
    /// Cancelled when the work has to stop.
    pub fn token(&self) -> &CancellationToken {
        &self.signals.stop
    }

    pub fn stopped_by(&self) -> Option<String> {
        self.signals.by.get().cloned()
    }
}

impl Drop for Run {
    fn drop(&mut self) {
        lock(&self.live).0.remove(&self.id);
        self.signals.over.cancel();
    }
}

impl Engine {
    /// Registers the work on a debate or a provider. Fails when there is some already.
    pub(crate) fn run(&self, id: &str) -> Result<Run> {
        let mut live = lock(&self.live);
        if live.0.contains_key(id) {
            return Err(Error::conflict("debate_running"));
        }
        let signals = Signals { stop: self.closing.child_token(), by: Arc::default(), over: CancellationToken::new() };
        live.0.insert(id.to_owned(), signals.clone());
        Ok(Run { live: Arc::clone(&self.live), id: id.to_owned(), signals })
    }

    /// Returns once the work is over.
    pub(crate) async fn cancel(&self, id: &str, by: Option<&str>) {
        let signals = lock(&self.live).0.get(id).cloned();
        if let Some(Signals { stop, by: first, over }) = signals {
            if let Some(by) = by {
                let _ = first.set(by.to_owned()); // Somebody else may have been faster.
            }
            stop.cancel();
            over.cancelled().await;
        }
    }

    /// Has an agent write its turn, and returns the turn as it is once complete.
    ///
    /// Clients add up the pieces they receive. Each save sends the whole turn, with exactly the text shown so far, so
    /// one that connected midway catches up at the next save.
    ///
    /// `stop` ends the debate, and `late` only this turn: the others have waited long enough.
    pub(crate) async fn speak(
        &self,
        turn: Turn,
        agent: &Agent,
        ask: &Ask,
        floor: &Floor<'_>,
        stop: &CancellationToken,
        late: &CancellationToken,
    ) -> Result<Turn, AgentError> {
        let (sink, mut pieces) = mpsc::unbounded_channel();
        let mut answer = pin!(self.put(agent, ask, sink, late.clone()));
        let (mut raw, mut unread) = (String::new(), false);
        let mut shown = Spoken::default();
        let mut frame_at = Instant::now();
        let mut save_at = None;
        let result = loop {
            tokio::select! {
                result = &mut answer => break result,
                Some(piece) = pieces.recv() => {
                    raw.push_str(&piece);
                    unread = true;
                }
                () = sleep_until(frame_at), if unread => {
                    let spoken = floor.read(&raw, false);
                    match spoken.after(&shown) {
                        Some("") => {}
                        Some(more) => {
                            self.store.delta(&turn, shown.text.encode_utf16().count(), more);
                            save_at.get_or_insert(Instant::now() + SAVE);
                        }
                        None => {
                            self.save(&turn.id, &spoken, TurnStatus::Writing, None).await;
                            save_at = None;
                        }
                    }
                    (shown, unread) = (spoken, false);
                    frame_at = Instant::now() + FRAME;
                }
                () = sleep_until(save_at.unwrap_or(frame_at)), if save_at.is_some() => {
                    save_at = None;
                    self.save(&turn.id, &shown, TurnStatus::Writing, None).await;
                }
            }
        };
        while let Ok(piece) = pieces.try_recv() {
            raw.push_str(&piece);
        }
        let result = match result {
            Err(AgentError::Stopped) if !stop.is_cancelled() => {
                Err(AgentError::Failed(Note::new("agent_left_behind").with("seconds", LAST_ONE.as_secs())))
            }
            result => result,
        };
        // Of an answer that was cut, not the header it was writing.
        let spoken = floor.read(result.as_ref().unwrap_or(&raw), result.is_ok());
        let (status, error) = match &result {
            Ok(_) => (TurnStatus::Done, None),
            Err(AgentError::Stopped) => (TurnStatus::Stopped, None),
            Err(AgentError::Failed(note)) => (TurnStatus::Error, Some(note.clone())),
        };
        self.save(&turn.id, &spoken, status, error).await;
        result?;
        let Spoken { claim, against, dropped, text } = spoken;
        Ok(Turn { claim, against, dropped, text, status, ..turn })
    }

    async fn save(&self, id: &str, spoken: &Spoken, status: TurnStatus, error: Option<Note>) {
        let Spoken { claim, against, dropped, text } = spoken.clone();
        let change =
            TurnChange { status: Some(status), claim, against, dropped: Some(dropped), text: Some(text), error };
        if let Err(e) = self.store.change_turn(id, change).await {
            tracing::error!(error = ?e, id, "cannot save a turn");
        }
    }

    /// Puts one question to an agent's provider.
    pub(crate) async fn put(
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
