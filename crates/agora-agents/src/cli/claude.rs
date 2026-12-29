use std::path::Path;
use std::time::Duration;

use agora_store::ProviderStatus;
use agora_types::{Limit, Model, Note, ProviderState};
use serde_json::{Value, json};

use super::login::Login;
use super::sandbox::{Access, KEYCHAIN};
use super::{Call, Host, Speech, Step, Tool, date, option, owned, text};
use crate::backend::status_after;
use crate::{AgentError, Ask};

pub(super) struct Claude;

impl Tool for Claude {
    const NAME: &'static str = "claude";
    const VARIABLE: &'static str = "AGORA_CLAUDE_BIN";
    const IDLE: Option<Duration> = Some(Duration::from_secs(180));
    const ACCESS: &'static Access = &Access {
        read: &[".claude.json", ".claude/policy-limits.json", ".claude/remote-settings.json"],
        write: &[KEYCHAIN[0], KEYCHAIN[1], ".claude.lock", ".claude/.credentials"],
        settings: &[],
        // It asks Anthropic for its models each time it starts, and waits 1.5 seconds. When the answer is late, it falls
        // back on the last one, if it could keep it, or else on four names of its own.
        cache: Some(".claude/cache/model-catalog"),
        folder: None,
        sessions: None,
        programs: &["/usr/bin/security"],
        empty_home: None,
    };
    const LOGIN: &'static Login = &Login {
        enter: &["auth", "login"],
        leave: &["auth", "logout"],
        site: "claude.ai",
        brings_code: true,
        only_choice: None,
        folder: ".claude",
        notes: Some(".claude.json"),
        // It moves a new file into place, behind a lock, and notes the account in `.claude.json`.
        access: &Access { write: &[KEYCHAIN[0], KEYCHAIN[1], ".claude"], ..*Self::ACCESS },
    };

    fn call(ask: &Ask, prompt_file: &Path) -> Call {
        let tools: &[&str] = if ask.web { &["WebSearch", "--allowedTools", "WebSearch"] } else { &[""] };
        let args = [
            owned(&["-p", "--output-format", "stream-json", "--include-partial-messages", "--verbose", "--tools"]),
            owned(tools),
            owned(&[
                "--strict-mcp-config",
                "--setting-sources",
                "",
                "--disable-slash-commands",
                "--no-session-persistence",
            ]),
            option("--model", ask.model.as_deref()),
            option("--effort", ask.effort.as_deref()),
            owned(&["--system-prompt-file", &prompt_file.to_string_lossy()]),
        ];
        Call { args: args.concat(), input: ask.prompt.clone(), file: ask.system.clone() }
    }

    fn reader() -> impl FnMut(&Value) -> Step + Send {
        messages()
    }

    async fn status(host: &Host) -> Result<ProviderStatus, AgentError> {
        let request = |id: &str, subtype: &str| json!({"type": "control_request", "request_id": id, "request": {"subtype": subtype}});
        let args = [
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--tools",
            "",
            "--strict-mcp-config",
            "--setting-sources",
            "",
            "--no-session-persistence",
        ];
        let requests = [request("about", "initialize"), request("usage", "get_usage")];
        let answers =
            host.converse(&args, &requests, |event| event["type"] == "control_response", requests.len()).await?;
        let of = |id: &str| {
            let answer = answers.iter().find(|answer| answer["response"]["request_id"] == id);
            answer.map_or(&Value::Null, |answer| &answer["response"]["response"])
        };
        Ok(read_status(of("about"), of("usage")))
    }
}

/// The stream of the Messages API, as Claude Code prints it. Grok can speak it too.
pub(super) fn messages() -> impl FnMut(&Value) -> Step + Send {
    let mut speech = Speech::default();
    move |line| {
        let event = &line["event"];
        match (line["type"].as_str(), event["type"].as_str()) {
            // A message with a parent comes from a helper of the agent, not from the agent itself.
            (Some("stream_event"), _) if !line["parent_tool_use_id"].is_null() => Step::default(),
            (Some("stream_event"), Some("message_start")) => {
                speech.pause();
                Step::default()
            }
            (Some("stream_event"), Some("content_block_delta")) if event["delta"]["type"] == "text_delta" => {
                speech.say(&text(&event["delta"]["text"]))
            }
            (Some("stream_event"), Some("content_block_start")) => {
                let kind = event["content_block"]["type"].as_str().unwrap_or_default();
                Step { tool: kind.ends_with("tool_use"), ..Step::default() }
            }
            (Some("result"), _) if line["is_error"] == true => Step::failed(reason(line)),
            (Some("result"), _) => speech.end(&text(&line["result"])),
            _ => Step::default(),
        }
    }
}

fn reason(result: &Value) -> String {
    let errors = result["errors"].as_array().into_iter().flatten().map(text);
    let said: Vec<String> =
        std::iter::once(text(&result["result"])).chain(errors).filter(|sentence| !sentence.is_empty()).collect();
    if said.is_empty() { text(&result["subtype"]) } else { said.join(" ") }
}

