//! Signing in to a plan from the app: one at a time for each plan, followed step by step, given up at any moment.

use std::collections::HashMap;

use agora_store::{Error, ErrorKind, ProviderRow, Result};
use agora_types::*;
use tokio::sync::mpsc;

use crate::live::{Run, lock};
use crate::{AgentError, Backend, Engine, cli, engine::public};

/// Longest answer: some pages give a whole address to bring back.
const MAX_ANSWER: usize = 4000;

/// Sign-ins under way or just ended, by provider.
pub(crate) type Desks = HashMap<String, Desk>;

pub(crate) struct Desk {
    now: SignIn,
    answers: mpsc::UnboundedSender<String>,
}

impl Engine {
    /// Starts to sign in and returns at once, or gives the sign-in under way.
    pub async fn sign_in(&self, provider_id: &str) -> Result<SignIn> {
        let (row, backend) = self.plan(provider_id).await?;
        // Some tools forget the present account as soon as they start.
        if row.status.is_some_and(|status| works(status.state)) {
            return Err(Error::conflict("already_signed_in"));
        }
        let work = work(provider_id);
        loop {
            {
                let mut desks = lock(&self.desks);
                if let Ok(run) = self.run(&work) {
                    let (answers, pasted) = mpsc::unbounded_channel();
                    let now = cli::starting();
                    desks.insert(row.id.clone(), Desk { now: now.clone(), answers });
                    self.show(&row.id, Some(&now));
                    self.tasks.spawn(self.clone().conduct(row.id, backend, pasted, run));
                    return Ok(now);
                }
                if let Some(desk) = desks.get(provider_id) {
                    return Ok(desk.now.clone());
                }
            }
            self.cancel(&work).await; // It was given up, and its tool is not gone yet.
        }
    }

    /// The sign-in under way, or the last one.
    pub fn signing_in(&self, provider_id: &str) -> Result<SignIn> {
        lock(&self.desks).get(provider_id).map(|desk| desk.now.clone()).ok_or_else(no_sign_in)
    }

    /// Hands the tool what the person brought back from the page.
    pub fn answer_sign_in(&self, provider_id: &str, text: &str) -> Result<()> {
        let text = text.trim();
        if text.is_empty() || text.chars().count() > MAX_ANSWER || text.contains(char::is_control) {
            return Err(Error::invalid("sign_in_answer_invalid").with("max", MAX_ANSWER));
        }
        let mut desks = lock(&self.desks);
        let desk = desks.get_mut(provider_id).ok_or_else(no_sign_in)?;
        if desk.now.step != SignInStep::Waiting || !desk.now.wants_code {
            return Err(Error::conflict("sign_in_not_waiting"));
        }
        let _ = desk.answers.send(text.to_owned()); // Its tool has just ended: the next step says so.
        desk.now = SignIn { step: SignInStep::Checking, error: None, ..desk.now.clone() };
        self.show(provider_id, Some(&desk.now));
        Ok(())
    }

    /// Returns once the tool is gone. Does nothing when there is no sign-in.
    pub async fn give_up_sign_in(&self, provider_id: &str) {
        {
            let mut desks = lock(&self.desks);
            if desks.remove(provider_id).is_some() {
                self.show(provider_id, None);
            }
        }
        self.cancel(&work(provider_id)).await;
    }

    pub async fn sign_out(&self, provider_id: &str) -> Result<Provider> {
        let (row, backend) = self.plan(provider_id).await?;
        self.give_up_sign_in(&row.id).await;
        match backend.sign_out().await {
            Err(AgentError::Failed(note)) => return Err(Error { kind: ErrorKind::Conflict, note, cause: None }),
            Ok(()) | Err(AgentError::Stopped) => {}
        }
        let provider = self.refresh(&row.id).await?;
        if works(provider.state) { Err(Error::conflict("still_signed_in")) } else { Ok(provider) }
    }

    /// Only a plan has a tool to sign in to.
    async fn plan(&self, id: &str) -> Result<(ProviderRow, Box<dyn Backend>)> {
        let row = self.row(id).await?;
        let backend = (self.backends)(row.vendor, row.access).filter(|_| row.access == Access::Subscription);
        backend.map(|backend| (row, backend)).ok_or_else(|| Error::invalid("provider_has_no_sign_in"))
    }

    async fn conduct(self, id: String, backend: Box<dyn Backend>, pasted: mpsc::UnboundedReceiver<String>, run: Run) {
        let show = |now: SignIn| {
            if let Some(desk) = lock(&self.desks).get_mut(&id) {
                desk.now = now;
                self.show(&id, Some(&desk.now));
            }
        };
        let through = match backend.sign_in(pasted, &show, run.token()).await {
            Err(AgentError::Stopped) => return,
            Err(AgentError::Failed(note)) => Err(note),
            Ok(through) => match run.token().run_until_cancelled(self.settle(&id, through)).await {
                None => return,
                Some(through) => through,
            },
        };
        let mut desks = lock(&self.desks);
        // Together with the last step: whoever reads it can start again.
        drop(run);
        if let Some(desk) = desks.get_mut(&id) {
            desk.now.step = if through.is_ok() { SignInStep::Done } else { SignInStep::Failed };
            desk.now.error = through.err();
            self.show(&id, Some(&desk.now));
        }
    }

    /// Whoever signs in to a plan wants it to take part. The page may be gone by now: a phone drops the one it leaves.
    async fn settle(&self, id: &str, through: bool) -> Result<(), Note> {
        let provider = self.refresh(id).await.map_err(public)?;
        outcome(through, &provider)?;
        self.take_part(provider).await.map_err(public)
    }

    /// Called with the desks locked, so that clients hear of the steps in their order.
    fn show(&self, provider_id: &str, now: Option<&SignIn>) {
        self.store.sign_in(provider_id, now.cloned());
    }
}

/// The provider, asked again, counts more than what the tool said: Muse can sign in and yet complain.
fn outcome(through: bool, provider: &Provider) -> Result<(), Note> {
    match provider.state {
        state if works(state) => Ok(()),
        ProviderState::SignedOut if through => Err(Note::new("sign_in_lost")),
        ProviderState::SignedOut => Err(Note::new("sign_in_refused")),
        _ if through => Ok(()),
        _ => Err(provider.detail.clone().unwrap_or_else(|| Note::new("sign_in_refused"))),
    }
}

fn works(state: ProviderState) -> bool {
    matches!(state, ProviderState::Ok | ProviderState::Limited)
}

/// Among the work under way, where a provider being asked for its status goes by its id alone.
fn work(provider_id: &str) -> String {
    format!("sign in to {provider_id}")
}

fn no_sign_in() -> Error {
    Error::not_found("sign_in_not_found")
}
