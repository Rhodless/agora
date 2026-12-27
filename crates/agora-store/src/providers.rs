use std::ops::RangeInclusive;

use agora_types::*;
use rusqlite::{OptionalExtension, Row, Transaction, params};

use crate::people::clean_name;
use crate::settings::forget_synthesizer;
use crate::text::limited;
use crate::{Error, Result, Store, new_id, now, row};

const MAX_INSTRUCTIONS: usize = 4000;
const MAX_MODEL: usize = 200;
const TIMEOUT_S: RangeInclusive<u32> = 30..=1800;

/// What a provider said last time it was asked. The only source of truth for "is it up?".
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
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

impl ProviderStatus {
    /// Asked just now, and nothing more to say about it.
    pub fn new(state: ProviderState, detail: Option<Note>) -> Self {
        Self {
            state,
            detail,
            plan: None,
            limits: Vec::new(),
            models: Vec::new(),
            default_model: None,
            efforts: Vec::new(),
            checked_at: now(),
        }
    }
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
        self.read(|tx| {
            let mut query = tx.prepare_cached("SELECT * FROM providers ORDER BY created_at, rowid")?;
            let providers = query.query_map([], read_provider)?.collect::<rusqlite::Result<_>>()?;
            Ok(providers)
        })
        .await
    }

    pub async fn provider(&self, id: &str) -> Result<Option<ProviderRow>> {
        let id = id.to_owned();
        self.read(move |tx| find_provider(tx, &id)).await
    }

    /// Inserts or replaces everything but the status.
    pub async fn put_provider(&self, row: ProviderRow) -> Result<()> {
        let label = clean_name(&row.label)?;
        self.write(move |tx, events| {
            tx.execute(
                "INSERT INTO providers (id, vendor, access, label, base_url, key, key_hint, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT (id) DO UPDATE SET vendor = excluded.vendor, access = excluded.access, label = excluded.label,
                   base_url = excluded.base_url, key = excluded.key, key_hint = excluded.key_hint",
                params![
                    row.id,
                    row.vendor.as_str(),
                    row.access.as_str(),
                    label,
                    row.base_url,
                    row.key,
                    row.key_hint,
                    now()
                ],
            )?;
            events.push(Event::Agents);
            Ok(())
        })
        .await
    }

    /// Keeps the last known models when the new status has none. Emits `agents` when something people see changed.
    pub async fn save_status(&self, id: &str, mut status: ProviderStatus) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let old = need_provider(tx, &id)?.status;
            if let Some(old) = old.as_ref().filter(|_| status.models.is_empty()) {
                status.models.clone_from(&old.models);
                status.default_model.clone_from(&old.default_model);
                status.efforts.clone_from(&old.efforts);
            }
            tx.execute("UPDATE providers SET status = ?1 WHERE id = ?2", (row::to_json(&status), id))?;
            if old.is_none_or(|old| old != ProviderStatus { checked_at: old.checked_at, ..status }) {
                events.push(Event::Agents);
            }
            Ok(())
        })
        .await
    }

    /// `provider_in_use` while an agent relies on it.
    pub async fn delete_provider(&self, id: &str) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let user =
                "SELECT name FROM agents WHERE provider_id = ?1 AND deleted_at IS NULL ORDER BY position LIMIT 1";
            if let Some(agent) = tx.query_row(user, [&id], |r| r.get::<_, String>(0)).optional()? {
                return Err(Error::conflict("provider_in_use").with("agent", agent));
            }
            if tx.execute("DELETE FROM providers WHERE id = ?1", [id])? == 0 {
                return Err(Error::not_found("provider_not_found"));
            }
            events.push(Event::Agents);
            Ok(())
        })
        .await
    }

    /// Every agent in order, deleted ones last. Availability comes from the provider's last status.
    pub async fn agents(&self) -> Result<Vec<Agent>> {
        self.read(|tx| {
            let mut query =
                tx.prepare_cached(&format!("{SELECT_AGENT} ORDER BY a.deleted_at IS NOT NULL, a.position, a.rowid"))?;
            let agents = query.query_map([], read_agent)?.collect::<rusqlite::Result<_>>()?;
            Ok(agents)
        })
        .await
    }

    pub async fn create_agent(&self, agent: NewAgent) -> Result<Agent> {
        self
            .write(move |tx, events| {
                let id = new_id();
                let name = free_name(tx, &agent.name, &id)?;
                let provider = need_provider(tx, &agent.provider_id)?;
                let model = clean_model(agent.model)?;
                let effort = agent.effort.filter(|e| !e.is_empty());
                check_effort(&provider, model.as_deref(), effort.as_deref())?;
                let instructions = clean_instructions(&agent.instructions)?;
                tx.execute(
                    "INSERT INTO agents (id, name, provider_id, vendor, model, effort, instructions, position, created_at)
                     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, coalesce(max(position) + 1, 0), ?8 FROM agents WHERE deleted_at IS NULL",
                    params![id, name, provider.id, provider.vendor.as_str(), model, effort, instructions, now()],
                )?;
                events.push(Event::Agents);
                live_agent(tx, &id)
            })
            .await
    }

    /// Changing the model resets an effort the new model does not accept. Changing the provider resets the model too,
    /// unless the patch names one. `position` moves the agent and shifts the others.
    pub async fn patch_agent(&self, id: &str, patch: AgentPatch) -> Result<Agent> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            let before = live_agent(tx, &id)?;
            write_agent(tx, before, patch)?;
            events.push(Event::Agents);
            live_agent(tx, &id)
        })
        .await
    }

    /// Old messages keep their author: the agent is hidden, not erased.
    pub async fn delete_agent(&self, id: &str) -> Result<()> {
        let id = id.to_owned();
        self.write(move |tx, events| {
            live_agent(tx, &id)?;
            tx.execute("UPDATE agents SET deleted_at = ?1 WHERE id = ?2", (now(), &id))?;
            events.push(Event::Agents);
            if forget_synthesizer(tx, &id)? {
                events.push(Event::Settings);
            }
            Ok(())
        })
        .await
    }
}

