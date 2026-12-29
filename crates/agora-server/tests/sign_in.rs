//! Signing in to a plan, through the real program and with a script in the place of the vendors' tools.

mod common;

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use agora_agents::sandbox_name;
use agora_types::*;
use common::{Models, Person, debating, eventually, within};
use reqwest::Method;
use reqwest::header::HeaderMap;
use serde_json::json;
use tokio::process::Child;

/// Speaks like the tools of Google and Meta. In the cage of macOS it cannot run anything else: no `sleep`, no `rm`.
const TOOL: &str = r#"#!/bin/bash
google="$HOME/.gemini/antigravity-cli/antigravity-oauth-token"
meta="$HOME/.config/muse/auth.json"
case "$*" in
    "login --no-browser")
        echo $$ >> "$HOME/started"
        printf 'Open this URL:\n\n  https://accounts.google.com/o/oauth2/auth?state=private-address\n\nPaste the code:\n'
        read -r code
        [ "$code" = private-code ] || { echo "Error: $code is malformed" >&2; exit 1; }
        echo token > "$google"; echo 'Signed in.' ;;
    login)
        printf 'Open this page:\n  https://auth.meta.com/oauth/device/?code=ABCD-EFGH\nthe code matches:\n  ABCD-EFGH\n'
        until [ -e "$HOME/.config/muse/auth.approved" ]; do read -r -t 1 _; done
        echo token > "$meta"; echo 'Logged in.' ;;
    logout) for file in "$google" "$meta"; do if [ -e "$file" ]; then : > "$file"; fi; done ;;
    models) if [ -s "$google" ]; then printf 'gemini-one-high\tGemini One (High)\n'; else echo 'not signed in' >&2; fi ;;
    *--list-models) if [ -s "$meta" ]; then echo muse-one-1; else echo 'not signed in' >&2; fi ;;
    *) echo 'not signed in' >&2 ;;
esac
"#;

/// `agora` with a home of its own, where every tool is the script.
struct Agora {
    home: tempfile::TempDir,
    program: Child,
    person: Person,
}

impl Agora {
    async fn start(caged: bool) -> Self {
        let home = tempfile::tempdir().unwrap();
        let tool = home.path().join("tool");
        // The short scripts that bear the name of a tool are wrappers, and skipped.
        fs::write(&tool, format!("{TOOL}{}", "# a real tool is larger\n".repeat(1000))).unwrap();
        fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_agora"));
        command.env_clear().env("HOME", home.path()).env("PATH", "/usr/bin:/bin").env("AGORA_LOG", "trace");
        command.env("AGORA_DATA_DIR", home.path().join("data")).env("AGORA_PORT", port.to_string());
        for name in ["CLAUDE", "CODEX", "GEMINI", "MUSE", "GROK"] {
            command.env(format!("AGORA_{name}_BIN"), &tool);
        }
        if !caged {
            command.env("AGORA_UNSANDBOXED", "1");
        }
        let log = fs::File::create(home.path().join("log")).unwrap();
        let program = command.stdout(Stdio::null()).stderr(log).kill_on_drop(true).spawn().unwrap();
        let person = Person::new(&format!("http://127.0.0.1:{port}"), HeaderMap::new());
        eventually("the server answers", async || person.http.get(&person.url).send().await.ok()).await;
        let agora = Self { home, program, person };
        eventually("the tools were asked", async || {
            let providers: Vec<Provider> = agora.person.get("/providers").await;
            (providers.len() == 5 && providers.iter().all(|p| p.state != ProviderState::Unchecked)).then_some(())
        })
        .await;
        agora
    }

    fn path(&self, file: &str) -> PathBuf {
        self.home.path().join(file)
    }
    fn read(&self, file: &str) -> String {
        fs::read_to_string(self.path(file)).unwrap_or_default()
    }

    async fn provider(&self, id: &str) -> Provider {
        let all: Vec<Provider> = self.person.get("/providers").await;
        all.into_iter().find(|provider| provider.id == id).unwrap()
    }

    /// The sign-in, once it reaches this step.
    async fn step(&self, id: &str, step: SignInStep) -> SignIn {
        let path = format!("/providers/{id}/sign-in");
        eventually(step.as_str(), async || Some(self.person.get::<SignIn>(&path).await).filter(|now| now.step == step))
            .await
    }

    /// Stops it as a service manager does.
    async fn stop(&mut self) {
        Command::new("/bin/kill").arg(self.program.id().unwrap().to_string()).status().unwrap();
        within("the server stops", self.program.wait()).await.unwrap();
    }
}

fn alive(pid: &str) -> bool {
    Command::new("/bin/kill").args(["-0", pid]).output().unwrap().status.success()
}

