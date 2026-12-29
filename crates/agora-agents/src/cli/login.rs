//! Signs the person in to a tool, where it has neither a browser nor a terminal. The tool gives the address of a page of its
//! vendor, and a code goes from one to the other. Agora passes them on, and writes them nowhere: not even in the log.

use std::io;
use std::time::Duration;

use agora_types::{Note, SignIn, SignInStep};
use reqwest::Url;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;
use tokio::time::{Instant, sleep_until, timeout};
use tokio_util::sync::CancellationToken;

use super::Host;
use super::process::{Group, tail};
use super::sandbox::Access;
use crate::AgentError;

/// Everything ends then, even if the vendor would wait for longer.
const TOTAL: Duration = Duration::from_secs(15 * 60);
/// Longest wait for the address. It takes a second, or a few on a busy machine.
const NO_ADDRESS: Duration = Duration::from_secs(60);
/// A tool that has said something about an answer and then stays quiet for this long waits for another one.
const QUIET: Duration = Duration::from_secs(2);
/// Between two pieces of news. A code often comes right after its address.
const FRAME: Duration = Duration::from_millis(200);
/// What is left to read once the tool is gone is already there.
const LAST_WORDS: Duration = Duration::from_millis(500);
/// A whole sign-in takes two thousand bytes.
const MAX_OUTPUT: usize = 1_000_000;
/// The end of the output, where the address, the code and the questions are looked for.
const MAX_HEARD: usize = 16_000;
const MAX_SAID: usize = 2000;

/// How a tool signs in and out.
pub(super) struct Login {
    pub enter: &'static [&'static str],
    pub leave: &'static [&'static str],
    /// Host of the page to open: no other address goes to the person.
    pub site: &'static str,
    /// The page gives a code for the tool. Otherwise the tool gives one for the page.
    pub brings_code: bool,
    /// The end of a question that leaves no choice, and its answer.
    pub only_choice: Option<(&'static str, &'static str)>,
    /// Folder of the sign-in. It is created first: the cage of Linux only opens what exists.
    pub folder: &'static str,
    /// File in JSON that it keeps beside that folder, created too. Without it, the tool complains and says how to repair it.
    pub notes: Option<&'static str>,
    /// What it needs then. No model runs, so nothing but the tool itself decides what is written there.
    pub access: &'static Access,
}

/// Receives each step.
pub(crate) type Show<'a> = dyn Fn(SignIn) + Send + Sync + 'a;

/// Runs the sign-in to its end. True when the tool says that it went through. `answers` brings what the person pastes.
pub(super) async fn enter(
    host: &Host,
    login: &'static Login,
    mut answers: mpsc::UnboundedReceiver<String>,
    show: &Show<'_>,
    cancel: &CancellationToken,
) -> Result<bool, AgentError> {
    match attempt(host, login, &mut answers, show, cancel).await? {
        Some(through) => Ok(through),
        // Codex gives up as soon as its vendor is busy for a moment. Nobody has seen anything yet: once more.
        None => attempt(host, login, &mut answers, show, cancel).await.map(|through| through == Some(true)),
    }
}

/// `None` when the tool ended without an address to open.
async fn attempt(
    host: &Host,
    login: &'static Login,
    answers: &mut mpsc::UnboundedReceiver<String>,
    show: &Show<'_>,
    cancel: &CancellationToken,
) -> Result<Option<bool>, AgentError> {
    let failed = |e: io::Error| {
        tracing::warn!(tool = host.name, error = %e, "cannot start a sign-in");
        AgentError::Failed(Note::new("sign_in_refused"))
    };
    let work = host.workdir().map_err(failed)?;
    let mut command = host.command(&work, false).map_err(failed)?;
    command.args(login.enter);
    let (mut group, (mut stdin, mut stdout, mut stderr)) = Group::start(command, work).map_err(failed)?;

    let start = Instant::now();
    let mut page = Page::new(login);
    let mut next_frame = start;
    let (mut out, mut err) = ([0; 4096], [0; 4096]);
    let ended = loop {
        let limit = if page.now.url.is_some() { TOTAL } else { NO_ADDRESS };
        tokio::select! {
            // Not by lines: a question ends without one. A stream that is closed never wins.
            Ok(size @ 1..) = stdout.read(&mut out) => page.hear(&out[..size]),
            Ok(size @ 1..) = stderr.read(&mut err) => page.hear(&err[..size]),
            Some(text) = answers.recv() => page.answer(&text),
            Ok(size) = stdin.write(&page.unsent), if !page.unsent.is_empty() => drop(page.unsent.drain(..size)),
            () = sleep_until(next_frame), if page.changed => {
                page.changed = false;
                next_frame = Instant::now() + FRAME;
                show(page.now.clone());
            }
            () = sleep_until(page.quiet_at.unwrap_or(start)), if page.quiet_at.is_some() => page.ask_again(),
            status = group.over() => break Ok(status.is_some_and(|status| status.success())),
            () = cancel.cancelled() => break Err(AgentError::Stopped),
            () = sleep_until(start + limit) => break Err(AgentError::Failed(too_late(&page.now))),
        }
        if page.heard > MAX_OUTPUT {
            break Ok(false);
        }
    };
    group.stop().await;
    let through = ended?;
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let rest = async { tokio::join!(tail(&mut stdout, &mut out), tail(&mut stderr, &mut err)) };
    let _ = timeout(LAST_WORDS, rest).await;
    page.hear(&[out, err].concat());
    let asked = page.now.url.is_some();
    show(SignIn { step: SignInStep::Checking, error: None, ..page.now });
    Ok((through || asked).then_some(through))
}