const SELECT_AGENT: &str = "SELECT a.*, p.status AS provider_status, p.access AS provider_access FROM agents a LEFT JOIN providers p ON p.id = a.provider_id";

fn read_provider(row: &Row<'_>) -> rusqlite::Result<ProviderRow> {
    Ok(ProviderRow {
        id: row.get("id")?,
        vendor: row::text(row, "vendor")?,
        access: row::text(row, "access")?,
        label: row.get("label")?,
        base_url: row.get("base_url")?,
        key: row.get("key")?,
        key_hint: row.get("key_hint")?,
        status: read_status(row, "status"),
    })
}

/// A status is only a memory of the last check: one written by another version reads as "never asked".
fn read_status(row: &Row<'_>, column: &str) -> Option<ProviderStatus> {
    row::json(row, column).ok().flatten()
}

fn read_agent(row: &Row<'_>) -> rusqlite::Result<Agent> {
    let (enabled, deleted) = (row.get("enabled")?, row.get::<_, Option<Millis>>("deleted_at")?.is_some());
    let model: Option<String> = row.get("model")?;
    let status = read_status(row, "provider_status");
    // A command line tool knows its own default. An API has to be told a model.
    let access: Option<String> = row.get("provider_access")?;
    let needs_model = model.is_none() && access.as_deref() == Some(Access::ApiKey.as_str());
    let unavailable = match (deleted, enabled) {
        (true, _) => Some(Note::new("agent_deleted")),
        (_, false) => Some(Note::new("agent_disabled")),
        _ => why_unavailable(status, needs_model),
    };
    Ok(Agent {
        id: row.get("id")?,
        name: row.get("name")?,
        provider_id: row.get("provider_id")?,
        vendor: row::text(row, "vendor")?,
        model,
        effort: row.get("effort")?,
        instructions: row.get("instructions")?,
        timeout_s: row.get("timeout_s")?,
        enabled,
        position: row.get("position")?,
        available: unavailable.is_none(),
        unavailable,
        deleted,
    })
}

