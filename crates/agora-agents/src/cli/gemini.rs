use std::path::Path;

use agora_store::ProviderStatus;
use agora_types::{Limit, Model, Note, ProviderState};
use serde_json::{Value, json};

use super::login::Login;
use super::sandbox::{Access, KEYCHAIN};
use super::{Call, Host, LEVELS, Speech, Step, Tool, both, date, option, owned, rank, text};
use crate::backend::status_after;
use crate::{AgentError, Ask};

pub(super) struct Gemini;

/// Used when nobody chose a level: this tool has no name for "the model with its default level".
const DEFAULT_LEVEL: &str = "high";

impl Tool for Gemini {
    const NAME: &'static str = "agy";
    const VARIABLE: &'static str = "AGORA_GEMINI_BIN";
    const ACCESS: &'static Access = &Access {
        read: &[SCOPE],
        // Nothing else of `~/.gemini`: its settings open the whole disk, and personal conversations are in there.
        write: &[KEYCHAIN[0], KEYCHAIN[1], TOKEN],
        settings: &[],
        cache: None,
        folder: None,
        sessions: None,
        programs: &["/usr/bin/security"],
        empty_home: Some(&["Library", TOKEN, UNIFIED[0], UNIFIED[1]]),
    };
    const LOGIN: &'static Login = &Login {
        enter: &["login", "--no-browser"],
        leave: &["logout"],
        site: "accounts.google.com",
        brings_code: true,
        // It asks which plan to use even when there is a single one.
        only_choice: Some(("Enter plan number (1-1, or q to cancel):", "1")),
        folder: ".gemini/antigravity-cli",
        notes: None,
        // In the real home: what it writes in an empty one goes away with it.
        access: &Access {
            write: &[KEYCHAIN[0], KEYCHAIN[1], SCOPE, ".gemini/antigravity-cli"],
            empty_home: None,
            ..*Self::ACCESS
        },
    };

    fn call(ask: &Ask, _prompt_file: &Path) -> Call {
        let args = [
            owned(&["--output-format", "stream-json", "--no-server", "--sandbox", "--mode", "plan"]),
            owned(&["--disable-slash-commands", "--settings", &settings(ask.web)]),
            model(ask),
        ];
        Call { args: args.concat(), input: both(ask), ..Call::default() }
    }

    fn reader() -> impl FnMut(&Value) -> Step + Send {
        let mut speech = Speech::default();
        let mut current = Value::Null;
        move |event| {
            let (step, result) = (&event["step_update"], &event["result"]);
            match event["event"].as_str() {
                Some("step_update") if step["step_type"] == "agent_response" && step["text_delta"].is_string() => {
                    if step["step_index"] != current {
                        speech.pause();
                        current = step["step_index"].clone();
                    }
                    speech.say(&text(&step["text_delta"]))
                }
                Some("result") if result["status"] == "SUCCESS" => speech.end(&text(&result["response"])),
                Some("result") => {
                    let said = ["error", "response", "status"].map(|field| text(&result[field]));
                    Step::failed(said.into_iter().find(|reason| !reason.is_empty()).unwrap_or_default())
                }
                _ => Step::default(),
            }
        }
    }

    /// The tool does not say which model is its own default.
    async fn default_model(host: &Host) -> Result<Option<String>, AgentError> {
        Ok(list(host).await?.into_iter().next().map(|model| model.id))
    }

    async fn status(host: &Host) -> Result<ProviderStatus, AgentError> {
        let (models, usage) = tokio::join!(list(host), host.output(&["usage", "--json"]));
        let models = models?;
        let usage = usage.ok().and_then(|(usage, _)| serde_json::from_str(&usage).ok()).unwrap_or_default();
        Ok(read_status(models, &usage))
    }
}

/// Whose token it is, beside the keychain.
const SCOPE: &str = "Library/Application Support/Antigravity/credential-user-scope";

/// Where the tool keeps its token when the machine has no keychain.
const TOKEN: &str = ".gemini/antigravity-cli/antigravity-oauth-token";
/// Where a sign-in puts it now. The second file is empty, and yet the tool is signed out without it.
const UNIFIED: [&str; 2] = [
    ".gemini/antigravity-cli/antigravity-oauth-token-unified",
    ".gemini/antigravity-cli/antigravity-oauth-token-unified-session",
];

/// Web search is all that is left. It must run without asking, since nobody is there to approve. For this call only.
///
/// Without the web, no page can be opened, but nothing in this tool turns its search off: only the prompt does.
fn settings(web: bool) -> String {
    let mut deny = vec!["read_file(*)", "write_file(*)", "command(*)", "unsandboxed(*)", "execute_url(*)", "mcp(*)"];
    if !web {
        deny.push("read_url(*)");
    }
    json!({
        "toolPermission": "always-proceed",
        "allowNonWorkspaceAccess": false,
        "permissions": {"allow": [], "deny": deny},
    })
    .to_string()
}

/// The level is the end of the name: `gemini-helium-high` is the family `gemini-helium` at the level `high`.
fn split(id: &str) -> Option<(&str, &str)> {
    id.rsplit_once('-').filter(|(family, level)| family.starts_with("gemini-") && LEVELS.contains(level))
}

fn model(ask: &Ask) -> Vec<String> {
    let (model, effort) = (ask.model.as_deref(), ask.effort.as_deref());
    match model {
        Some(id) if split(id).is_some() => option("--model", model),
        // Every `gemini-` model listed so far has levels. One without will need the catalog here.
        Some(id) if id.starts_with("gemini-") => {
            option("--model", Some(&format!("{id}-{}", effort.unwrap_or(DEFAULT_LEVEL))))
        }
        _ => [option("--model", model), option("--effort", effort)].concat(),
    }
}

