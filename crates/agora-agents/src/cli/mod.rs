//! Subscriptions: the vendors' own command line tools, run in a sandbox.

mod claude;
mod codex;
mod failure;
mod gemini;
mod grok;
mod locate;
mod login;
mod muse;
mod process;
mod sandbox;

use std::fs::{DirBuilder, OpenOptions};
use std::io::{ErrorKind, Write};
use std::marker::PhantomData;
use std::ops::ControlFlow;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::time::Duration;

use agora_store::ProviderStatus;
use agora_types::{Millis, Note, Vendor};
use async_trait::async_trait;
use serde_json::Value;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use self::failure::explain;
use self::locate::Installed;
use self::login::Login;
pub(crate) use self::login::{Show, starting};
use self::process::{Exit, Job, Limits};
pub use self::sandbox::sandbox_name;
use self::sandbox::{Access, Cage, Tenant, Workdir};
use crate::{AgentError, Ask, Backend, Target, TextSink};

/// A command line tool, as people see it.
pub(crate) struct Listing {
    pub vendor: Vendor,
    /// Id of its provider.
    pub id: &'static str,
    pub label: &'static str,
    /// Commands to paste in a terminal.
    pub install: &'static str,
    pub login: &'static str,
}

/// Every tool Agora knows how to drive.
pub(crate) const TOOLS: &[Listing] = &[
    Listing {
        vendor: Vendor::Anthropic,
        id: "claude-code",
        label: "Claude Code",
        install: "curl -fsSL https://claude.ai/install.sh | bash",
        login: "claude auth login",
    },
    Listing {
        vendor: Vendor::Openai,
        id: "codex",
        label: "Codex",
        install: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
        login: "codex login",
    },
    Listing {
        vendor: Vendor::Google,
        id: "gemini-cli",
        label: "Antigravity",
        install: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        login: "agy login",
    },
    Listing {
        vendor: Vendor::Meta,
        id: "muse",
        label: "Muse",
        install: "curl -fsSL https://dev.meta.ai/install.sh | bash",
        login: "muse login",
    },
    Listing {
        vendor: Vendor::Xai,
        id: "grok",
        label: "Grok",
        install: "curl -fsSL https://x.ai/cli/install.sh | bash",
        login: "grok login",
    },
];

/// Reasoning levels used by the vendors, weakest first.
const LEVELS: &[&str] = &["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/// Longest answer kept.
const MAX_TEXT: usize = 200_000;
/// Long enough for a tool that renews its token before it answers.
const STATUS_TIMEOUT: Duration = Duration::from_secs(20);

/// `None` for vendors without a command line tool. `data` is the folder of Agora, which no tool may read.
pub(crate) fn backend(vendor: Vendor, data: Option<PathBuf>) -> Option<Box<dyn Backend>> {
    Some(match vendor {
        Vendor::Anthropic => cli::<claude::Claude>(data),
        Vendor::Openai => cli::<codex::Codex>(data),
        Vendor::Google => cli::<gemini::Gemini>(data),
        Vendor::Meta => cli::<muse::Muse>(data),
        Vendor::Xai => cli::<grok::Grok>(data),
        Vendor::Mistral | Vendor::Openrouter | Vendor::Custom => return None,
    })
}

fn cli<T: Tool>(data: Option<PathBuf>) -> Box<dyn Backend> {
    Box::new(Cli::<T> { data, tool: PhantomData })
}

/// What sets one tool apart from the others.
trait Tool: Send + Sync + 'static {
    const NAME: &'static str;
    /// Environment variable that says where the program is.
    const VARIABLE: &'static str;
    const ACCESS: &'static Access;
    const LOGIN: &'static Login;
    /// Longest silence before giving up. Only for tools that give news while they think.
    const IDLE: Option<Duration> = None;

    /// Command line that answers one question. `prompt_file` is where [`Call::file`] is written.
    fn call(ask: &Ask, prompt_file: &Path) -> Call;
    /// Reads the events the tool prints, one after the other.
    fn reader() -> impl FnMut(&Value) -> Step + Send;
    /// Model to ask for when nobody chose one. `None`: the tool picks the one its status announces.
    fn default_model(_host: &Host) -> impl Future<Output = Result<Option<String>, AgentError>> + Send {
        async { Ok(None) }
    }
    /// What to write in [`Call::file`] when only the tool knows it.
    fn file(_host: &Host) -> impl Future<Output = Result<Option<String>, AgentError>> + Send {
        async { Ok(None) }
    }
    /// Never spends tokens.
    fn status(host: &Host) -> impl Future<Output = Result<ProviderStatus, AgentError>> + Send;
}