/// Why the provider keeps an agent from answering. `needs_model`: the agent has none, and the provider has to be told one.
fn why_unavailable(status: Option<ProviderStatus>, needs_model: bool) -> Option<Note> {
    match status {
        Some(status) if status.state == ProviderState::Ok => {
            (needs_model && status.default_model.is_none()).then(|| Note::new("agent_no_model"))
        }
        Some(ProviderStatus { detail: Some(detail), .. }) => Some(detail),
        _ => Some(Note::new("provider_unavailable")),
    }
}

fn find_provider(tx: &Transaction<'_>, id: &str) -> Result<Option<ProviderRow>> {
    Ok(tx.query_row("SELECT * FROM providers WHERE id = ?1", [id], read_provider).optional()?)
}

fn need_provider(tx: &Transaction<'_>, id: &str) -> Result<ProviderRow> {
    find_provider(tx, id)?.ok_or_else(|| Error::not_found("provider_not_found"))
}

/// `agent_not_found` when the agent does not exist or was deleted.
pub(crate) fn live_agent(tx: &Transaction<'_>, id: &str) -> Result<Agent> {
    let query = format!("{SELECT_AGENT} WHERE a.id = ?1 AND a.deleted_at IS NULL");
    tx.query_row(&query, [id], read_agent).optional()?.ok_or_else(|| Error::not_found("agent_not_found"))
}

fn write_agent(tx: &Transaction<'_>, before: Agent, patch: AgentPatch) -> Result<()> {
    let id = &before.id;
    let name = patch.name.map_or(Ok(before.name), |name| free_name(tx, &name, id))?;
    let instructions = patch.instructions.map_or(Ok(before.instructions), |text| clean_instructions(&text))?;
    let timeout_s = patch.timeout_s.unwrap_or(before.timeout_s);
    if !TIMEOUT_S.contains(&timeout_s) {
        let refused = Error::invalid("timeout_out_of_range");
        return Err(refused.with("min", TIMEOUT_S.start()).with("max", TIMEOUT_S.end()));
    }
    let provider = need_provider(tx, patch.provider_id.as_deref().unwrap_or(&before.provider_id))?;
    let same_provider = provider.id == before.provider_id;
    let model = match patch.model {
        Some(model) => clean_model(model)?,
        None => before.model.clone().filter(|_| same_provider),
    };
    let effort = match patch.effort {
        Some(effort) => {
            let effort = effort.filter(|e| !e.is_empty());
            check_effort(&provider, model.as_deref(), effort.as_deref())?;
            effort
        }
        None if same_provider && model == before.model => before.effort,
        None => before.effort.filter(|e| check_effort(&provider, model.as_deref(), Some(e)).is_ok()),
    };
    tx.execute(
        "UPDATE agents SET name = ?1, provider_id = ?2, vendor = ?3, model = ?4, effort = ?5, instructions = ?6, timeout_s = ?7,
           enabled = ?8 WHERE id = ?9",
        params![
            name,
            provider.id,
            provider.vendor.as_str(),
            model,
            effort,
            instructions,
            timeout_s,
            patch.enabled.unwrap_or(before.enabled),
            id,
        ],
    )?;
    match patch.position {
        Some(position) => move_agent(tx, id, position),
        None => Ok(()),
    }
}

fn move_agent(tx: &Transaction<'_>, id: &str, position: u32) -> Result<()> {
    let mut query =
        tx.prepare("SELECT id FROM agents WHERE deleted_at IS NULL AND id <> ?1 ORDER BY position, rowid")?;
    let mut ids: Vec<String> = query.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    ids.insert(ids.len().min(position as usize), id.to_owned());
    for (position, id) in (0_u32..).zip(&ids) {
        tx.execute("UPDATE agents SET position = ?1 WHERE id = ?2", (position, id))?;
    }
    Ok(())
}

