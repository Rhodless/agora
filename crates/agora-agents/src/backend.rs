use agora_store::ProviderStatus;
use agora_types::{Note, ProviderState};
use async_trait::async_trait;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use crate::cli::Show;

/// One question to a model.
#[derive(Debug, Clone)]
pub(crate) struct Ask {
    pub system: String,
    pub prompt: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub timeout_s: u32,
    /// It may search the web.
    pub web: bool,
}

/// Where to send it. `key` is in clear here and nowhere else.
#[derive(Clone, Default)]
pub(crate) struct Target {
    pub base_url: Option<String>,
    pub key: Option<String>,
}

#[derive(Debug, Clone, thiserror::Error)]
pub(crate) enum AgentError {
    /// Someone asked to stop: not a failure.
    #[error("stopped")]
    Stopped,
    /// Said to people as is. The codes start with `agent_`; what each one means is in `web/messages/en/errors.json`.
    #[error("{}", .0.code)]
    Failed(Note),
}

/// What a failure says about the provider it comes from.
pub(crate) fn state_after(note: &Note) -> ProviderState {
    match note.code.as_str() {
        "agent_limited" => ProviderState::Limited,
        "agent_signed_out" => ProviderState::SignedOut,
        "agent_missing" => ProviderState::Missing,
        _ => ProviderState::Unreachable,
    }
}

pub(crate) fn status_after(note: Note) -> ProviderStatus {
    ProviderStatus::new(state_after(&note), Some(note))
}

impl From<AgentError> for ProviderStatus {
    fn from(error: AgentError) -> Self {
        match error {
            AgentError::Failed(note) => status_after(note),
            AgentError::Stopped => Self::new(ProviderState::Unreachable, None),
        }
    }
}

/// Receives the answer as it is written. The pieces add up to the final text.
pub(crate) type TextSink = mpsc::UnboundedSender<String>;

#[async_trait]
pub(crate) trait Backend: Send + Sync {
    /// Asks the provider about itself: is it up, which models, which limits. Never spends tokens.
    async fn status(&self, target: &Target) -> ProviderStatus;

    /// Streams the answer into `sink` and returns it whole. Nothing outlives the call: a cancelled or failed
    /// call leaves no process, no connection and no file. One exception, in `cli/process.rs`: a detached process on macOS.
    async fn ask(
        &self,
        target: &Target,
        ask: &Ask,
        sink: TextSink,
        cancel: CancellationToken,
    ) -> Result<String, AgentError>;

    /// Signs the person in to their plan, and returns once the tool is gone: true when it says that it went through.
    async fn sign_in(
        &self,
        _answers: mpsc::UnboundedReceiver<String>,
        _show: &Show<'_>,
        _cancel: &CancellationToken,
    ) -> Result<bool, AgentError> {
        Err(AgentError::Failed(Note::new("provider_has_no_sign_in")))
    }

    async fn sign_out(&self) -> Result<(), AgentError> {
        Err(AgentError::Failed(Note::new("provider_has_no_sign_in")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failure_says_how_its_provider_is() {
        for (code, state) in [
            ("agent_limited", ProviderState::Limited),
            ("agent_signed_out", ProviderState::SignedOut),
            ("agent_missing", ProviderState::Missing),
            ("agent_overloaded", ProviderState::Unreachable),
        ] {
            let status = ProviderStatus::from(AgentError::Failed(Note::new(code)));
            assert_eq!((status.state, status.detail), (state, Some(Note::new(code))));
        }
    }
}
