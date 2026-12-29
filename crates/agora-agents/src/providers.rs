//! The ways to reach models: which exist on this machine, which were added with a key, and whether they answer.

use std::time::Duration;

use agora_store::{Error, ErrorKind, ProviderRow, ProviderStatus, Result, now};
use agora_types::*;
use futures_util::future::join_all;

use crate::backend::state_after;
use crate::{Engine, api, cli};

impl Engine {
    /// Lists the command line tools as providers, installed or not, and asks each of them for its status.
    pub async fn detect(&self) -> Result<()> {
        // Held until the end: someone who looks at the providers meanwhile does not have the tools asked twice.
        let _asking: Vec<_> = cli::TOOLS.iter().map(|tool| self.run(tool.id)).collect();
        for tool in cli::TOOLS {
            if self.store.provider(tool.id).await?.is_none() {
                let row = ProviderRow {
                    id: tool.id.to_owned(),
                    vendor: tool.vendor,
                    access: Access::Subscription,
                    label: tool.label.to_owned(),
                    base_url: None,
                    key: None,
                    key_hint: None,
                    status: None,
                };
                self.store.put_provider(row).await?;
            }
        }
        let refreshed = join_all(cli::TOOLS.iter().map(|tool| self.refresh(tool.id))).await;
        refreshed.into_iter().try_for_each(|provider| provider.map(drop))
    }

    pub async fn providers(&self) -> Result<Vec<Provider>> {
        Ok(self.store.providers().await?.into_iter().map(provider).collect())
    }

    /// Checks the key by asking for the models before saving anything.
    pub async fn add_provider(&self, input: NewProvider) -> Result<Provider> {
        let NewProvider { vendor, key, base_url } = input;
        let key = given(vendor, key)?;
        let mut row = ProviderRow {
            id: String::new(),
            vendor,
            access: Access::ApiKey,
            label: vendor_name(vendor).to_owned(),
            base_url: address(vendor, base_url)?,
            key: None,
            key_hint: None,
            status: None,
        };
        self.set_key(&mut row, key);
        let status = self.checked(&row).await?;

        let _alone = self.saving.lock().await;
        let taken = self.store.providers().await?;
        row.id = numbered(vendor.as_str(), "-", |id| taken.iter().any(|row| row.id == id));
        // Two providers with one name cannot be told apart in a list.
        row.label = numbered(&row.label, " ", |label| taken.iter().any(|row| row.label.eq_ignore_ascii_case(label)));
        let id = row.id.clone();
        self.store.put_provider(row).await?;
        self.store.save_status(&id, status).await?;
        self.provider(&id).await
    }

    /// Another key for the same address, checked before it takes the place of the old one.
    pub async fn patch_provider(&self, id: &str, patch: ProviderPatch) -> Result<Provider> {
        let mut row = self.row(id).await?;
        if row.access == Access::Subscription {
            return Err(Error::invalid("provider_has_no_key"));
        }
        let key = given(row.vendor, Some(patch.key))?;
        self.set_key(&mut row, key);
        let status = self.checked(&row).await?;

        let _alone = self.saving.lock().await;
        self.row(id).await?; // Removed during the check, it does not come back.
        self.store.put_provider(row).await?;
        self.store.save_status(id, status).await?;
        self.provider(id).await
    }

    /// The plan takes part in the debates, unless one of its models already does.
    pub async fn take_part(&self, plan: Provider) -> Result<()> {
        let mut agents = self.store.agents().await?;
        agents.retain(|agent| !agent.deleted);
        if agents.iter().any(|agent| agent.provider_id == plan.id) {
            return Ok(());
        }
        // Claude Code, Codex and Antigravity are the tools: Claude, GPT and Gemini are who speaks.
        let name = match plan.vendor {
            Vendor::Openai => "GPT",
            Vendor::Google => "Gemini",
            _ => plan.label.split(' ').next().unwrap_or_default(),
        };
        let name = numbered(name, " ", |name| agents.iter().any(|agent| agent.name.eq_ignore_ascii_case(name)));
        let agent = NewAgent { name, provider_id: plan.id, model: None, effort: None };
        self.store.create_agent(agent).await.map(drop)
    }

    pub async fn refresh(&self, provider_id: &str) -> Result<Provider> {
        self.refresh_after(provider_id, None).await
    }

    /// `failure`: why a question was just refused. The provider may know nothing of it: with a key, it only lists its
    /// models, which works without credit. The failure then holds until the next check.
    async fn refresh_after(&self, provider_id: &str, failure: Option<Note>) -> Result<Provider> {
        let row = self.row(provider_id).await?;
        let mut status = self.check(&row).await;
        if let Some(note) = failure.filter(|_| status.state == ProviderState::Ok) {
            status = ProviderStatus { state: state_after(&note), detail: Some(note), ..status };
        }
        let _alone = self.saving.lock().await;
        let now = self.row(provider_id).await?;
        // Whoever changed the key meanwhile had the new one checked.
        if now.key == row.key {
            self.store.save_status(provider_id, status).await?;
        }
        self.provider(provider_id).await
    }

