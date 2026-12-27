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
        let _asking: Vec<_> = cli::TOOLS.iter().map(|tool| self.run(tool.id, &self.closing)).collect();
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
        let NewProvider { vendor, label, key, base_url } = input;
        let key = filled(key);
        if key.is_none() && vendor != Vendor::Custom {
            return Err(Error::invalid("key_required"));
        }
        let mut row = ProviderRow {
            id: String::new(),
            vendor,
            access: Access::ApiKey,
            label: filled(label).unwrap_or_else(|| vendor_name(vendor).to_owned()),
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

    pub async fn patch_provider(&self, id: &str, patch: ProviderPatch) -> Result<Provider> {
        let mut row = self.row(id).await?;
        let ProviderPatch { label, key, base_url } = patch;
        let moved = key.is_some() || base_url.is_some();
        if moved && row.access == Access::Subscription {
            return Err(Error::invalid("provider_has_no_key"));
        }
        if base_url.is_some() {
            let address = address(row.vendor, base_url)?;
            // The key was given for the old address: another server would receive it in clear.
            if address != row.base_url {
                self.set_key(&mut row, None);
            }
            row.base_url = address;
        }
        if let Some(key) = key {
            let key = filled(Some(key));
            if key.is_none() && row.vendor != Vendor::Custom {
                return Err(Error::invalid("key_required"));
            }
            self.set_key(&mut row, key);
        }
        let status = if moved { Some(self.checked(&row).await?) } else { None };

        // Read again: during the check, someone may have renamed the provider or removed it.
        let _alone = self.saving.lock().await;
        let mut saved = self.row(id).await?;
        if let Some(label) = filled(label) {
            saved.label = label;
        }
        if moved {
            // Together, as they were checked: a key only goes to the address it was given for.
            saved = ProviderRow { label: saved.label, ..row };
        }
        self.store.put_provider(saved).await?;
        if let Some(status) = status {
            self.store.save_status(id, status).await?;
        }
        self.provider(id).await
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
        // Whoever changed the key or the address meanwhile had the new ones checked.
        if (&now.key, &now.base_url) == (&row.key, &row.base_url) {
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
        let Ok(run) = self.run(&provider_id, &self.closing) else { return };
        let engine = self.clone();
        self.tasks.spawn(async move {
            let refreshed = run.token.run_until_cancelled(engine.refresh_after(&provider_id, failure)).await;
            if let Some(Err(e)) = refreshed {
                tracing::error!(error = ?e, provider_id, "cannot refresh a provider");
            }
        });
    }

    async fn row(&self, id: &str) -> Result<ProviderRow> {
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
    let checked_at = row.status.as_ref().map(|s| s.checked_at);
    let status = row.status.unwrap_or_else(|| ProviderStatus::new(ProviderState::Unchecked, None));
    let tool = cli::TOOLS.iter().find(|tool| row.access == Access::Subscription && tool.vendor == row.vendor);
    Provider {
        id: row.id,
        vendor: row.vendor,
        access: row.access,
        label: row.label,
        base_url: row.base_url,
        key_hint: row.key_hint,
        state: status.state,
        detail: status.detail,
        plan: status.plan,
        limits: status.limits,
        models: status.models,
        default_model: status.default_model,
        efforts: status.efforts,
        install_command: tool.map(|tool| tool.install.to_owned()),
        login_command: tool.map(|tool| tool.login.to_owned()),
        checked_at,
    }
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