#[derive(Default)]
struct Call {
    /// Nothing of the question: every account of the machine can read them.
    args: Vec<String>,
    input: String,
    /// The question, for tools that read it from a file.
    file: String,
}

struct Cli<T> {
    /// Folder of Agora.
    data: Option<PathBuf>,
    tool: PhantomData<T>,
}

#[async_trait]
impl<T: Tool> Backend for Cli<T> {
    async fn status(&self, _target: &Target) -> ProviderStatus {
        let asked = match Host::find::<T>(self.data.clone()) {
            Ok(host) => T::status(&host).await,
            Err(note) => Err(AgentError::Failed(note)),
        };
        asked.unwrap_or_else(ProviderStatus::from)
    }

    async fn ask(
        &self,
        _target: &Target,
        ask: &Ask,
        sink: TextSink,
        cancel: CancellationToken,
    ) -> Result<String, AgentError> {
        let host = Host::find::<T>(self.data.clone()).map_err(AgentError::Failed)?;
        answer::<T>(&host, ask, sink, &cancel).await
    }

    async fn sign_in(
        &self,
        answers: mpsc::UnboundedReceiver<String>,
        show: &Show<'_>,
        cancel: &CancellationToken,
    ) -> Result<bool, AgentError> {
        login::enter(&self.entrance()?, T::LOGIN, answers, show, cancel).await
    }

    async fn sign_out(&self) -> Result<(), AgentError> {
        self.entrance()?.inquire(T::LOGIN.leave, &[], |_| ControlFlow::Continue(())).await.map(drop)
    }
}

impl<T: Tool> Cli<T> {
    /// Where the tool signs in and out.
    fn entrance(&self) -> Result<Host, AgentError> {
        let mut host = Host::find::<T>(self.data.clone()).map_err(AgentError::Failed)?;
        host.access = T::LOGIN.access;
        let folder = DirBuilder::new().recursive(true).mode(0o700).create(host.home.join(T::LOGIN.folder));
        let ready = folder.and_then(|()| T::LOGIN.notes.map_or(Ok(()), |notes| empty_notes(&host.home.join(notes))));
        ready.map_err(|e| host.gave_up(&e.to_string(), None))?;
        Ok(host)
    }
}

/// Leaves alone those that are there.
fn empty_notes(file: &Path) -> std::io::Result<()> {
    match OpenOptions::new().write(true).create_new(true).mode(0o600).open(file) {
        Ok(mut file) => file.write_all(b"{}"),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(e),
    }
}

/// A tool found on this machine, and the cage to run it in.
struct Host {
    name: &'static str,
    tool: Installed,
    access: &'static Access,
    cage: Cage,
    home: PathBuf,
    data: Option<PathBuf>,
}

impl Host {
    fn find<T: Tool>(data: Option<PathBuf>) -> Result<Self, Note> {
        // Without a home directory, sandbox rules point to a place that does not exist and the tool is signed out.
        let home = std::env::home_dir().unwrap_or_else(|| "/nonexistent".into());
        // Links would lead around the rules, which only know real paths.
        let real = |path: PathBuf| path.canonicalize().unwrap_or(path);
        let (home, data) = (real(home), data.map(real));
        let tool = locate::find(T::NAME, T::VARIABLE, &home).ok_or_else(|| Note::new("agent_missing"))?;
        Ok(Self { name: T::NAME, tool, access: T::ACCESS, cage: Cage::detect()?, home, data })
    }

    fn workdir(&self) -> std::io::Result<Workdir> {
        Workdir::new(self.access.sessions.map(|sessions| self.home.join(sessions)).as_deref())
    }

    /// The tool in its cage, without arguments yet.
    fn command(&self, work: &Workdir, answering: bool) -> std::io::Result<Command> {
        let data = self.data.as_deref();
        let tenant = Tenant { tool: &self.tool, access: self.access, home: &self.home, data, answering };
        self.cage.command(&tenant, work)
    }

