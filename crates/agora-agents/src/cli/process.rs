//! Runs a command line tool and reads it line by line. Whatever happens, its process group and its working directory are
//! gone afterwards. On macOS, a process that left the group lives on, still in its cage: only Linux ties it to the tool.

use std::io;
use std::ops::ControlFlow;
use std::process::{ExitStatus, Stdio};
use std::time::Duration;

use nix::sys::signal::{Signal, killpg};
use nix::unistd::Pid;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStderr, ChildStdin, ChildStdout, Command};
use tokio::time::{sleep, timeout};
use tokio_util::sync::CancellationToken;

use super::sandbox::Workdir;

/// A longer line is cut: its pieces are not valid JSON and are skipped.
const MAX_LINE: u64 = 8_000_000;
const MAX_OUTPUT: usize = 60_000_000;
/// Only the end of the error output is kept, where the reason is.
const MAX_TRACE: usize = 4_000;
/// Once the answer is complete, time left to the tool to save its session, a renewed token for instance.
const TIDY_UP: Duration = Duration::from_secs(3);
/// Between asking the tool to stop and killing it.
const GRACE: Duration = Duration::from_secs(2);

pub(super) struct Job {
    pub command: Command,
    /// Removed when the job is over.
    pub work: Workdir,
    pub input: Vec<u8>,
    /// Keeps the standard input open after `input`, for tools that stop when it closes.
    pub keep_open: bool,
}

pub(super) struct Limits {
    pub total: Duration,
    /// Longest silence, for tools that give news while they think.
    pub idle: Option<Duration>,
}

/// Why a job ended before its answer was complete.
#[derive(Debug, PartialEq)]
pub(super) enum Exit {
    Stopped,
    Timeout,
    Silent,
    TooLong,
    /// The model used a tool, and may not.
    UsedTool,
    /// The tool gave up. Holds what it said about it.
    Ended(String),
}

/// Runs the job until `on_line` breaks with a value.
pub(super) async fn run<T: Send>(
    job: Job,
    limits: Limits,
    cancel: &CancellationToken,
    on_line: impl FnMut(&str) -> ControlFlow<T> + Send,
) -> Result<T, Exit> {
    let Job { command, work, input, keep_open } = job;
    if cancel.is_cancelled() {
        return Err(Exit::Stopped);
    }
    let (group, (mut stdin, stdout, mut stderr)) =
        Group::start(command, work).map_err(|e| Exit::Ended(e.to_string()))?;
    let mut stdout = BufReader::new(stdout);
    let mut trace = Vec::new();

    let feed = async move {
        let _ = stdin.write_all(&input).await; // A tool may die before it has read the question.
        if keep_open {
            std::future::pending::<()>().await;
        }
    };
    let mut result = tokio::select! {
        () = cancel.cancelled() => Err(Exit::Stopped),
        () = sleep(limits.total) => Err(Exit::Timeout),
        found = read(&mut stdout, limits.idle, on_line) => found,
        // Runs beside the others, and never wins.
        () = async { tokio::join!(feed, tail(&mut stderr, &mut trace)); std::future::pending().await } => unreachable!("pending"),
    };

    let patience = match result {
        Ok(_) => TIDY_UP,
        Err(Exit::Ended(_)) => GRACE,
        Err(_) => {
            group.signal(Signal::SIGTERM);
            GRACE
        }
    };
    // Both streams close when the last process of the group is gone.
    let mut nowhere = tokio::io::sink();
    let drain = async { tokio::join!(tokio::io::copy(&mut stdout, &mut nowhere), tail(&mut stderr, &mut trace)) };
    let _ = timeout(patience, drain).await;
    group.end().await;

    if let Err(Exit::Ended(reason)) = &mut result {
        *reason = String::from_utf8_lossy(&trace).into_owned();
    }
    result
}

