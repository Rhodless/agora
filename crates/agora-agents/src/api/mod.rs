//! API keys: the vendors' HTTP APIs, streamed.

mod anthropic;
mod chat;
mod google;
mod http;
mod levels;
mod openai;
mod stream;

use std::time::Duration;

use agora_store::ProviderStatus;
use agora_types::{Model, Note, ProviderState, Vendor};
use async_trait::async_trait;
use tokio::time::timeout;
use tokio_util::sync::CancellationToken;

use crate::{AgentError, Ask, Backend, Target, TextSink};
use http::Endpoint;

const LIST_TIMEOUT: Duration = Duration::from_secs(20);

pub(crate) fn backend(vendor: Vendor) -> Box<dyn Backend> {
    Box::new(Api(vendor))
}

/// Address used when the provider does not set one. `None` for `custom`, which must.
pub(crate) fn default_base_url(vendor: Vendor) -> Option<&'static str> {
    match vendor {
        Vendor::Anthropic => Some("https://api.anthropic.com/v1"),
        Vendor::Openai => Some("https://api.openai.com/v1"),
        Vendor::Google => Some("https://generativelanguage.googleapis.com/v1beta"),
        Vendor::Meta => Some("https://api.meta.ai/v1"),
        Vendor::Xai => Some("https://api.grok.com/v1"),
        Vendor::Mistral => Some("https://api.mistral.ai/v1"),
        Vendor::Openrouter => Some("https://openrouter.ai/api/v1"),
        Vendor::Custom => None,
    }
}

/// What to pick when nobody chose: the model each vendor recommends for hard questions.
/// Once it is gone, the first current model of the list takes over.
fn recommended(vendor: Vendor) -> &'static str {
    match vendor {
        Vendor::Anthropic => "claude-opus-5-6",
        Vendor::Openai => "gpt-6.3-astra",
        Vendor::Google => "gemini-helium",
        Vendor::Meta => "muse-spark-1.3",
        Vendor::Xai => "grok-4.7",
        Vendor::Mistral => "mistral-large-4-0",
        Vendor::Openrouter => "openrouter/auto",
        Vendor::Custom => "",
    }
}

/// An [`Ask`] whose model is known.
struct Question<'a> {
    model: &'a str,
    effort: Option<&'a str>,
    system: &'a str,
    prompt: &'a str,
}

struct Api(Vendor);

#[async_trait]
impl Backend for Api {
    async fn status(&self, target: &Target) -> ProviderStatus {
        let listed = timeout(LIST_TIMEOUT, self.models(target)).await;
        let (state, detail, models) = match listed.unwrap_or_else(|_| Err(failed("agent_unreachable"))) {
            Ok(models) => (ProviderState::Ok, None, models),
            Err(e) => (state_of(&e), note_of(e), Vec::new()),
        };
        ProviderStatus {
            default_model: self.default_model(&models),
            models,
            efforts: strings(levels::known(self.0)),
            ..ProviderStatus::new(state, detail)
        }
    }

    async fn ask(
        &self,
        target: &Target,
        ask: &Ask,
        sink: TextSink,
        cancel: CancellationToken,
    ) -> Result<String, AgentError> {
        let limit = Duration::from_secs(ask.timeout_s.into());
        // Dropping the future is what closes the connection, whichever branch wins.
        tokio::select! {
            biased;
            () = cancel.cancelled() => Err(AgentError::Stopped),
            answer = timeout(limit, self.answer(target, ask, sink)) => answer.unwrap_or_else(|_| {
                Err(AgentError::Failed(Note::new("agent_timeout").with("seconds", ask.timeout_s)))
            }),
        }
    }
}

impl Api {
    async fn models(&self, target: &Target) -> Result<Vec<Model>, AgentError> {
        let api = Endpoint::new(self.0, target)?;
        match self.0 {
            Vendor::Anthropic => anthropic::models(&api).await,
            Vendor::Openai => openai::models(&api).await,
            Vendor::Google => google::models(&api).await,
            _ => chat::models(&api).await,
        }
    }

    async fn answer(&self, target: &Target, ask: &Ask, sink: TextSink) -> Result<String, AgentError> {
        let model = match &ask.model {
            Some(model) => model.clone(),
            None => self.default_model(&self.models(target).await?).ok_or_else(|| failed("agent_no_model"))?,
        };
        let question =
            Question { model: &model, effort: ask.effort.as_deref(), system: &ask.system, prompt: &ask.prompt };
        let api = Endpoint::new(self.0, target)?;
        match self.0 {
            Vendor::Anthropic => anthropic::ask(&api, &question, sink).await,
            Vendor::Openai => openai::ask(&api, &question, sink).await,
            Vendor::Google => google::ask(&api, &question, sink).await,
            _ => chat::ask(&api, &question, sink).await,
        }
    }

    fn default_model(&self, models: &[Model]) -> Option<String> {
        let recommended = recommended(self.0);
        let model = models
            .iter()
            .find(|m| m.id == recommended)
            .or_else(|| models.iter().find(|m| !m.legacy))
            .or_else(|| models.first())?;
        Some(model.id.clone())
    }
}

fn failed(code: &str) -> AgentError {
    AgentError::Failed(Note::new(code))
}

fn note_of(error: AgentError) -> Option<Note> {
    match error {
        AgentError::Failed(note) => Some(note),
        AgentError::Stopped => None,
    }
}

fn state_of(error: &AgentError) -> ProviderState {
    match error {
        AgentError::Failed(note) if note.code == "agent_signed_out" => ProviderState::SignedOut,
        AgentError::Failed(note) if note.code == "agent_limited" => ProviderState::Limited,
        _ => ProviderState::Unreachable,
    }
}

fn strings(list: &[&str]) -> Vec<String> {
    list.iter().map(|&s| s.to_owned()).collect()
}

/// Lists that mix every kind of model give nothing but names to tell them apart.
fn chats(id: &str) -> bool {
    const OTHER_USES: &[&str] = &[
        "embed",
        "image",
        "video",
        "audio",
        "voice",
        "speech",
        "tts",
        "transcri",
        "whisper",
        "realtime",
        "-live",
        "dall-e",
        "sora",
        "moderation",
        "rerank",
        "-ocr",
        "segment",
        "sam-",
        "nano-banana",
        "robotics",
        "turbo-instruct",
        "multi-agent",
    ];
    let id = id.to_lowercase();
    !OTHER_USES.iter().any(|word| id.contains(word))
}

#[cfg(test)]
mod tests;
