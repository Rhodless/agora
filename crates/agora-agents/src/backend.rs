use agora_store::ProviderStatus;
use agora_types::Note;
use async_trait::async_trait;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

/// One question to a model.
#[derive(Debug, Clone)]
pub struct Ask {
    pub system: String,
    pub prompt: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub timeout_s: u32,
}

/// Where to send it. `key` is in clear here and nowhere else.
#[derive(Clone, Default)]
pub struct Target {
    pub base_url: Option<String>,
    pub key: Option<String>,
}

#[derive(Debug, Clone, thiserror::Error)]
pub enum AgentError {
    /// Someone asked to stop: not a failure.
    #[error("stopped")]
    Stopped,
    /// Said to people as is. Codes: agent_limited, agent_signed_out, agent_missing, agent_model_refused, agent_overloaded,
    /// agent_unreachable, agent_timeout, agent_silent, agent_too_long, agent_empty, agent_failed, agent_unsandboxed.
    #[error("{}", .0.code)]
    Failed(Note),
}

/// Receives the answer as it is written. The pieces add up to the final text.
pub type TextSink = mpsc::UnboundedSender<String>;

#[async_trait]
pub trait Backend: Send + Sync {
    /// Asks the provider about itself: is it up, which models, which limits. Never spends tokens.
    async fn status(&self, target: &Target) -> ProviderStatus;

    /// Streams the answer into `sink` and returns it whole. Nothing outlives the call: a cancelled or failed
    /// call leaves no process, no connection and no file.
    async fn ask(
        &self,
        target: &Target,
        ask: &Ask,
        sink: TextSink,
        cancel: CancellationToken,
    ) -> Result<String, AgentError>;
}