    async fn run<R: Send>(
        &self,
        work: Workdir,
        call: Call,
        answering: bool,
        limits: Limits,
        cancel: &CancellationToken,
        on_line: impl FnMut(&str) -> ControlFlow<R> + Send,
    ) -> Result<R, Exit> {
        let mut command = self.command(&work, answering).map_err(|e| Exit::Ended(e.to_string()))?;
        command.args(call.args);
        // A question ends with its input; a conversation goes on as long as it is open.
        let keep_open = !answering && !call.input.is_empty();
        process::run(Job { command, work, input: call.input.into_bytes(), keep_open }, limits, cancel, on_line).await
    }

    /// Runs a command that does not talk to a model, and hands over what it prints until `on_line` has enough.
    /// The result is what the command wrote on its error output when it ended by itself.
    async fn inquire(
        &self,
        args: &[&str],
        requests: &[Value],
        on_line: impl FnMut(&str) -> ControlFlow<()> + Send,
    ) -> Result<String, AgentError> {
        let work = self.workdir().map_err(|e| self.gave_up(&e.to_string(), None))?;
        let call = Call {
            args: args.iter().map(ToString::to_string).collect(),
            input: requests.iter().map(|request| format!("{request}\n")).collect(),
            file: String::new(),
        };
        let limits = Limits { total: STATUS_TIMEOUT, idle: None };
        match self.run(work, call, false, limits, &CancellationToken::new(), on_line).await {
            Ok(()) => Ok(String::new()),
            Err(Exit::Ended(trace)) => Ok(trace),
            Err(_) => Err(AgentError::Failed(Note::new("agent_unreachable"))),
        }
    }

    /// What a command prints: (output, errors).
    async fn output(&self, args: &[&str]) -> Result<(String, String), AgentError> {
        let mut output = String::new();
        let errors = self.inquire(args, &[], |line| {
            output.push_str(line);
            ControlFlow::Continue(())
        });
        let errors = errors.await?;
        Ok((output, errors))
    }

    /// Sends all the requests at once and returns the answers, in any order. Some may be missing when the tool is too
    /// slow or too old: what it did say still counts.
    async fn converse(
        &self,
        args: &[&str],
        requests: &[Value],
        is_answer: fn(&Value) -> bool,
        expected: usize,
    ) -> Result<Vec<Value>, AgentError> {
        let mut answers = Vec::new();
        let ended = self.inquire(args, requests, |line| {
            answers.extend(serde_json::from_str(line).ok().filter(is_answer));
            if answers.len() < expected { ControlFlow::Continue(()) } else { ControlFlow::Break(()) }
        });
        let ended = ended.await;
        if answers.is_empty() {
            return Err(self.gave_up(&ended?, None));
        }
        Ok(answers)
    }

    fn gave_up(&self, raw: &str, model: Option<&str>) -> AgentError {
        tracing::warn!(tool = self.name, "{}", raw.trim());
        AgentError::Failed(explain(raw, model))
    }
}

