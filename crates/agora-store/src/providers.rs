use agora_types::*;

use crate::{Result, Store};

/// What a provider said last time it was asked. The only source of truth for "is it up?".
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ProviderStatus {
    pub state: ProviderState,
    pub detail: Option<Note>,
    pub plan: Option<String>,
    pub limits: Vec<Limit>,
    pub models: Vec<Model>,
    pub default_model: Option<String>,
    pub efforts: Vec<String>,
    pub checked_at: Millis,
}

#[derive(Debug, Clone)]
pub struct ProviderRow {
    pub id: String,
    pub vendor: Vendor,
    pub access: Access,
    pub label: String,
    pub base_url: Option<String>,
    /// Sealed with the instance key.
    pub key: Option<String>,
    pub key_hint: Option<String>,
    /// `None`: never asked.
    pub status: Option<ProviderStatus>,
}

impl Store {
    pub async fn providers(&self) -> Result<Vec<ProviderRow>> {
        todo!()
    }
    pub async fn provider(&self, _id: &str) -> Result<Option<ProviderRow>> {
        todo!()
    }
    /// Inserts or replaces everything but the status.
    pub async fn put_provider(&self, _row: ProviderRow) -> Result<()> {
        todo!()
    }
    /// Keeps the last known models when the new status has none. Emits `agents` when something people see changed.
    pub async fn save_status(&self, _id: &str, _status: ProviderStatus) -> Result<()> {
        todo!()
    }
    /// `provider_in_use` while an agent relies on it.
    pub async fn delete_provider(&self, _id: &str) -> Result<()> {
        todo!()
    }

    /// Every agent in order, deleted ones last. Availability comes from the provider's last status.
    pub async fn agents(&self) -> Result<Vec<Agent>> {
        todo!()
    }
    pub async fn create_agent(&self, _agent: NewAgent) -> Result<Agent> {
        todo!()
    }
    /// Changing the model resets an effort the new model does not accept.
    pub async fn patch_agent(&self, _id: &str, _patch: AgentPatch) -> Result<Agent> {
        todo!()
    }
    pub async fn delete_agent(&self, _id: &str) -> Result<()> {
        todo!()
    }
}