/// Hands over whole lines, so a character is never cut in two.
async fn read<T>(
    from: &mut (impl AsyncBufReadExt + Unpin),
    idle: Option<Duration>,
    mut on_line: impl FnMut(&str) -> ControlFlow<T>,
) -> Result<T, Exit> {
    let mut output = 0;
    let mut line = Vec::new();
    loop {
        line.clear();
        let mut limited = (&mut *from).take(MAX_LINE);
        let next = limited.read_until(b'\n', &mut line);
        let size = match idle {
            Some(longest) => timeout(longest, next).await.map_err(|_| Exit::Silent)?,
            None => next.await,
        };
        match size {
            Ok(0) | Err(_) => return Err(Exit::Ended(String::new())),
            Ok(size) => output += size,
        }
        if output > MAX_OUTPUT {
            return Err(Exit::TooLong);
        }
        if let ControlFlow::Break(value) = on_line(&String::from_utf8_lossy(&line)) {
            return Ok(value);
        }
    }
}

/// Keeps the end of a stream.
pub(super) async fn tail(from: &mut (impl AsyncRead + Unpin), trace: &mut Vec<u8>) {
    let mut chunk = [0; 4096];
    while let Ok(size @ 1..) = from.read(&mut chunk).await {
        trace.extend_from_slice(&chunk[..size]);
        trace.drain(..trace.len().saturating_sub(MAX_TRACE));
    }
}

/// A tool and everything it started. Dropping it kills them all, then removes the working directory.
pub(super) struct Group {
    child: Child,
    /// `None` once the tool is reaped: its number may then belong to another program.
    id: Option<Pid>,
    _work: Workdir,
}

impl Group {
    /// `work` is removed once the tool is gone.
    pub fn start(mut command: Command, work: Workdir) -> io::Result<(Self, (ChildStdin, ChildStdout, ChildStderr))> {
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).process_group(0);
        let mut child = command.spawn()?;
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            unreachable!("the three streams are piped above");
        };
        let id = child.id().and_then(|id| i32::try_from(id).ok()).map(Pid::from_raw);
        Ok((Self { child, id, _work: work }, (stdin, stdout, stderr)))
    }

    /// Waits for the tool to end by itself, and kills what it left behind.
    pub async fn over(&mut self) -> Option<ExitStatus> {
        let status = self.child.wait().await.ok();
        // Reaped this very moment: nobody else has its number yet.
        self.signal(Signal::SIGKILL);
        self.id = None;
        status
    }

    /// Asks the tool to stop, then kills it.
    pub async fn stop(mut self) {
        self.signal(Signal::SIGTERM);
        let _ = timeout(GRACE, self.over()).await;
        self.end().await;
    }

    fn signal(&self, signal: Signal) {
        if let Some(id) = self.id {
            let _ = killpg(id, signal); // Already gone is what we want.
        }
    }

    /// Kills before reaping: until then nobody else can get this group number.
    async fn end(mut self) {
        self.signal(Signal::SIGKILL);
        let _ = self.child.wait().await;
        self.id = None;
    }
}

