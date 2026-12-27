use agora_types::*;

use crate::{Result, Store};

/// Everything that configures the instance.
#[derive(Debug, Clone)]
pub struct Config {
    pub settings: Settings,
    pub setup: SetupStage,
    pub mode: SignInMode,
    pub domains: Vec<String>,
    pub join: JoinPolicy,
    pub mail: Option<StoredMail>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct StoredMail {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub from: String,
    /// Sealed with the instance key.
    pub password: Option<String>,
}

impl Store {
    pub async fn config(&self) -> Result<Config> {
        todo!()
    }
    pub async fn patch_settings(&self, _patch: SettingsPatch) -> Result<Settings> {
        todo!()
    }
    pub async fn set_setup(&self, _stage: SetupStage) -> Result<()> {
        todo!()
    }
    /// Domains are normalised: lower case, no `@`, no duplicates.
    pub async fn set_sign_in(&self, _mode: SignInMode, _domains: Vec<String>, _join: JoinPolicy) -> Result<()> {
        todo!()
    }
    pub async fn set_mail(&self, _mail: Option<StoredMail>) -> Result<()> {
        todo!()
    }
}