/// Agents call each other by name in a debate, and `@Agents` calls them all: two may not share a name.
fn free_name(tx: &Transaction<'_>, raw: &str, id: &str) -> Result<String> {
    let name = clean_name(raw)?;
    let taken =
        "SELECT EXISTS (SELECT 1 FROM agents WHERE name = ?1 COLLATE NOCASE AND id <> ?2 AND deleted_at IS NULL)";
    if name.eq_ignore_ascii_case(ALL_AGENTS) || tx.query_row(taken, (&name, id), |r| r.get(0))? {
        return Err(Error::conflict("agent_name_taken").with("name", name));
    }
    Ok(name)
}

/// The id ends up on a command line: a leading dash would read as an option.
fn clean_model(raw: Option<String>) -> Result<Option<String>> {
    let Some(model) = raw.map(|m| m.trim().to_owned()).filter(|m| !m.is_empty()) else { return Ok(None) };
    let allowed = |b: u8| b.is_ascii_alphanumeric() || b"._:/@+-".contains(&b);
    if model.len() > MAX_MODEL || model.starts_with('-') || !model.bytes().all(allowed) {
        return Err(Error::invalid("model_invalid"));
    }
    Ok(Some(model))
}

/// A model the provider does not list, typed by hand, may use any level the provider knows.
fn check_effort(provider: &ProviderRow, model: Option<&str>, effort: Option<&str>) -> Result<()> {
    let Some(effort) = effort else { return Ok(()) };
    let status = provider.status.as_ref();
    let known = status.and_then(|s| {
        let id = model.or(s.default_model.as_deref())?;
        s.models.iter().find(|m| m.id == id)
    });
    let efforts = known.map(|m| &m.efforts).or(status.map(|s| &s.efforts));
    if efforts.is_some_and(|all| all.iter().any(|e| e == effort)) {
        return Ok(());
    }
    let name = known.map(|m| m.name.as_str()).or(model).unwrap_or(&provider.label);
    Err(Error::invalid("effort_unsupported").with("model", name).with("effort", effort))
}

