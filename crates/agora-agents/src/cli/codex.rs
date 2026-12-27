use std::path::Path;

use agora_store::ProviderStatus;
use agora_types::{Limit, Model, Note, ProviderState};
use serde_json::{Value, json};

use super::sandbox::Access;
use super::{Call, Host, Speech, Step, Tool, all_efforts, both, explain, failed, option, owned, text};
use crate::{AgentError, Ask};

pub(super) struct Codex;

/// Everything in Codex that acts on the machine or loads tools of others. `code_mode_host` stays: web search goes
/// through it, and its JavaScript has neither files nor terminal.
const OFF: &[&str] = &[
    "shell_tool",
    "unified_exec",
    "shell_snapshot",
    "apps",
    "plugins",
    "remote_plugin",
    "tool_suggest",
    "hooks",
    "multi_agent",
    "goals",
    "browser_use",
    "browser_use_external",
    "browser_use_full_cdp_access",
    "in_app_browser",
    "computer_use",
    "image_generation",
    "view_image",
    "skill_mcp_dependency_install",
    "workspace_dependencies",
    "sleep_tool",
    "daemon_auto_start",
];

impl Tool for Codex {
    const NAME: &'static str = "codex";
    const VARIABLE: &'static str = "AGORA_CODEX_BIN";
    const ACCESS: &'static Access = &Access {
        read: &[],
        write: &[".codex"],
        hide: &[
            ".codex/sessions",
            ".codex/history.jsonl",
            ".codex/memories",
            ".codex/attachments",
            ".codex/generated_images",
            ".codex/transcription-history",
            ".codex/dictation-history",
            ".codex/hooks.json",
            ".codex/skills",
            ".codex/plugins",
            ".codex/browser",
            ".codex/computer-use",
            ".codex/session_index",
            ".codex/.codex-global-state",
            ".codex/..codex-global-state",
            ".codex/shell_snapshots",
            ".codex/visualizations",
            // Its databases go to the working directory (CODEX_SQLITE_HOME): these hold the conversations of the person.
            ".codex/sqlite",
            ".codex/thread_history_",
            ".codex/logs_",
            ".codex/state_",
            ".codex/memories_",
            ".codex/goals_",
            ".codex/queue_",
            ".codex/turn_metadata_",
        ],
        settings: &[".codex/config.toml"],
        sessions: None,
        programs: &[],
        empty_home: None,
    };

    fn call(ask: &Ask, _prompt_file: &Path) -> Call {
        let effort =
            ask.effort.as_ref().map(|effort| format!("model_reasoning_effort={}", Value::from(effort.as_str())));
        let args = [
            owned(&["exec", "--json", "--skip-git-repo-check", "-s", "read-only", "--ephemeral"]),
            owned(&["--ignore-user-config", "--ignore-rules", "-c", "approval_policy=\"never\""]),
            owned(&["-c", "web_search=\"live\"", "-c", "agents.enabled=false"]),
            option("-c", effort.as_deref()),
            OFF.iter().flat_map(|feature| owned(&["--disable", feature])).collect(),
            option("-m", ask.model.as_deref()),
            owned(&["-"]),
        ];
        Call { args: args.concat(), input: both(ask), ..Call::default() }
    }

    fn reader() -> impl FnMut(&Value) -> Step + Send {
        let mut speech = Speech::default();
        let mut aside = String::new();
        move |event| match event["type"].as_str() {
            Some("item.completed") if event["item"]["type"] == "agent_message" => {
                let said = text(&event["item"]["text"]);
                // "Let me check…" is an aside, not the answer. It only serves if nothing else comes.
                if event["item"]["phase"] == "commentary" {
                    aside = said;
                    return Step::default();
                }
                speech.pause();
                speech.say(&said)
            }
            Some("turn.completed") => speech.end(&aside),
            Some("turn.failed") => Step::failed(event["error"]["message"].as_str().unwrap_or("turn.failed")),
            Some("error") => Step { incident: Some(text(&event["message"])), ..Step::default() },
            _ => Step::default(),
        }
    }

    async fn status(host: &Host) -> Result<ProviderStatus, AgentError> {
        let client = json!({"name": "agora", "title": "Agora", "version": env!("CARGO_PKG_VERSION")});
        let requests = [
            json!({"id": 1, "method": "initialize", "params": {"clientInfo": client}}),
            json!({"method": "initialized"}),
            json!({"id": 2, "method": "model/list", "params": {}}),
            json!({"id": 3, "method": "account/read", "params": {}}),
            json!({"id": 4, "method": "account/rateLimits/read"}),
        ];
        let is_answer = |event: &Value| event["id"].is_u64() && event["method"].is_null();
        let answers = host.converse(&["app-server"], &requests, is_answer, 4).await?;
        let of = |id: u64| answers.iter().find(|answer| answer["id"] == id).unwrap_or(&Value::Null);
        Ok(read_status(&of(2)["result"], &of(3)["result"], of(4)))
    }
}

