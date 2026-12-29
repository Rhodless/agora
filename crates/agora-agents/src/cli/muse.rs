use std::path::Path;

use agora_store::ProviderStatus;
use agora_types::{Model, ProviderState};
use serde_json::Value;

use super::login::Login;
use super::sandbox::{Access, KEYCHAIN};
use super::{Call, Host, LEVELS, Speech, Step, Tool, both, option, owned, text};
use crate::{AgentError, Ask};

pub(super) struct Muse;

/// Leaves the web as the only tool, and no trace of the conversation. A reminder agent reads the answer once it is
/// written, and can have the model write it all over again after the first one.
const ALONE: [&str; 6] = [
    "exec",
    "--disable-shell",
    "--disable-write",
    "--disable-reminders",
    "--no-foreign-personal-context",
    "--no-session-log",
];

impl Tool for Muse {
    const NAME: &'static str = "muse";
    const VARIABLE: &'static str = "AGORA_MUSE_BIN";
    const ACCESS: &'static Access = &Access {
        read: &[
            ".config/muse/settings.json",
            ".config/muse/trust.json",
            ".local/bin/.muse-",
            ".local/share/muse/model-catalog",
            "Library/Application Support/muse/model-catalog",
        ],
        write: &[KEYCHAIN[0], KEYCHAIN[1], ".config/muse/auth", ".config/muse/.auth"],
        settings: &[],
        cache: None,
        // It takes an empty settings file for a broken one, so none is put there.
        folder: Some((".config/muse", &[])),
        sessions: None,
        // The tool is a launcher written in bash.
        programs: &["/bin/bash", "/usr/bin/env", "/usr/bin/readlink"],
        empty_home: None,
    };
    const LOGIN: &'static Login = &Login {
        enter: &["login"],
        leave: &["logout"],
        site: "auth.meta.com",
        brings_code: false,
        only_choice: None,
        folder: ".config/muse",
        notes: None,
        access: Self::ACCESS,
    };

    fn call(ask: &Ask, prompt_file: &Path) -> Call {
        let args = [
            owned(&ALONE),
            // The empty preset leaves no tool at all. With the web, the cage keeps the others away from files.
            owned(if ask.web { &["--json"] } else { &["--json", "--preset", "empty"] }),
            option("--model", ask.model.as_deref()),
            option("--reasoning-effort", ask.effort.as_deref()),
            owned(&["--prompt-file", &prompt_file.to_string_lossy()]),
        ];
        Call { args: args.concat(), file: both(ask), ..Call::default() }
    }

    fn reader() -> impl FnMut(&Value) -> Step + Send {
        let mut speech = Speech::default();
        move |event| {
            let payload = &event["payload"];
            match event["payload_type"].as_str() {
                Some("tool.result") => {
                    speech.pause();
                    Step { tool: true, ..Step::default() }
                }
                Some("run.output.delta") => speech.say(&text(&payload["text"])),
                Some("run.terminal.completed") => speech.end(&text(&payload["text"])),
                Some(end) if end.starts_with("run.terminal.") => {
                    Step::failed(payload["reason"].as_str().unwrap_or(end))
                }
                _ => Step::default(),
            }
        }
    }

    /// The tool's own default may be closed to the account; what it lists is open.
    async fn default_model(host: &Host) -> Result<Option<String>, AgentError> {
        Ok(list(host).await?.into_iter().next())
    }

    async fn status(host: &Host) -> Result<ProviderStatus, AgentError> {
        let help = ["exec", "--help"];
        let (ids, help) = tokio::join!(list(host), host.output(&help));
        let (ids, (help, _)) = (ids?, help?);
        let efforts = read_efforts(&help);
        Ok(ProviderStatus {
            default_model: ids.first().cloned(),
            models: ids.into_iter().map(|id| read_model(id, &efforts)).collect(),
            ..ProviderStatus::new(ProviderState::Ok, None)
        })
    }
}

/// Never empty: a tool that lists nothing has said why instead.
async fn list(host: &Host) -> Result<Vec<String>, AgentError> {
    let (list, errors) = host.output(&[&ALONE[..], &["--list-models"]].concat()).await?;
    let ids = read_ids(&list);
    if ids.is_empty() { Err(host.gave_up(&errors, None)) } else { Ok(ids) }
}

/// One id per line. A line with spaces is a warning.
fn read_ids(list: &str) -> Vec<String> {
    let ids = list.lines().map(str::trim).filter(|line| line.starts_with("muse-") && !line.contains(' '));
    ids.map(str::to_owned).collect()
}

fn read_model(id: String, efforts: &[String]) -> Model {
    Model {
        name: id.split('-').map(capitalized).collect::<Vec<_>>().join(" "),
        id,
        description: String::new(),
        efforts: efforts.to_vec(),
        default_effort: None,
        legacy: false,
    }
}

fn capitalized(word: &str) -> String {
    let mut letters = word.chars();
    letters.next().map(|first| first.to_uppercase().chain(letters).collect()).unwrap_or_default()
}

/// The help spells the levels out: `Reasoning effort: none|minimal|low…`.
fn read_efforts(help: &str) -> Vec<String> {
    let levels = help.split_once("Reasoning effort:").map(|(_, rest)| rest.trim_start()).unwrap_or_default();
    let levels = levels.split(char::is_whitespace).next().unwrap_or_default();
    levels.split('|').filter(|level| LEVELS.contains(level)).map(str::to_owned).collect()
}

#[cfg(test)]
mod tests {
    use super::super::tests::{ask, assert_reads, failure};
    use super::*;

    #[test]
    fn an_answer_is_complete_and_split_around_the_search() {
        let answer = "Searching.\n\nPython 3.15.3, released on 8 December — see [Wikipédia](https://en.wikipedia.org/wiki/Python).";
        assert_reads::<Muse>(include_str!("fixtures/muse.jsonl"), answer);
        assert_eq!(failure::<Muse>(include_str!("fixtures/muse-refused.jsonl")), "agent_model_refused");
    }

    #[test]
    fn the_question_goes_through_a_file() {
        let call = Muse::call(&ask(Some("muse-spark-1.3"), Some("low")), Path::new("/work/prompt.txt"));
        assert!(call.args.contains(&"--disable-reminders".to_owned()), "one question, one answer");
        assert!(call.args.ends_with(&owned(&[
            "--model",
            "muse-spark-1.3",
            "--reasoning-effort",
            "low",
            "--prompt-file",
            "/work/prompt.txt"
        ])));
        assert_eq!(call.file, "instructions\n\nquestion");
    }

    #[test]
    fn models_and_levels_come_from_the_tool() {
        let efforts = read_efforts(include_str!("fixtures/muse-help.txt"));
        assert_eq!(efforts, LEVELS);
        let ids = read_ids(include_str!("fixtures/muse-models.txt"));
        assert_eq!(ids, ["muse-wonder-1.0", "muse-ember-1.1", "muse-spark-1.3"]);
        assert_eq!(read_model(ids[0].clone(), &efforts).name, "Muse Wonder 1.0");
        assert!(read_efforts("no such line").is_empty());
    }
}
