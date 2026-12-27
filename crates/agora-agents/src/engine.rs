use std::time::Duration;

use agora_store::{Result, Store};
use agora_types::*;

use crate::Secrets;

/// Runs answers and debates in the background. Cheap to clone.
#[derive(Clone)]
pub struct Engine {}

impl Engine {
    pub fn new(_store: Store, _secrets: Secrets) -> Self {
        todo!()
    }

    /// Lists the command line tools as providers, installed or not, and asks each of them for its status.
    pub async fn detect(&self) -> Result<()> {
        todo!()
    }
    pub async fn providers(&self) -> Result<Vec<Provider>> {
        todo!()
    }
    /// Checks the key by asking for the models before saving anything.
    pub async fn add_provider(&self, _input: NewProvider) -> Result<Provider> {
        todo!()
    }
    pub async fn patch_provider(&self, _id: &str, _patch: ProviderPatch) -> Result<Provider> {
        todo!()
    }
    pub async fn refresh(&self, _provider_id: &str) -> Result<Provider> {
        todo!()
    }
    /// Refreshes, in the background, the providers not asked for `max_age`.
    pub fn refresh_stale(&self, _max_age: Duration) {
        todo!()
    }

    /// Starts what a person's message calls for: nothing, one answer, or a debate. Returns once the placeholder
    /// message exists. Never fails: problems are said in the conversation.
    pub async fn dispatch(&self, _message: &Message) {
        todo!()
    }
    /// Stops an answer, or a whole debate when the message is its card.
    pub async fn stop(&self, _message_id: &str) -> Result<()> {
        todo!()
    }
    /// Asks again: same message for an answer, a new debate for a card.
    pub async fn retry(&self, _message_id: &str, _user_id: &str) -> Result<()> {
        todo!()
    }
    pub async fn stop_problem(&self, _problem_id: &str) -> Result<()> {
        todo!()
    }
    /// Stops everything and waits for the processes to be gone.
    pub async fn shutdown(&self) {
        todo!()
    }
}