impl Drop for Group {
    fn drop(&mut self) {
        self.signal(Signal::SIGKILL);
    }
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};
    use std::time::Instant;

    use super::*;

    const LONG: Duration = Duration::from_secs(20);

    fn shell(script: &str) -> (Job, PathBuf) {
        let work = Workdir::new(None).unwrap();
        let root = work.root().to_owned();
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]).current_dir(&root);
        (Job { command, work, input: Vec::new(), keep_open: false }, root)
    }

    fn limits(total: Duration, idle: Option<Duration>) -> Limits {
        Limits { total, idle }
    }

    fn until(expected: &'static str) -> impl FnMut(&str) -> ControlFlow<()> {
        move |line| if line.trim() == expected { ControlFlow::Break(()) } else { ControlFlow::Continue(()) }
    }

    fn alive(pid: &str) -> bool {
        nix::sys::signal::kill(Pid::from_raw(pid.trim().parse().unwrap()), None).is_ok()
    }

    /// The grandchild ignores polite requests, like a tool that hangs.
    const STUBBORN: &str =
        "(trap '' TERM; echo $(exec sh -c 'echo $PPID') > pid; echo ready; while :; do sleep 0.1; done) & wait";

    async fn started(root: &Path) -> String {
        loop {
            if let Ok(pid) = std::fs::read_to_string(root.join("pid"))
                && pid.ends_with('\n')
            {
                return pid;
            }
            sleep(Duration::from_millis(10)).await;
        }
    }

    async fn gone(pid: &str) -> bool {
        for _ in 0..100 {
            if !alive(pid) {
                return true;
            }
            sleep(Duration::from_millis(10)).await;
        }
        false
    }

    #[tokio::test]
    async fn lines_are_whole_however_the_bytes_arrive() {
        let text = "{\"a\":\"été 🦀\"}\nlast line without a break — é";
        for size in [1, 2, 3, 7, 1024] {
            let (mut write, from) = tokio::io::duplex(size);
            let writer = async move { write.write_all(text.as_bytes()).await.unwrap() };
            let mut lines = Vec::new();
            let mut from = BufReader::new(from);
            let read = read::<()>(&mut from, None, |line| {
                lines.push(line.trim_end().to_owned());
                ControlFlow::Continue(())
            });
            let (end, ()) = tokio::join!(read, writer);
            assert_eq!(end, Err(Exit::Ended(String::new())));
            assert_eq!(lines, text.split('\n').collect::<Vec<_>>());
        }
    }

    #[tokio::test]
    async fn a_large_question_does_not_block_a_talkative_tool() {
        let (mut job, root) = shell("cat; echo; echo end");
        job.input = "0123456789\n".repeat(100_000).into_bytes();
        let done = run(job, limits(LONG, None), &CancellationToken::new(), until("end")).await;
        assert_eq!(done, Ok(()));
        assert!(!root.exists());
    }

    #[tokio::test]
    async fn an_open_input_lets_the_tool_talk() {
        let (mut job, _) = shell("read -r x; echo \"$x\"; read -r y; echo closed");
        (job.input, job.keep_open) = (b"hello\n".to_vec(), true);
        assert_eq!(run(job, limits(LONG, None), &CancellationToken::new(), until("hello")).await, Ok(()));
    }

    #[tokio::test]
    async fn a_tool_that_gives_up_says_why() {
        let (job, root) = shell("echo noise; echo 'not signed in' >&2; exit 1");
        let ended = run(job, limits(LONG, None), &CancellationToken::new(), until("end")).await;
        assert_eq!(ended, Err(Exit::Ended("not signed in\n".into())));
        assert!(!root.exists());
    }

    #[tokio::test]
    async fn stopping_kills_the_whole_family() {
        let (job, root) = shell(STUBBORN);
        let cancel = CancellationToken::new();
        let stop = async {
            let pid = started(&root).await;
            cancel.cancel();
            pid
        };
        let (ended, pid) = tokio::join!(run(job, limits(LONG, None), &cancel, until("end")), stop);
        assert_eq!(ended, Err(Exit::Stopped));
        assert!(gone(&pid).await);
        assert!(!root.exists());
    }

    #[tokio::test]
    async fn dropping_the_call_kills_the_whole_family() {
        let (job, root) = shell(STUBBORN);
        let cancel = CancellationToken::new();
        let pid = tokio::select! {
            _ = run(job, limits(LONG, None), &cancel, until("end")) => unreachable!(),
            pid = started(&root) => pid,
        };
        assert!(gone(&pid).await);
        assert!(!root.exists());
    }

    #[tokio::test]
    async fn silence_and_slowness_are_told_apart() {
        let short = Duration::from_millis(300);
        let start = Instant::now();
        let (job, _) = shell("exec sleep 30");
        let cancel = CancellationToken::new();
        assert_eq!(run(job, limits(LONG, Some(short)), &cancel, until("end")).await, Err(Exit::Silent));
        let (job, _) = shell("while :; do echo news; sleep 0.05; done");
        assert_eq!(run(job, limits(short, Some(LONG)), &cancel, until("end")).await, Err(Exit::Timeout));
        assert!(start.elapsed() < Duration::from_secs(10));
    }
}