fn read_status(catalog: &Value, account: &Value, usage: &Value) -> ProviderStatus {
    if account["account"].is_null() && account["requiresOpenaiAuth"] == true {
        return failed(Note::new("agent_signed_out"));
    }
    let listed = || catalog["data"].as_array().into_iter().flatten().filter(|model| model["hidden"] != true);
    let models: Vec<Model> = listed().map(read_model).collect();
    ProviderStatus {
        plan: account["account"]["planType"].as_str().map(str::to_owned),
        limits: ["primary", "secondary"]
            .iter()
            .filter_map(|name| read_limit(&usage["result"]["rateLimits"][name]))
            .collect(),
        efforts: all_efforts(&models),
        models,
        default_model: listed().find(|model| model["isDefault"] == true).map(|model| text(&model["id"])),
        ..read_state(&account["account"], usage)
    }
}

fn read_state(account: &Value, usage: &Value) -> ProviderStatus {
    // An account that pays by the token has no limits to read, and being refused them means nothing.
    if let (Some(error), true) = (usage["error"]["message"].as_str(), account["type"] == "chatgpt") {
        // The request names what it is about, which must not pass for the reason.
        return failed(explain(&error.replace("rate limits", "usage"), None));
    }
    if usage["result"]["ordinaryUsageAllowed"] == false {
        return failed(Note::new("agent_limited"));
    }
    ProviderStatus::new(ProviderState::Ok, None)
}

fn read_model(model: &Value) -> Model {
    let description = text(&model["description"]);
    let levels = model["supportedReasoningEfforts"].as_array().into_iter().flatten();
    Model {
        id: text(&model["id"]),
        name: text(&model["displayName"]),
        efforts: levels.map(|level| text(&level["reasoningEffort"])).collect(),
        default_effort: model["defaultReasoningEffort"].as_str().map(str::to_owned),
        legacy: model["upgrade"].is_string() || description.starts_with("Legacy"),
        description,
    }
}

fn read_limit(window: &Value) -> Option<Limit> {
    Some(Limit {
        window_minutes: window["windowDurationMins"].as_i64(),
        used_percent: window["usedPercent"].as_f64()?,
        resets_at: window["resetsAt"].as_i64().map(|seconds| seconds * 1000),
    })
}

#[cfg(test)]
mod tests {
    use super::super::tests::{ask, assert_reads, failure};
    use super::*;

    #[test]
    fn asides_are_left_out_unless_nothing_else_comes() {
        assert_reads::<Codex>(
            include_str!("fixtures/codex.jsonl"),
            "The latest release is **1.5.0** — see the café’s notes.",
        );
        let aside = r#"{"type":"item.completed","item":{"type":"agent_message","text":"Only this.","phase":"commentary"}}
{"type":"turn.completed"}"#;
        assert_reads::<Codex>(aside, "Only this.");
        assert_eq!(failure::<Codex>(include_str!("fixtures/codex-refused.jsonl")), "agent_model_refused");
    }

    #[test]
    fn the_effort_is_a_quoted_setting() {
        let args = Codex::call(&ask(Some("gpt-6-luna"), Some("max")), Path::new("/x")).args;
        assert!(args.windows(2).any(|args| args == ["-c", "model_reasoning_effort=\"max\""]));
        assert!(args.windows(2).any(|args| args == ["-m", "gpt-6-luna"]));
        assert!(args.windows(2).any(|args| args == ["--disable", "shell_tool"]));
    }

    #[test]
    fn the_status_lists_visible_models() {
        let said: Value = serde_json::from_str(include_str!("fixtures/codex-status.json")).unwrap();
        let status = read_status(&said["catalog"], &said["account"], &said["usage"]);
        assert_eq!((status.state, status.plan.as_deref()), (ProviderState::Ok, Some("plus")));
        assert_eq!(status.default_model.as_deref(), Some("gpt-6.2-sol"));
        let models: Vec<_> =
            status.models.iter().map(|m| (m.id.as_str(), m.default_effort.as_deref(), m.legacy)).collect();
        assert_eq!(
            models,
            [
                ("gpt-6.2-sol", Some("medium"), false),
                ("gpt-6-luna", Some("medium"), false),
                ("gpt-5.6-sol", Some("medium"), true),
            ]
        );
        assert_eq!(status.efforts, ["low", "medium", "high", "xhigh", "max", "ultra"]);
        assert_eq!(status.limits[0].resets_at, Some(1_798_390_358_000));
    }

    #[test]
    fn being_refused_the_limits_only_matters_for_a_subscription() {
        let refused = json!({"error": {"message": "codex account authentication required to read rate limits"}});
        let account = |kind: &str| json!({"account": {"type": kind}, "requiresOpenaiAuth": true});
        let state = |account: &Value, usage: &Value| read_status(&Value::Null, account, usage).state;
        assert_eq!(state(&account("chatgpt"), &refused), ProviderState::SignedOut);
        assert_eq!(state(&account("apiKey"), &refused), ProviderState::Ok);
        assert_eq!(state(&json!({"account": null, "requiresOpenaiAuth": true}), &refused), ProviderState::SignedOut);
        let used_up = json!({"result": {"ordinaryUsageAllowed": false}});
        assert_eq!(state(&account("chatgpt"), &used_up), ProviderState::Limited);
    }
}