fn too_late(now: &SignIn) -> Note {
    match now.url {
        Some(_) => Note::new("sign_in_expired").with("minutes", TOTAL.as_secs() / 60),
        None => Note::new("agent_silent").with("seconds", NO_ADDRESS.as_secs()),
    }
}

/// What the tool has said so far, and what it means.
struct Page {
    login: &'static Login,
    /// The end of its output.
    raw: Vec<u8>,
    /// Bytes of its whole output.
    heard: usize,
    now: SignIn,
    /// `now` was not shown yet.
    changed: bool,
    /// What the tool has not read yet.
    unsent: Vec<u8>,
    /// When its silence will mean that it waits for another answer.
    quiet_at: Option<Instant>,
}

impl Page {
    fn new(login: &'static Login) -> Self {
        let (raw, unsent) = (Vec::new(), Vec::new());
        Self { login, raw, heard: 0, now: starting(), changed: false, unsent, quiet_at: None }
    }

    fn hear(&mut self, bytes: &[u8]) {
        self.heard += bytes.len();
        self.raw.extend_from_slice(bytes);
        self.raw.drain(..self.raw.len().saturating_sub(MAX_HEARD));
        self.changed = true;
        let text = clean(&String::from_utf8_lossy(&self.raw));
        if let Some((url, after)) = address(&text, self.login.site) {
            if self.now.url.is_none() {
                self.now.url = Some(url);
                self.now.step = SignInStep::Waiting;
                self.now.wants_code = self.login.brings_code;
            }
            if self.now.code.is_none() && !self.login.brings_code {
                self.now.code = code(after);
            }
        }
        let text = text.trim();
        self.now.said = text.chars().skip(text.chars().count().saturating_sub(MAX_SAID)).collect();
        if self.now.step == SignInStep::Checking {
            self.quiet_at = Some(Instant::now() + QUIET);
            if let Some((question, answer)) = self.login.only_choice
                && text.ends_with(question)
            {
                self.answer(answer);
            }
        }
    }

    fn answer(&mut self, text: &str) {
        self.unsent.extend_from_slice(text.as_bytes());
        self.unsent.push(b'\n');
        self.now.step = SignInStep::Checking;
        self.now.error = None;
        self.changed = true;
        self.quiet_at = None;
    }

    fn ask_again(&mut self) {
        self.now.step = SignInStep::Waiting;
        // Gemini may have several plans to choose from. A tool that only wants the code did not get all of it.
        let only_wants_code = self.login.only_choice.is_none();
        self.now.error =
            Some(Note::new(if only_wants_code { "sign_in_code_incomplete" } else { "sign_in_asks_again" }));
        self.changed = true;
        self.quiet_at = None;
    }
}

pub(crate) fn starting() -> SignIn {
    SignIn { step: SignInStep::Starting, url: None, code: None, wants_code: false, said: String::new(), error: None }
}

/// Without the colours. A blank takes the place of other control characters, so that none of them glues two words together.
fn clean(raw: &str) -> String {
    let mut text = String::with_capacity(raw.len());
    let mut rest = raw.chars();
    while let Some(c) = rest.next() {
        if c == '\x1b' && rest.as_str().starts_with('[') {
            rest.next();
            rest.find(|c| ('@'..='~').contains(c));
        } else {
            text.push(if c.is_control() && c != '\n' { ' ' } else { c });
        }
    }
    text
}