fn clean_instructions(text: &str) -> Result<String> {
    limited(text, MAX_INSTRUCTIONS, "instructions_too_long")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model(id: &str, efforts: &[&str]) -> Model {
        Model {
            id: id.into(),
            name: id.to_uppercase(),
            description: String::new(),
            efforts: efforts.iter().map(|e| (*e).to_owned()).collect(),
            default_effort: None,
            legacy: false,
        }
    }

    fn status(state: ProviderState) -> ProviderStatus {
        ProviderStatus {
            state,
            detail: None,
            plan: None,
            limits: vec![],
            models: vec![model("big", &["low", "max"]), model("small", &["low"])],
            default_model: Some("small".into()),
            efforts: vec!["low".into(), "high".into()],
            checked_at: 1,
        }
    }

    fn row(id: &str, vendor: Vendor) -> ProviderRow {
        ProviderRow {
            id: id.into(),
            vendor,
            access: Access::ApiKey,
            label: id.into(),
            base_url: None,
            key: Some("sealed".into()),
            key_hint: None,
            status: None,
        }
    }

    fn agent(name: &str) -> NewAgent {
        NewAgent {
            name: name.into(),
            provider_id: "p".into(),
            model: Some("big".into()),
            effort: Some("max".into()),
            instructions: String::new(),
        }
    }

    async fn store() -> Store {
        let store = Store::memory().unwrap();
        store.put_provider(row("p", Vendor::Openai)).await.unwrap();
        store.save_status("p", status(ProviderState::Ok)).await.unwrap();
        store
    }

    fn code<T>(result: Result<T>) -> String {
        result.err().expect("refused").note.code
    }

    #[tokio::test]
    async fn a_status_keeps_the_last_known_models_and_is_announced_once() {
        let store = store().await;
        let mut events = store.events();
        store.save_status("p", ProviderStatus { checked_at: 2, ..status(ProviderState::Ok) }).await.unwrap();
        assert!(events.try_recv().is_err(), "only the date changed");
        assert_eq!(store.provider("p").await.unwrap().unwrap().status.unwrap().checked_at, 2);

        let down = ProviderStatus {
            models: vec![],
            default_model: None,
            efforts: vec![],
            ..status(ProviderState::Unreachable)
        };
        store.save_status("p", down).await.unwrap();
        assert_eq!(events.try_recv().unwrap(), Event::Agents);
        let kept = store.provider("p").await.unwrap().unwrap().status.unwrap();
        assert_eq!(kept, status(ProviderState::Unreachable));

        // Changing the key does not forget the status.
        store.put_provider(ProviderRow { key: None, ..row("p", Vendor::Openai) }).await.unwrap();
        let after = store.providers().await.unwrap().remove(0);
        assert!(after.key.is_none() && after.status.is_some());
        assert_eq!(code(store.save_status("ghost", status(ProviderState::Ok)).await), "provider_not_found");
    }

    #[tokio::test]
    async fn an_agent_is_available_when_its_provider_answers() {
        let store = store().await;
        let id = store.create_agent(agent("Codex")).await.unwrap().id;
        let reason = async || {
            let agent = store.agents().await.unwrap().remove(0);
            assert_eq!(agent.available, agent.unavailable.is_none());
            agent.unavailable.map(|n| n.code)
        };
        assert_eq!(reason().await, None);
        let limited = ProviderStatus { detail: Some(Note::new("out_of_quota")), ..status(ProviderState::Limited) };
        store.save_status("p", limited).await.unwrap();
        assert_eq!(reason().await.as_deref(), Some("out_of_quota"));
        store.save_status("p", status(ProviderState::Missing)).await.unwrap();
        assert_eq!(reason().await.as_deref(), Some("provider_unavailable"));
        // A server that never listed any model: the agent has to name one.
        store.put_provider(row("bare", Vendor::Custom)).await.unwrap();
        store.save_status("bare", ProviderStatus::new(ProviderState::Ok, None)).await.unwrap();
        let bare = |model: Option<&str>| AgentPatch {
            provider_id: Some("bare".into()),
            model: Some(model.map(str::to_owned)),
            effort: Some(None),
            ..Default::default()
        };
        store.patch_agent(&id, bare(None)).await.unwrap();
        assert_eq!(reason().await.as_deref(), Some("agent_no_model"));
        store.patch_agent(&id, bare(Some("typed-by-hand"))).await.unwrap();
        assert_eq!(reason().await, None);
        store.patch_agent(&id, AgentPatch { enabled: Some(false), ..Default::default() }).await.unwrap();
        assert_eq!(reason().await.as_deref(), Some("agent_disabled"));
    }

    #[tokio::test]
    async fn the_effort_follows_the_model() {
        let store = store().await;
        let id = store.create_agent(agent("Codex")).await.unwrap().id;
        let patch = async |model: Option<&str>, effort: Option<&str>| {
            let model = model.map(|m| Some(m.to_owned()).filter(|m| m != "default"));
            let effort = effort.map(|e| Some(e.to_owned()));
            let patched = store.patch_agent(&id, AgentPatch { model, effort, ..Default::default() }).await;
            patched.map(|a| (a.model, a.effort))
        };
        let got = |model: &str, effort: &str| {
            let some = |s: &str| Some(s.to_owned()).filter(|s| !s.is_empty());
            (some(model), some(effort))
        };
        assert_eq!(patch(Some("small"), None).await.unwrap(), got("small", ""));
        assert_eq!(patch(None, Some("low")).await.unwrap(), got("small", "low"));
        assert_eq!(patch(Some("big"), None).await.unwrap(), got("big", "low"));
        assert_eq!(code(patch(Some("small"), Some("max")).await), "effort_unsupported");
        // Not listed: the provider's own levels count. No model: those of the default one.
        assert_eq!(patch(Some("org/new:1"), Some("high")).await.unwrap(), got("org/new:1", "high"));
        assert_eq!(patch(Some("default"), None).await.unwrap(), got("", ""));
        assert_eq!(code(patch(Some("--help"), None).await), "model_invalid");
        assert_eq!(code(patch(Some("a b"), None).await), "model_invalid");
    }

    #[tokio::test]
    async fn changing_the_provider_changes_the_vendor_and_drops_the_model() {
        let store = store().await;
        store.put_provider(row("q", Vendor::Anthropic)).await.unwrap();
        let id = store.create_agent(agent("Codex")).await.unwrap().id;
        let to = |provider: &str| AgentPatch { provider_id: Some(provider.into()), ..Default::default() };
        let moved = store.patch_agent(&id, to("q")).await.unwrap();
        assert_eq!((moved.vendor, moved.model, moved.effort), (Vendor::Anthropic, None, None));
        assert!(!moved.available, "never asked");
        assert_eq!(code(store.patch_agent(&id, to("ghost")).await), "provider_not_found");
        assert_eq!(code(store.delete_provider("q").await), "provider_in_use");
        store.delete_provider("p").await.unwrap();
        store.delete_agent(&id).await.unwrap();
        store.delete_provider("q").await.unwrap();
        assert_eq!(store.agents().await.unwrap()[0].vendor, Vendor::Anthropic);
    }

    #[tokio::test]
    async fn agents_move_and_leave_without_disturbing_the_others() {
        let store = store().await;
        let mut ids = vec![];
        for name in ["A", "B", "C"] {
            ids.push(store.create_agent(agent(name)).await.unwrap().id);
        }
        let order = async || store.agents().await.unwrap().iter().map(|a| a.name.clone()).collect::<String>();
        let to = |position| AgentPatch { position: Some(position), ..Default::default() };
        store.patch_agent(&ids[2], to(0)).await.unwrap();
        assert_eq!(order().await, "CAB");
        store.patch_agent(&ids[2], to(99)).await.unwrap();
        assert_eq!(order().await, "ABC");

        store
            .patch_settings(SettingsPatch { synthesizer: Some(Some(ids[0].clone())), ..Default::default() })
            .await
            .unwrap();
        store.delete_agent(&ids[0]).await.unwrap();
        assert_eq!(order().await, "BCA");
        assert!(store.agents().await.unwrap()[2].deleted);
        assert_eq!(store.config().await.unwrap().settings.synthesizer, None);
        assert_eq!(store.names().await.unwrap()[&ids[0]], "A");
        assert_eq!(code(store.patch_agent(&ids[0], to(0)).await), "agent_not_found");
        assert_eq!(code(store.delete_agent(&ids[0]).await), "agent_not_found");
        store.create_agent(agent("A")).await.unwrap();
        assert_eq!(order().await, "BCAA");
    }

    #[tokio::test]
    async fn agents_are_validated() {
        let store = store().await;
        let id = store.create_agent(agent("Codex")).await.unwrap().id;
        assert_eq!(code(store.create_agent(agent("codex")).await), "agent_name_taken");
        assert_eq!(code(store.create_agent(agent("Agents")).await), "agent_name_taken");
        let renamed = AgentPatch { name: Some("CODEX".into()), ..Default::default() };
        assert_eq!(store.patch_agent(&id, renamed).await.unwrap().name, "CODEX");
        for (timeout, ok) in [(29, false), (30, true), (1800, true), (1801, false)] {
            let patch = AgentPatch { timeout_s: Some(timeout), ..Default::default() };
            assert_eq!(store.patch_agent(&id, patch).await.is_ok(), ok, "{timeout}");
        }
        let long = AgentPatch { instructions: Some("é".repeat(4001)), ..Default::default() };
        assert_eq!(code(store.patch_agent(&id, long).await), "instructions_too_long");
    }
}