async fn answer<T: Tool>(
    host: &Host,
    ask: &Ask,
    sink: TextSink,
    cancel: &CancellationToken,
) -> Result<String, AgentError> {
    // No program can be started with a null character in its arguments.
    let clean = |text: &str| text.replace('\0', "");
    let mut ask = Ask { system: clean(&ask.system), prompt: clean(&ask.prompt), ..ask.clone() };
    let ready = async {
        if ask.model.is_none() {
            ask.model = T::default_model(host).await?;
        }
        T::file(host).await
    };
    let file = tokio::select! {
        () = cancel.cancelled() => return Err(AgentError::Stopped),
        file = ready => file?,
    };
    let failed = |e: std::io::Error| host.gave_up(&e.to_string(), None);
    let work = host.workdir().map_err(failed)?;
    let call = T::call(&ask, &work.prompt());
    std::fs::write(work.prompt(), file.as_ref().unwrap_or(&call.file)).map_err(failed)?;
    let limits = Limits { total: Duration::from_secs(ask.timeout_s.into()), idle: T::IDLE };
    let mut read = T::reader();
    let (mut text, mut incident) = (String::new(), String::new());
    let on_line = |line: &str| {
        let Ok(event) = serde_json::from_str(line) else { return ControlFlow::Continue(()) };
        let step = read(&event);
        if step.tool && !ask.web {
            return ControlFlow::Break(Err(Exit::UsedTool));
        }
        if !step.text.is_empty() {
            text.push_str(&step.text);
            let _ = sink.send(step.text); // Nobody listens any more: the answer is still wanted.
        }
        if text.len() > MAX_TEXT {
            return ControlFlow::Break(Err(Exit::TooLong));
        }
        if let Some(message) = step.incident {
            incident = message;
        }
        match step.end {
            Some(end) => ControlFlow::Break(end.map_err(Exit::Ended)),
            None => ControlFlow::Continue(()),
        }
    };
    let ended = host.run(work, call, true, limits, cancel, on_line).await.flatten();

    let note = match ended {
        Ok(()) if text.trim().is_empty() => Note::new("agent_empty"),
        Ok(()) => return Ok(text.trim().to_owned()),
        Err(Exit::Stopped) => return Err(AgentError::Stopped),
        Err(Exit::Timeout) => Note::new("agent_timeout").with("seconds", ask.timeout_s),
        Err(Exit::Silent) => Note::new("agent_silent").with("seconds", T::IDLE.unwrap_or_default().as_secs()),
        Err(Exit::TooLong) => Note::new("agent_too_long"),
        Err(Exit::UsedTool) => Note::new("agent_used_tool"),
        Err(Exit::Ended(trace)) => return Err(host.gave_up(&format!("{incident}\n{trace}"), ask.model.as_deref())),
    };
    Err(AgentError::Failed(note))
}

/// What one line of output tells.
#[derive(Default)]
struct Step {
    text: String,
    /// The answer is complete, or failed for the reason given.
    end: Option<Result<(), String>>,
    /// Something went wrong, perhaps for a moment: only useful if the tool dies afterwards.
    incident: Option<String>,
    /// The model used a tool: only a search on the web is one it may use.
    tool: bool,
}

impl Step {
    fn failed(reason: impl Into<String>) -> Self {
        Self { end: Some(Err(reason.into())), ..Self::default() }
    }
}

/// Puts the pieces of an answer together, with a blank line between what was said before and after a web search.
#[derive(Default)]
struct Speech {
    said: bool,
    paused: bool,
}

impl Speech {
    fn pause(&mut self) {
        self.paused = self.said;
    }

    fn say(&mut self, text: &str) -> Step {
        if text.is_empty() {
            return Step::default();
        }
        let gap = if self.paused { "\n\n" } else { "" };
        (self.said, self.paused) = (true, false);
        Step { text: format!("{gap}{text}"), ..Step::default() }
    }

    /// `full` is only used when nothing came along the way.
    fn end(&self, full: &str) -> Step {
        let text = if self.said { String::new() } else { full.to_owned() };
        Step { text, end: Some(Ok(())), ..Step::default() }
    }
}

fn both(ask: &Ask) -> String {
    format!("{}\n\n{}", ask.system, ask.prompt)
}

fn owned(args: &[&str]) -> Vec<String> {
    args.iter().map(ToString::to_string).collect()
}