#[tokio::test]
async fn from_the_button_to_the_models() {
    let mut agora = Agora::start(false).await;
    let person = agora.person.clone();
    let mut live = person.live().await;
    let (sign_in, answer) = ("/providers/gemini-cli/sign-in", "/providers/gemini-cli/sign-in/answer");
    let code = |text: &str| json!({ "text": text });
    assert_eq!(person.refused(Method::GET, sign_in, ()).await, (404, "sign_in_not_found".into()));
    assert_eq!(person.refused(Method::POST, answer, code("x")).await, (404, "sign_in_not_found".into()));

    // Twice, as two tabs would: one tool.
    let (first, second) = tokio::join!(person.post::<SignIn>(sign_in, ()), person.post::<SignIn>(sign_in, ()));
    assert!([first, second].iter().all(|now| matches!(now.step, SignInStep::Starting | SignInStep::Waiting)));
    let waiting = agora.step("gemini-cli", SignInStep::Waiting).await;
    assert_eq!(waiting.url.as_deref(), Some("https://accounts.google.com/o/oauth2/auth?state=private-address"));
    // Whoever closed the window finds it as it was.
    assert_eq!(person.post::<SignIn>(sign_in, ()).await, waiting);
    assert_eq!(agora.read("started").lines().count(), 1);
    live.until("the news", |event| {
        matches!(event, Event::SignIn { provider_id } if provider_id == "gemini-cli").then_some(())
    })
    .await;

    for wrong in ["", " \n", "two\nlines", &"x".repeat(4001)] {
        assert_eq!(person.refused(Method::POST, answer, code(wrong)).await, (400, "sign_in_answer_invalid".into()));
    }
    let send = async |text: &str| person.request(Method::POST, answer).json(&code(text)).send().await.unwrap().status();
    assert_eq!(send("private-mistake").await, 204);
    let failed = agora.step("gemini-cli", SignInStep::Failed).await;
    assert_eq!(failed.error, Some(Note::new("sign_in_refused")));
    assert!(failed.said.ends_with("private-mistake is malformed"), "{}", failed.said);
    assert_eq!(person.refused(Method::POST, answer, code("x")).await, (409, "sign_in_not_waiting".into()));

    // Signing out ends a sign-in under way: the tool is gone when the answer comes.
    person.post::<SignIn>(sign_in, ()).await;
    agora.step("gemini-cli", SignInStep::Waiting).await;
    person.post::<Provider>("/providers/gemini-cli/sign-out", ()).await;
    assert!(!alive(agora.read("started").lines().nth(1).unwrap()));
    assert_eq!(person.refused(Method::GET, sign_in, ()).await.0, 404);

    person.post::<SignIn>(sign_in, ()).await;
    agora.step("gemini-cli", SignInStep::Waiting).await;
    assert_eq!(send(" private-code\n").await, 204);
    let done = agora.step("gemini-cli", SignInStep::Done).await;
    assert_eq!(done.error, None);
    let provider = agora.provider("gemini-cli").await;
    assert_eq!((provider.state, provider.models.len()), (ProviderState::Ok, 1));
    // It takes part at once, even if the page is gone.
    let agents: Vec<Agent> = person.get("/agents").await;
    assert_eq!(agents.iter().map(|agent| agent.name.as_str()).collect::<Vec<_>>(), ["Gemini"]);
    assert_eq!(person.refused(Method::POST, sign_in, ()).await, (409, "already_signed_in".into()));

    let out: Provider = person.post("/providers/gemini-cli/sign-out", ()).await;
    assert_eq!(out.state, ProviderState::SignedOut);

    // Claude Code finds its notes, and keeps those it has.
    for notes in ["{}", r#"{"mine": true}"#] {
        person.post::<SignIn>("/providers/claude-code/sign-in", ()).await;
        agora.step("claude-code", SignInStep::Failed).await;
        assert_eq!(agora.read(".claude.json"), notes);
        fs::write(agora.path(".claude.json"), r#"{"mine": true}"#).unwrap();
    }

    // A key has nothing to sign in to.
    let models = Models::new(debating).await;
    person.hire(&models, ["One"]).await;
    for path in ["/providers/custom/sign-in", "/providers/custom/sign-out"] {
        assert_eq!(person.refused(Method::POST, path, ()).await, (400, "provider_has_no_sign_in".into()));
    }

    // The server takes the tool with it, and its log says nothing of all this.
    person.post::<SignIn>(sign_in, ()).await;
    agora.step("gemini-cli", SignInStep::Waiting).await;
    let last = agora.read("started").lines().last().unwrap().to_owned();
    assert!(alive(&last));
    agora.stop().await;
    assert!(!alive(&last));
    let log = agora.read("log");
    assert!(log.contains("/api/providers/{id}/sign-in"));
    assert!(!log.contains("private-"), "{}", log.lines().find(|line| line.contains("private-")).unwrap());
}

#[tokio::test]
async fn a_tool_signs_in_from_its_cage() {
    if sandbox_name().is_err() && cfg!(target_os = "linux") {
        return eprintln!("skipped: bubblewrap is not installed");
    }
    let agora = Agora::start(true).await;
    let person = &agora.person;
    let folder = agora.path(".config/muse");
    assert!(!folder.exists());
    person.post::<SignIn>("/providers/muse/sign-in", ()).await;
    let waiting = agora.step("muse", SignInStep::Waiting).await;
    assert_eq!((waiting.code.as_deref(), waiting.wants_code), (Some("ABCD-EFGH"), false));
    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&folder), 0o700);

    fs::write(folder.join("auth.approved"), "").unwrap();
    within("the sign-in is done", agora.step("muse", SignInStep::Done)).await;
    assert_eq!(fs::read_to_string(folder.join("auth.json")).unwrap(), "token\n");
    assert_eq!(agora.provider("muse").await.state, ProviderState::Ok);
    let out: Provider = person.post("/providers/muse/sign-out", ()).await;
    assert_eq!(out.state, ProviderState::SignedOut);
}
