use std::path::Path;

use agora_store::ProviderStatus;
use agora_types::{Model, Note, ProviderState};
use serde_json::Value;

use super::login::Login;
use super::sandbox::Access;
use super::{Call, Host, Step, Tool, both, claude, option, owned, rank, text};
use crate::backend::status_after;
use crate::{AgentError, Ask};

pub(super) struct Grok;

impl Tool for Grok {
    const NAME: &'static str = "grok";
    const VARIABLE: &'static str = "AGORA_GROK_BIN";
    const ACCESS: &'static Access = &Access {
        read: &[".grok/config.toml", ".grok/models_cache.json", ".grok/agent_id"],
        write: &[".grok/auth"],
        settings: &[],
        cache: None,
        folder: Some((
            ".grok",
            &["config.toml", "managed_config.toml", "AGENTS.md", "bin/", "downloads/", "hooks/", "plugins/", "skills/"],
        )),
        // It cannot be told to forget a conversation, and refuses to start when it cannot write it.
        sessions: Some(".grok/sessions"),
        programs: &[],
        empty_home: None,
    };
    const LOGIN: &'static Login = &Login {
        enter: &["login", "--device-auth"],
        leave: &["logout"],
        site: "accounts.x.ai",
        brings_code: false,
        only_choice: None,
        folder: ".grok",
        notes: None,
        access: Self::ACCESS,
    };

    fn call(ask: &Ask, prompt_file: &Path) -> Call {
        let args = [
            owned(&["--output-format", "streaming-messages-json", "--include-partial-messages", "--verbatim"]),
            owned(&[
                "--tools",
                "web_search",
                "--permission-mode",
                "dontAsk",
                "--no-plan",
                "--no-subagents",
                "--deny",
                "MCPTool",
            ]),
            owned(if ask.web { &[] } else { &["--disable-web-search"] }),
            option("--model", ask.model.as_deref()),
            option("--reasoning-effort", ask.effort.as_deref()),
            // The instructions go with the question: every account of the machine can read the arguments of a program.
            owned(&["--system-prompt-override", "Follow the instructions that open the message."]),
            owned(&["--prompt-file", &prompt_file.to_string_lossy()]),
        ];
        Call { args: args.concat(), file: both(ask), ..Call::default() }
    }

    fn reader() -> impl FnMut(&Value) -> Step + Send {
        claude::messages()
    }

    async fn status(host: &Host) -> Result<ProviderStatus, AgentError> {
        let (mut list, mut errors) = host.output(&["models"]).await?;
        if list.contains(SIGNED_OUT) {
            // It also says so when its token has expired, while it renews it.
            (list, errors) = host.output(&["models"]).await?;
        }
        // Only there once signed in. The list itself gives nothing but names.
        let details = std::fs::read(host.home.join(".grok/models_cache.json")).unwrap_or_default();
        let status = read_status(&list, &serde_json::from_slice(&details).unwrap_or_default());
        if status.models.is_empty() && status.state == ProviderState::Ok {
            return Err(host.gave_up(&errors, None));
        }
        Ok(status)
    }
}

const SIGNED_OUT: &str = "not authenticated";

/// Lines such as `* grok-4.6 (default)` and `- grok-4.5`, after a sentence about the account.
fn read_status(list: &str, details: &Value) -> ProviderStatus {
    let entries = || list.lines().filter_map(|line| line.trim().strip_prefix(['*', '-'])).map(str::trim);
    let id = |entry: &str| entry.split(' ').next().unwrap_or_default().to_owned();
    let models: Vec<Model> = entries().map(|entry| read_model(id(entry), details)).collect();
    let state = if list.contains(SIGNED_OUT) {
        status_after(Note::new("agent_signed_out"))
    } else {
        ProviderStatus::new(ProviderState::Ok, None)
    };
    ProviderStatus { models, default_model: entries().find(|entry| entry.ends_with("(default)")).map(id), ..state }
}

fn read_model(id: String, details: &Value) -> Model {
    let info = &details["models"][&id]["info"];
    let mut efforts: Vec<String> =
        info["reasoning_efforts"].as_array().into_iter().flatten().map(|level| text(&level["id"])).collect();
    efforts.sort_by_key(|level| rank(level));
    Model {
        name: info["name"].as_str().unwrap_or(&id).to_owned(),
        description: text(&info["description"]),
        default_effort: info["reasoning_effort"].as_str().filter(|_| !efforts.is_empty()).map(str::to_owned),
        efforts,
        legacy: false,
        id,
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{ask, failure};
    use super::*;

    #[test]
    fn a_signed_out_tool_says_so_everywhere() {
        assert_eq!(failure::<Grok>(include_str!("fixtures/grok-signed-out.jsonl")), "agent_signed_out");
        let status = read_status(include_str!("fixtures/grok-models.txt"), &Value::Null);
        assert_eq!(status.state, ProviderState::SignedOut);
        assert_eq!(status.default_model.as_deref(), Some("grok-4.6"));
    }

    #[test]
    fn the_question_goes_through_a_file() {
        let call = Grok::call(&ask(None, None), Path::new("/work/prompt.txt"));
        assert_eq!(call.file, "instructions\n\nquestion");
        assert!(!call.args.contains(&"instructions".to_owned()));
    }

    #[test]
    fn levels_come_from_the_catalog_weakest_first() {
        let details = serde_json::from_str(include_str!("fixtures/grok-cache.json")).unwrap();
        let status = read_status("Available models:\n  * grok-4.6 (default)\n  - grok-4.5\n", &details);
        assert_eq!(status.state, ProviderState::Ok);
        let models: Vec<_> = status.models.iter().map(|m| (m.name.as_str(), m.default_effort.as_deref())).collect();
        assert_eq!(models, [("Grok 4.6", Some("high")), ("grok-4.5", None)]);
    }
}