    /// Refreshes, in the background, the providers not asked for `max_age`.
    pub fn refresh_stale(&self, max_age: Duration) {
        let engine = self.clone();
        self.tasks.spawn(async move {
            let rows = match engine.store.providers().await {
                Ok(rows) => rows,
                Err(e) => return tracing::error!(error = ?e, "cannot list the providers"),
            };
            let limit = now() - Millis::try_from(max_age.as_millis()).unwrap_or(Millis::MAX);
            for row in rows {
                if row.status.is_none_or(|status| status.checked_at < limit) {
                    engine.refresh_soon(row.id, None);
                }
            }
        });
    }

    /// Does nothing when it is already being asked: a whole debate can run out of quota at once.
    pub(crate) fn refresh_soon(&self, provider_id: String, failure: Option<Note>) {
        let Ok(run) = self.run(&provider_id) else { return };
        let engine = self.clone();
        self.tasks.spawn(async move {
            let refreshed = run.token().run_until_cancelled(engine.refresh_after(&provider_id, failure)).await;
            if let Some(Err(e)) = refreshed {
                tracing::error!(error = ?e, provider_id, "cannot refresh a provider");
            }
        });
    }

    pub(crate) async fn row(&self, id: &str) -> Result<ProviderRow> {
        self.store.provider(id).await?.ok_or_else(|| Error::not_found("provider_not_found"))
    }

    async fn provider(&self, id: &str) -> Result<Provider> {
        Ok(provider(self.row(id).await?))
    }

    fn set_key(&self, row: &mut ProviderRow, key: Option<String>) {
        row.key_hint = key.as_deref().and_then(hint);
        row.key = key.map(|key| self.secrets.seal(&key));
    }

    async fn check(&self, row: &ProviderRow) -> ProviderStatus {
        let Some(target) = self.target(row) else {
            return ProviderStatus::new(ProviderState::SignedOut, Some(Note::new("key_unreadable")));
        };
        match (self.backends)(row.vendor, row.access) {
            Some(backend) => backend.status(&target).await,
            None => ProviderStatus::new(ProviderState::Missing, None),
        }
    }

    /// Status of a provider about to be saved, refused unless it answers. Out of quota is an answer.
    async fn checked(&self, row: &ProviderRow) -> Result<ProviderStatus> {
        let status = self.check(row).await;
        let fallback = match status.state {
            ProviderState::Ok | ProviderState::Limited => return Ok(status),
            ProviderState::SignedOut => Note::new("agent_signed_out"),
            _ => Note::new("agent_unreachable"),
        };
        Err(Error { kind: ErrorKind::Invalid, note: status.detail.unwrap_or(fallback), cause: None })
    }
}

fn vendor_name(vendor: Vendor) -> &'static str {
    match vendor {
        Vendor::Anthropic => "Anthropic",
        Vendor::Openai => "OpenAI",
        Vendor::Google => "Google",
        Vendor::Meta => "Meta",
        Vendor::Xai => "xAI",
        Vendor::Mistral => "Mistral",
        Vendor::Openrouter => "OpenRouter",
        Vendor::Custom => "Custom",
    }
}

fn provider(row: ProviderRow) -> Provider {
    let status = row.status.unwrap_or_else(|| ProviderStatus::new(ProviderState::Unchecked, None));
    let tool = cli::TOOLS.iter().find(|tool| row.access == Access::Subscription && tool.vendor == row.vendor);
    Provider {
        id: row.id,
        vendor: row.vendor,
        access: row.access,
        label: tool.map_or(row.label, |tool| tool.label.to_owned()),
        base_url: row.base_url,
        key_hint: row.key_hint,
        state: status.state,
        detail: status.detail,
        plan: status.plan,
        limits: status.limits,
        models: status.models,
        default_model: status.default_model,
        install_command: tool.map(|tool| tool.install.to_owned()),
        login_command: tool.map(|tool| tool.login.to_owned()),
    }
}

/// Only a server of one's own may need no key.
fn given(vendor: Vendor, key: Option<String>) -> Result<Option<String>> {
    let key = filled(key);
    if key.is_none() && vendor != Vendor::Custom { Err(Error::invalid("key_required")) } else { Ok(key) }
}

fn filled(value: Option<String>) -> Option<String> {
    value.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

/// Address of a custom server. The other vendors have their own. Everyone can read it, so it holds no password.
fn address(vendor: Vendor, base_url: Option<String>) -> Result<Option<String>> {
    if api::default_base_url(vendor).is_some() {
        return Ok(None);
    }
    let url = filled(base_url).ok_or_else(|| Error::invalid("base_url_required"))?;
    let parsed = reqwest::Url::parse(&url).ok().filter(|url| matches!(url.scheme(), "http" | "https"));
    let parsed = parsed.ok_or_else(|| Error::invalid("base_url_invalid"))?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(Error::invalid("base_url_has_password"));
    }
    Ok(Some(url.trim_end_matches('/').to_owned()))
}

/// Last characters of a key, when it is long enough to spare them.
fn hint(key: &str) -> Option<String> {
    let count = key.chars().count();
    (count >= 12).then(|| key.chars().skip(count - 4).collect())
}

/// `openai`, then `openai-2`…
fn numbered(base: &str, separator: &str, taken: impl Fn(&str) -> bool) -> String {
    let mut name = base.to_owned();
    let mut number = 1;
    while taken(&name) {
        number += 1;
        name = format!("{base}{separator}{number}");
    }
    name
}