fn read_status(about: &Value, usage: &Value) -> ProviderStatus {
    let account = &about["account"];
    if account["tokenSource"] == "none" && account["apiKeySource"].is_null() {
        return status_after(Note::new("agent_signed_out"));
    }
    let listed = about["models"].as_array().map(Vec::as_slice).unwrap_or_default();
    let (default, named): (Vec<&Value>, Vec<&Value>) = listed.iter().partition(|model| model["value"] == "default");
    let models: Vec<Model> = named.iter().map(|model| read_model(model)).collect();
    // "default" is not a model but an entry that says which one it stands for today.
    let default_model = default.first().and_then(|default| {
        named.iter().find(|model| model["resolvedModel"] == default["resolvedModel"]).map(|model| text(&model["value"]))
    });

    let limits = read_limits(&usage["rate_limits"]);
    let pays_beyond = usage["rate_limits"]["extra_usage"]["is_enabled"] == true;
    let state = if !pays_beyond && limits.iter().any(|limit| limit.used_percent >= 100.0) {
        status_after(Note::new("agent_limited"))
    } else {
        ProviderStatus::new(ProviderState::Ok, None)
    };
    ProviderStatus {
        plan: account["subscriptionType"].as_str().map(str::to_owned),
        limits,
        models,
        default_model,
        ..state
    }
}

fn read_model(model: &Value) -> Model {
    let (name, description) = (text(&model["displayName"]), text(&model["description"]));
    // Its own list says "Opus", and which one in the description: "Opus 5.6 · For complex work".
    let (name, description) = match description.split_once(" · ") {
        Some((full, rest)) if full.starts_with(&name) => (full.to_owned(), rest.to_owned()),
        _ => (name, description),
    };
    Model {
        id: text(&model["value"]),
        name,
        description,
        efforts: model["supportedEffortLevels"].as_array().into_iter().flatten().map(text).collect(),
        default_effort: None,
        legacy: model["overflow"] == true,
    }
}

/// Only the limits shared by all models: those of a single model would read as if the whole plan was used up.
fn read_limits(windows: &Value) -> Vec<Limit> {
    [("five_hour", 300), ("seven_day", 10_080)]
        .into_iter()
        .filter_map(|(name, minutes)| {
            let window = &windows[name];
            let used = window["utilization_precise"].as_f64().or(window["utilization"].as_f64())?;
            Some(Limit { window_minutes: Some(minutes), used_percent: used, resets_at: date(&window["resets_at"]) })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::super::tests::{ask, assert_reads, failure};
    use super::*;

    #[test]
    fn an_answer_is_complete_and_split_around_the_search() {
        let answer = "Let me check.\n\nThe current release is 26.15.0 (LTS) — “Lithium” 🚀.\n\nSource: https://nodejs.org/en/blog";
        assert_reads::<Claude>(include_str!("fixtures/claude.jsonl"), answer);
        assert_eq!(failure::<Claude>(include_str!("fixtures/claude-refused.jsonl")), "agent_model_refused");
    }

    #[test]
    fn the_question_goes_through_the_input_and_the_instructions_through_a_file() {
        let call = Claude::call(&ask(Some("haiku"), Some("low")), Path::new("/x"));
        assert!(call.args.ends_with(&owned(&["--system-prompt-file", "/x"])));
        assert_eq!(call.file, "instructions");
        assert!(call.args.windows(4).any(|args| args == ["--model", "haiku", "--effort", "low"]));
        assert!(!call.args.contains(&"question".to_owned()));
        assert_eq!(call.input, "question");
        assert!(!Claude::call(&ask(None, None), Path::new("/x")).args.contains(&"--model".to_owned()));
    }

    #[test]
    fn the_status_gives_the_plan_the_models_and_the_limits() {
        let said: Value = serde_json::from_str(include_str!("fixtures/claude-status.json")).unwrap();
        let status = read_status(&said["about"], &said["usage"]);
        assert_eq!(status.state, ProviderState::Ok);
        assert_eq!(status.plan.as_deref(), Some("Claude Team"));
        assert_eq!(status.default_model.as_deref(), Some("opus"));
        let models: Vec<_> = status.models.iter().map(|m| (m.id.as_str(), m.efforts.len(), m.legacy)).collect();
        assert_eq!(
            models,
            [
                ("opus", 5, false),
                ("fable", 5, false),
                ("haiku", 5, false),
                ("claude-opus-5-5", 5, true),
                ("claude-haiku-4-5-20251001", 0, true),
            ]
        );
        assert_eq!(
            status.limits,
            [
                Limit { window_minutes: Some(300), used_percent: 37.8, resets_at: Some(1_798_387_200_000) },
                Limit { window_minutes: Some(10_080), used_percent: 10.0, resets_at: Some(1_798_898_400_000) },
            ]
        );
    }

    #[test]
    fn a_model_is_named_with_its_version_whichever_list_it_comes_from() {
        let name = |name: &str, description: &str| {
            let model = read_model(&json!({ "value": "opus", "displayName": name, "description": description }));
            (model.name, model.description)
        };
        let expected = ("Opus 5.6".to_owned(), "For complex work".to_owned());
        assert_eq!(name("Opus 5.6", "For complex work"), expected);
        assert_eq!(name("Opus", "Opus 5.6 · For complex work"), expected);
        assert_eq!(name("Opus 5.6", "Fast · For complex work").0, "Opus 5.6");
    }

    #[test]
    fn a_used_up_plan_is_limited_unless_it_pays_beyond() {
        let usage = |extra: bool| json!({"rate_limits": {"five_hour": {"utilization": 100}, "extra_usage": {"is_enabled": extra}}});
        assert_eq!(read_status(&Value::Null, &usage(false)).state, ProviderState::Limited);
        assert_eq!(read_status(&Value::Null, &usage(true)).state, ProviderState::Ok);
        let signed_out = json!({"account": {"tokenSource": "none", "apiProvider": "firstParty"}});
        assert_eq!(read_status(&signed_out, &Value::Null).state, ProviderState::SignedOut);
    }
}