/// Never empty: a tool that lists nothing has said why instead.
async fn list(host: &Host) -> Result<Vec<Model>, AgentError> {
    let (list, errors) = host.output(&["models"]).await?;
    let models = read_models(&list);
    if models.is_empty() { Err(host.gave_up(&errors, None)) } else { Ok(models) }
}

/// Lines of `id<tab>name (Level)`, one per level, gathered by family.
fn read_models(list: &str) -> Vec<Model> {
    let mut models: Vec<Model> = Vec::new();
    for (id, name) in list.lines().filter_map(|line| line.split_once('\t')) {
        let Some((family, level)) = split(id) else { continue };
        match models.iter_mut().find(|model| model.id == family) {
            Some(model) => model.efforts.push(level.to_owned()),
            None => models.push(Model {
                id: family.to_owned(),
                name: name.split(" (").next().unwrap_or(name).trim().to_owned(),
                description: String::new(),
                efforts: vec![level.to_owned()],
                default_effort: None,
                legacy: false,
            }),
        }
    }
    for model in &mut models {
        model.efforts.sort_by_key(|level| rank(level));
        model.default_effort = model.efforts.iter().find(|level| *level == DEFAULT_LEVEL).cloned();
    }
    models
}

fn read_status(models: Vec<Model>, usage: &Value) -> ProviderStatus {
    let groups = usage["command"]["data"]["groups"].as_array().into_iter().flatten();
    // Models of other vendors have their own allowance, in another group.
    let ours = groups.filter(|group| text(&group["name"]).contains("Gemini"));
    let limits: Vec<Limit> =
        ours.flat_map(|group| group["buckets"].as_array().into_iter().flatten()).filter_map(read_limit).collect();
    let state = if limits.iter().any(|limit| limit.used_percent >= 100.0) {
        status_after(Note::new("agent_limited"))
    } else {
        ProviderStatus::new(ProviderState::Ok, None)
    };
    ProviderStatus { limits, default_model: models.first().map(|model| model.id.clone()), models, ..state }
}

fn read_limit(bucket: &Value) -> Option<Limit> {
    let window_minutes = match bucket["window"].as_str() {
        Some("weekly") => Some(10_080),
        Some("daily") => Some(1_440),
        _ => None,
    };
    let left = bucket["remaining_fraction"].as_f64()?;
    Some(Limit { window_minutes, used_percent: (1.0 - left) * 100.0, resets_at: date(&bucket["reset_time"]) })
}

#[cfg(test)]
mod tests {
    use super::super::tests::{ask, assert_reads, failure};
    use super::*;

    #[test]
    fn an_answer_is_complete() {
        assert_reads::<Gemini>(include_str!("fixtures/gemini.jsonl"), "Yes, SQLite is enough — à la carte.");
        assert_eq!(failure::<Gemini>(include_str!("fixtures/gemini-refused.jsonl")), "agent_model_refused");
    }

    #[test]
    fn the_question_goes_through_the_input() {
        let call = Gemini::call(&ask(None, None), Path::new("/x"));
        assert_eq!(call.input, "instructions\n\nquestion");
        assert!(!call.args.iter().any(|arg| arg.contains("instructions") || arg == "-p"));
    }

    #[test]
    fn the_level_is_part_of_the_name_and_never_sent_twice() {
        let flags = |name, effort| model(&ask(name, effort)).join(" ");
        assert_eq!(flags(Some("gemini-helium"), Some("low")), "--model gemini-helium-low");
        assert_eq!(flags(Some("gemini-helium"), None), "--model gemini-helium-high");
        assert_eq!(flags(Some("gemini-4-hydrogen-medium"), Some("low")), "--model gemini-4-hydrogen-medium");
        assert_eq!(flags(None, Some("low")), "--effort low");
        assert_eq!(flags(None, None), "");
    }

    #[test]
    fn only_the_web_is_allowed() {
        let settings: Value = serde_json::from_str(&settings(true)).unwrap();
        let denied = settings["permissions"]["deny"].as_array().unwrap();
        for tool in ["read_file(*)", "write_file(*)", "command(*)", "mcp(*)"] {
            assert!(denied.contains(&tool.into()), "{tool}");
        }
    }

    #[test]
    fn models_are_gathered_by_family() {
        let models = read_models(include_str!("fixtures/gemini-models.txt"));
        let names: Vec<_> = models.iter().map(|m| (m.id.as_str(), m.name.as_str())).collect();
        assert_eq!(names, [("gemini-helium", "Gemini Helium"), ("gemini-4-hydrogen", "Gemini Hydrogen")]);
        for model in models {
            assert_eq!(model.efforts, ["low", "medium", "high", "xhigh"]);
            assert_eq!(model.default_effort.as_deref(), Some("high"));
        }
    }

    #[test]
    fn an_empty_allowance_is_limited_and_keeps_its_models() {
        let usage = serde_json::from_str(include_str!("fixtures/gemini-usage.json")).unwrap();
        let status = read_status(read_models(include_str!("fixtures/gemini-models.txt")), &usage);
        assert_eq!(status.state, ProviderState::Limited);
        assert_eq!(status.default_model.as_deref(), Some("gemini-helium"));
        let weekly = Limit { window_minutes: Some(10_080), used_percent: 100.0, resets_at: Some(1_798_977_141_000) };
        assert_eq!(status.limits, [weekly]);
    }
}