/// The page to open, and what comes after it. Only once a blank follows: until then the address may be cut.
fn address<'a>(text: &'a str, site: &str) -> Option<(String, &'a str)> {
    text.match_indices("https://").find_map(|(at, _)| {
        let (found, after) = text[at..].split_once(char::is_whitespace)?;
        let url = Url::parse(found).ok()?;
        let plain = url.username().is_empty() && url.password().is_none() && url.port().is_none();
        (url.host_str() == Some(site) && plain).then(|| (url.into(), after))
    })
}

/// Alone on its line: `ABCD-EFGH` or `ABCD-EFGHJ`. The last line may be cut.
fn code(text: &str) -> Option<String> {
    let known = |b: u8| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'-';
    let (lines, _) = text.rsplit_once('\n')?;
    let found = lines.lines().map(str::trim).find(|line| {
        line.bytes().all(known) && line.split_once('-').is_some_and(|(a, b)| a.len() == 4 && matches!(b.len(), 4 | 5))
    });
    found.map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::Mutex;

    use super::super::Tool;
    use super::super::tests::host;
    use super::super::{claude::Claude, codex::Codex, gemini::Gemini, grok::Grok, muse::Muse};
    use super::*;

    const CLAUDE: &str = "echo 'Opening browser to sign in…'; echo \"If the browser didn't open, visit:\"; echo \
        'https://claude.ai/oauth/authorize?a=1&b=2'; printf 'Paste code here if prompted > '";
    const CODEX: &str = r"printf 'Welcome to Codex [v\033[90m0.180.0\033[0m]\n1. Open this link\n   \033[94mhttps://auth.openai.com/codex/device\033[0m\n\n2. Enter this code\n   \033[94mABCD-EF'; sleep 0.3; printf 'GHJ\033[0m\n\n\033[90mContinue only if you started this.\033[0m\n'";
    const GEMINI: &str = "printf 'Open this URL in a browser to sign in with Google:\\n\\n  \
        https://accounts.google.com/o/oauth2/auth?x=1\\n\\nPaste the authorization code and press Enter:\\n'";
    const MUSE: &str = "printf 'Open this page to sign in:\\n  https://auth.meta.com/oauth/device/?code=ABCD-EFGH\\nconfirm \
        this code matches:\\n  ABCD-EFGH\\n\\nWaiting for approval…\\n'";
    const GROK: &str = r"printf 'To sign in:\n\n  https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH\n\nConfirm this code:\n\n  ABCD-EFGH\n\nWaiting for authorization...\n' >&2; sleep 0.5; printf '\r\033[K✓ Signed in\n' >&2";
    /// What the tools that are given a code do with it.
    const READS: &str = r#"
        while read -r code; do case "$code" in
            good) echo 'Login successful.'; exit 0 ;;
            half) echo "That doesn't look like the full code." ;;
            *) echo "Couldn't log in: that code wasn't accepted." >&2; exit 1 ;;
        esac; done"#;

    struct Played {
        steps: Vec<SignIn>,
        ended: Result<bool, String>,
    }

    impl Played {
        fn last(&self) -> &SignIn {
            self.steps.last().unwrap()
        }
        /// Without those that only bring more text.
        fn path(&self) -> Vec<&'static str> {
            let mut path: Vec<_> = self.steps.iter().map(|now| now.step.as_str()).collect();
            path.dedup();
            path
        }
    }

    /// `script` takes the place of a tool. `person` sees each step, answers with `Some`, and gives up with an empty text.
    async fn play<T: Tool>(
        dir: &Path,
        script: &str,
        person: impl Fn(&SignIn) -> Option<&'static str> + Send + Sync,
    ) -> Played {
        let (send, answers) = mpsc::unbounded_channel();
        let (steps, cancel) = (Mutex::new(Vec::new()), CancellationToken::new());
        let show = |now: SignIn| {
            match person(&now) {
                Some("") => cancel.cancel(),
                Some(text) => send.send(text.to_owned()).unwrap(),
                None => {}
            }
            // A busy machine has the time to show the start, another does not.
            if now.step != SignInStep::Starting {
                steps.lock().unwrap().push(now);
            }
        };
        let ended = enter(&host(dir, script), T::LOGIN, answers, &show, &cancel).await;
        Played { ended: ended.map_err(|e| e.to_string()), steps: steps.into_inner().unwrap() }
    }

    /// Answers once, as soon as the tool waits.
    fn once(text: &'static str) -> impl Fn(&SignIn) -> Option<&'static str> + Send + Sync {
        let left = Mutex::new(Some(text));
        move |now| if now.step == SignInStep::Waiting { left.lock().unwrap().take() } else { None }
    }

    #[tokio::test]
    async fn the_page_gives_a_code_to_the_tool() {
        async fn check<T: Tool>(screen: &str, url: &str) {
            let dir = tempfile::tempdir().unwrap();
            let script = format!("{screen}\n{READS}");
            let played = play::<T>(dir.path(), &script, once("good")).await;
            assert_eq!((played.path(), &played.ended), (vec!["waiting", "checking"], &Ok(true)));
            let first = &played.steps[0];
            assert_eq!((first.url.as_deref(), &first.code, first.wants_code), (Some(url), &None, true));
            assert!(played.last().said.ends_with("Login successful."), "{}", played.last().said);

            let played = play::<T>(dir.path(), &script, once("bad")).await;
            assert_eq!((played.path(), &played.ended), (vec!["waiting", "checking"], &Ok(false)));
            assert!(played.last().said.contains("that code wasn't accepted"));
        }
        check::<Claude>(CLAUDE, "https://claude.ai/oauth/authorize?a=1&b=2").await;
        check::<Gemini>(GEMINI, "https://accounts.google.com/o/oauth2/auth?x=1").await;
    }

    #[tokio::test]
    async fn the_tool_gives_a_code_for_the_page() {
        async fn check<T: Tool>(screen: &str, url: &str, code: &str) {
            let dir = tempfile::tempdir().unwrap();
            for (end, through) in [("exit 0", true), ("echo 'the request was denied' >&2; exit 1", false)] {
                let played = play::<T>(dir.path(), &format!("{screen}; sleep 0.5; {end}"), |_| None).await;
                assert_eq!((played.path(), &played.ended), (vec!["waiting", "checking"], &Ok(through)));
                assert!(played.steps.iter().all(|now| now.url.as_deref() == Some(url) && !now.wants_code));
                // Never half of it.
                assert!(played.steps.iter().all(|now| now.code.as_deref().is_none_or(|shown| shown == code)));
                assert_eq!(played.last().code.as_deref(), Some(code));
                assert!(!played.last().said.contains('\x1b') && !played.last().said.contains('\r'));
            }
        }
        check::<Codex>(CODEX, "https://auth.openai.com/codex/device", "ABCD-EFGHJ").await;
        check::<Muse>(MUSE, "https://auth.meta.com/oauth/device/?code=ABCD-EFGH", "ABCD-EFGH").await;
        check::<Grok>(GROK, "https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH", "ABCD-EFGH").await;
    }

    #[tokio::test]
    async fn a_tool_may_ask_again() {
        let dir = tempfile::tempdir().unwrap();
        let person = |now: &SignIn| match (now.step, &now.error) {
            (SignInStep::Waiting, None) => Some("half"),
            (SignInStep::Waiting, Some(why)) if why.code == "sign_in_code_incomplete" => Some("good"),
            _ => None,
        };
        let played = play::<Claude>(dir.path(), &format!("{CLAUDE}\n{READS}"), person).await;
        assert_eq!((played.path(), &played.ended), (vec!["waiting", "checking", "waiting", "checking"], &Ok(true)));
        assert_eq!(played.last().error, None);
    }

    #[tokio::test]
    async fn a_question_without_a_choice_is_answered_and_the_others_are_for_the_person() {
        let plans = |last: u8| {
            format!(
                "{GEMINI}; read -r code; printf 'Select a plan:\\n  1. pro\\nEnter plan number (1-{last}, or q to cancel): '
                read -r plan; echo \"plan $plan\"; [ \"$plan\" = {last} ]"
            )
        };
        let dir = tempfile::tempdir().unwrap();
        let played = play::<Gemini>(dir.path(), &plans(1), once("code")).await;
        assert_eq!((played.path(), &played.ended), (vec!["waiting", "checking"], &Ok(true)));

        let person = |now: &SignIn| match (now.step, &now.error) {
            (SignInStep::Waiting, None) => Some("code"),
            (SignInStep::Waiting, Some(why)) if why.code == "sign_in_asks_again" => Some("2"),
            _ => None,
        };
        let played = play::<Gemini>(dir.path(), &plans(2), person).await;
        assert_eq!((played.path(), &played.ended), (vec!["waiting", "checking", "waiting", "checking"], &Ok(true)));
    }

    #[tokio::test(start_paused = true)]
    async fn a_silent_tool_is_not_waited_for() {
        let dir = tempfile::tempdir().unwrap();
        let played = play::<Claude>(dir.path(), "echo hello; exec sleep 100", |_| None).await;
        assert_eq!(played.ended, Err("agent_silent".into()));
    }

    #[tokio::test]
    async fn nobody_has_more_than_fifteen_minutes() {
        let dir = tempfile::tempdir().unwrap();
        let person = |now: &SignIn| {
            if now.url.is_some() {
                tokio::time::pause(); // From here on, the clock jumps to the next deadline.
            }
            None
        };
        let played = play::<Muse>(dir.path(), &format!("{MUSE}; exec sleep 100"), person).await;
        assert_eq!(played.ended, Err("sign_in_expired".into()));
    }

    #[tokio::test]
    async fn a_vendor_that_is_busy_for_a_moment_is_asked_again() {
        let dir = tempfile::tempdir().unwrap();
        let tries = dir.path().join("tries");
        let count = || std::fs::read_to_string(&tries).unwrap().lines().count();
        let busy = format!("echo try >> {}; echo '503 Service Unavailable' >&2", tries.display());
        let second = format!("{busy}; [ $(wc -l < {}) = 2 ] || exit 1; {MUSE}", tries.display());
        let played = play::<Muse>(dir.path(), &second, |_| None).await;
        assert_eq!((played.ended, count()), (Ok(true), 2));

        let played = play::<Muse>(dir.path(), &format!("{busy}; exit 1"), |_| None).await;
        assert_eq!((&played.ended, count()), (&Ok(false), 4));
        assert_eq!(played.last().said, "503 Service Unavailable");
    }

    #[tokio::test]
    async fn a_flood_is_stopped() {
        let dir = tempfile::tempdir().unwrap();
        let start = Instant::now();
        let played = play::<Grok>(dir.path(), "exec yes https://accounts.x.ai/abc", |_| None).await;
        assert_eq!(played.ended, Ok(false));
        assert!(start.elapsed() < Duration::from_secs(10));
        assert!(played.steps.len() < 20, "{} steps for one address", played.steps.len());
        assert!(played.steps.iter().all(|now| now.said.chars().count() <= MAX_SAID));
    }

    #[tokio::test]
    async fn giving_up_kills_a_tool_that_does_not_listen_and_its_children() {
        let dir = tempfile::tempdir().unwrap();
        let pids = dir.path().join("pids");
        let script = format!(
            "trap '' TERM HUP INT; (trap '' TERM; exec sleep 60) & echo $$ $! > {}; {MUSE}; while :; do sleep 1; done",
            pids.display()
        );
        let played = play::<Muse>(dir.path(), &script, |now| now.url.is_some().then_some("")).await;
        assert_eq!(played.ended, Err("stopped".into()));
        for pid in std::fs::read_to_string(pids).unwrap().split_whitespace() {
            let alive = || std::process::Command::new("/bin/kill").args(["-0", pid]).output().unwrap().status.success();
            for _ in 0..100 {
                if alive() {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            }
            assert!(!alive(), "{pid}");
        }
    }

    #[test]
    fn only_the_page_of_the_vendor_is_shown_and_only_whole() {
        let found = |text: &str| address(text, "claude.ai").map(|(url, _)| url);
        assert_eq!(found("see https://claude.ai/a?b=c%3A&d=e+f\n"), Some("https://claude.ai/a?b=c%3A&d=e+f".into()));
        assert_eq!(found("not https://example.com/ but https://claude.ai/b "), Some("https://claude.ai/b".into()));
        for wrong in [
            "https://claude.ai/cut",
            "http://claude.ai/a\n",
            "https://claude.ai.example.com/a\n",
            "https://claude.ai@example.com/a\n",
            "https://someone@claude.ai/a\n",
            "https://claude.ai:8443/a\n",
            "javascript:alert(1)//https://\n",
        ] {
            assert_eq!(found(wrong), None, "{wrong}");
        }
        // A link that a terminal would hide behind a text.
        let link = clean("\x1b]8;;https://claude.ai/a\x07https://claude.ai/a\x1b]8;;\x07\n");
        assert_eq!(found(&link), Some("https://claude.ai/a".into()));
        assert_eq!(clean("\x1b[1;32mgreen\x1b[0m\r\x1b[K✓ été\x00\n\x1b[9"), "green ✓ été \n");
    }
}