/// `flag value`, or nothing when there is no value.
fn option(flag: &str, value: Option<&str>) -> Vec<String> {
    value.map(|value| owned(&[flag, value])).unwrap_or_default()
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

fn date(value: &Value) -> Option<Millis> {
    let date = OffsetDateTime::parse(value.as_str()?, &Rfc3339).ok()?;
    Some(date.unix_timestamp() * 1000)
}

/// Sorts reasoning levels, weakest first.
pub(crate) fn rank(effort: &str) -> usize {
    LEVELS.iter().position(|level| *level == effort).unwrap_or(LEVELS.len())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    use agora_types::ProviderState;
    use tokio::sync::mpsc;

    use super::*;

    pub(super) fn ask(model: Option<&str>, effort: Option<&str>) -> Ask {
        Ask {
            system: "instructions".into(),
            prompt: "question".into(),
            model: model.map(str::to_owned),
            effort: effort.map(str::to_owned),
            timeout_s: 20,
            web: true,
        }
    }

    /// Answers with a recorded output, through a real process.
    struct Replay<T>(T);

    impl<T: Tool> Tool for Replay<T> {
        const NAME: &'static str = "replay";
        const VARIABLE: &'static str = "AGORA_REPLAY_BIN";
        const ACCESS: &'static Access = T::ACCESS;
        const LOGIN: &'static Login = T::LOGIN;

        fn call(ask: &Ask, _prompt_file: &Path) -> Call {
            Call { input: ask.prompt.clone(), ..Call::default() }
        }
        fn reader() -> impl FnMut(&Value) -> Step + Send {
            T::reader()
        }
        async fn status(_host: &Host) -> Result<ProviderStatus, AgentError> {
            Ok(ProviderStatus::new(ProviderState::Ok, None))
        }
    }

    /// A tool that runs `script`, outside of any cage.
    pub(super) fn host(dir: &Path, script: &str) -> Host {
        let program = dir.join("tool");
        fs::write(&program, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        let tool = Installed { program, script: None, files: Vec::new(), programs: Vec::new() };
        Host {
            name: "replay",
            tool,
            access: claude::Claude::ACCESS,
            cage: Cage::Open,
            home: dir.to_owned(),
            data: None,
        }
    }

    fn replay<T: Tool>(script: &str, input: &str) -> (Result<String, AgentError>, Vec<String>) {
        let dir = tempfile::tempdir().unwrap();
        let (sink, mut pieces) = mpsc::unbounded_channel();
        let question = Ask { prompt: input.to_owned(), ..ask(Some("no-such-model"), None) };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let said = runtime.block_on(async {
            answer::<Replay<T>>(&host(dir.path(), script), &question, sink, &CancellationToken::new()).await
        });
        (said, std::iter::from_fn(|| pieces.try_recv().ok()).collect())
    }

    pub(super) fn assert_reads<T: Tool>(output: &str, expected: &str) {
        let (said, pieces) = replay::<T>("cat", output);
        assert_eq!(said.unwrap(), expected);
        assert_eq!(pieces.concat().trim(), expected, "what was streamed adds up to the answer");
    }

    pub(super) fn failure<T: Tool>(output: &str) -> String {
        match replay::<T>("cat", output).0 {
            Err(AgentError::Failed(note)) => note.code,
            other => panic!("{other:?}"),
        }
    }

    #[tokio::test]
    async fn off_the_web_a_tool_ends_the_turn() {
        async fn code<T: Tool>(output: &str) -> String {
            let dir = tempfile::tempdir().unwrap();
            let question = Ask { prompt: output.to_owned(), web: false, ..ask(Some("one"), None) };
            let (host, never) = (host(dir.path(), "cat"), CancellationToken::new());
            let said = answer::<Replay<T>>(&host, &question, mpsc::unbounded_channel().0, &never).await;
            said.unwrap_err().to_string()
        }
        assert_eq!(code::<claude::Claude>(include_str!("fixtures/claude.jsonl")).await, "agent_used_tool");
        assert_eq!(code::<codex::Codex>(include_str!("fixtures/codex.jsonl")).await, "agent_used_tool");
        assert_eq!(code::<muse::Muse>(include_str!("fixtures/muse.jsonl")).await, "agent_used_tool");
    }

    #[test]
    fn failures_have_their_own_sentence() {
        let code = |script: &str, input: &str| match replay::<claude::Claude>(script, input).0 {
            Err(AgentError::Failed(note)) => note.code,
            other => panic!("{other:?}"),
        };
        assert_eq!(code("cat", "{\"type\":\"result\",\"is_error\":false,\"result\":\" \"}"), "agent_empty");
        assert_eq!(code("echo 'Not logged in' >&2; exit 1", ""), "agent_signed_out");
        assert_eq!(code("exit 1", ""), "agent_failed");
        let long = "x".repeat(MAX_TEXT + 1);
        assert_eq!(code("cat", &format!("{{\"type\":\"result\",\"result\":\"{long}\"}}")), "agent_too_long");
    }

    #[tokio::test]
    async fn a_tool_whose_own_default_is_closed_gets_the_first_model_it_lists() {
        let dir = tempfile::tempdir().unwrap();
        let script = r#"case "$*" in
            *--list-models*) echo muse-one-1; echo muse-two-1 ;;
            *) printf '{"payload_type":"run.terminal.completed","payload":{"text":"%s"}}' "$*" ;;
        esac"#;
        let said = |model| {
            let host = host(dir.path(), script);
            let (sink, _pieces) = mpsc::unbounded_channel();
            async move { answer::<muse::Muse>(&host, &ask(model, None), sink, &CancellationToken::new()).await.unwrap() }
        };
        assert!(said(None).await.contains("--model muse-one-1 "));
        assert!(said(Some("muse-two-1")).await.contains("--model muse-two-1 "));
    }

    #[tokio::test]
    async fn a_conversation_ends_with_the_last_answer_or_when_the_tool_quits() {
        let dir = tempfile::tempdir().unwrap();
        let requests = [Value::from(1), Value::from(2)];
        let echo = host(dir.path(), "echo noise; while read -r line; do echo \"$line\"; done");
        let answers = echo.converse(&[], &requests, Value::is_u64, 2).await.unwrap();
        assert_eq!(answers, requests);
        let short = host(dir.path(), "read -r line; echo \"$line\"");
        assert_eq!(short.converse(&[], &requests, Value::is_u64, 2).await.unwrap(), requests[..1]);
        let mute = host(dir.path(), "echo 'please log in' >&2");
        let error = mute.converse(&[], &requests, Value::is_u64, 2).await.unwrap_err();
        assert_eq!(error.to_string(), "agent_signed_out");
    }

    #[test]
    fn a_model_searches_the_web_only_when_it_may() {
        fn args<T: Tool>(web: bool) -> String {
            T::call(&Ask { web, ..ask(None, None) }, Path::new("/x")).args.join(" ")
        }
        let calls = |web| {
            [
                (args::<claude::Claude>(web), "--tools WebSearch", "--tools  --strict"),
                (args::<codex::Codex>(web), "web_search=\"live\"", "web_search=\"disabled\""),
                (args::<muse::Muse>(web), "--json", "--preset empty"),
                (args::<grok::Grok>(web), "--tools web_search", "--disable-web-search"),
                (args::<gemini::Gemini>(web), "execute_url(*)", "read_url(*)"),
            ]
        };
        assert!(calls(true).iter().all(|(args, with, without)| args.contains(with) && !args.contains(without)));
        assert!(calls(false).iter().all(|(args, _, without)| args.contains(without)));
    }

    #[test]
    fn every_listed_vendor_has_a_tool() {
        for vendor in Vendor::ALL {
            let listed = TOOLS.iter().any(|tool| tool.vendor == *vendor);
            assert_eq!(backend(*vendor, None).is_some(), listed, "{vendor}");
        }
    }

    /// `cargo test -p agora-agents installed_tools -- --ignored --nocapture`: asks the tools of this machine about
    /// themselves. Spends nothing.
    #[tokio::test]
    #[ignore = "depends on the tools installed on this machine"]
    async fn installed_tools_report_their_status() {
        for Listing { vendor, .. } in TOOLS {
            let start = std::time::Instant::now();
            let status = backend(*vendor, None).unwrap().status(&Target::default()).await;
            println!("{vendor} in {:?}: {status:#?}", start.elapsed());
        }
    }

    /// `AGORA_ASK=anthropic cargo test -p agora-agents a_real_answer -- --ignored --nocapture`: one tiny question.
    #[tokio::test]
    #[ignore = "spends tokens"]
    async fn a_real_answer() {
        let vendor: Vendor = std::env::var("AGORA_ASK").unwrap().parse().unwrap();
        let tool = backend(vendor, None).unwrap();
        let model = tool.status(&Target::default()).await.default_model;
        let question = Ask {
            system: "Answer with one word.".into(),
            prompt: "What is the capital of Italy?".into(),
            timeout_s: 90,
            ..ask(model.as_deref(), Some("low"))
        };
        let (sink, _pieces) = mpsc::unbounded_channel();
        let answer = tool.ask(&Target::default(), &question, sink, CancellationToken::new()).await.unwrap();
        assert!(answer.contains("Rome"), "{answer}");
    }
}
