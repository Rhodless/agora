//! The cage every tool runs in.
//!
//! An agent reads text written by many people and searches the web: it may be talked into anything. So whatever a tool
//! is told to do, it finds an unreadable home directory, except for what this very tool needs to sign in; it writes
//! nowhere else than there and in its working directory; it runs no other program, reaches no other application and
//! signals no other process.
//!
//! macOS enforces this with `sandbox-exec`, Linux with bubblewrap, where two promises are weaker: programs of `/usr`
//! can run, inside the same cage, and services listening on this machine can be reached, since the network is shared.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};
use std::time::Duration;

use agora_types::Note;
use tempfile::TempDir;
use tokio::process::Command;

use super::locate::Installed;

const SANDBOX_EXEC: &str = "/usr/bin/sandbox-exec";

/// What a tool needs, besides its own program. Paths are relative to the home directory, and each one is the beginning
/// of a path: `.claude.json` also covers its lock and its temporary copies.
pub(super) struct Access {
    pub read: &'static [&'static str],
    /// Read and written: session, cache, renewed token.
    pub write: &'static [&'static str],
    /// Exceptions to both lists: other conversations, and the personal instructions of the person signed in.
    pub hide: &'static [&'static str],
    /// Hidden while the tool answers, but open when it is asked about itself: no model reads anything then, and some
    /// tools refuse to say who is signed in without their settings.
    pub settings: &'static [&'static str],
    /// Where it files its conversations, one folder per working directory. Only the folder of this call is open, and it is
    /// removed with the rest.
    pub sessions: Option<&'static str>,
    /// Other programs it runs, as absolute paths.
    pub programs: &'static [&'static str],
    /// Gives the tool an empty home, where only these paths are linked: for a tool whose settings and history cannot be
    /// left out otherwise.
    pub empty_home: Option<&'static [&'static str]>,
}

/// macOS changes the keychain file from the process itself. Without write access a renewed token would be lost, and the
/// person signed out of their tool.
pub(super) const KEYCHAIN: [&str; 2] = ["Library/Keychains/login.keychain-db", "Library/Keychains/.fl"];

pub(super) enum Cage {
    SandboxExec,
    /// Holds the path of `bwrap`.
    Bubblewrap(PathBuf),
    /// Someone set `AGORA_UNSANDBOXED=1`: Agora already runs in a container of its own.
    Open,
}

impl Cage {
    pub fn detect() -> Result<Self, Note> {
        if std::env::var_os("AGORA_UNSANDBOXED").is_some_and(|value| value == "1") {
            return Ok(Self::Open);
        }
        if cfg!(target_os = "macos") && Path::new(SANDBOX_EXEC).exists() {
            return Ok(Self::SandboxExec);
        }
        let bwrap = ["/usr/bin/bwrap", "/usr/local/bin/bwrap", "/bin/bwrap"].map(PathBuf::from);
        match bwrap.into_iter().find(|path| cfg!(target_os = "linux") && path.exists()) {
            Some(path) => Ok(Self::Bubblewrap(path)),
            None => Err(Note::new("agent_unsandboxed")),
        }
    }

    /// The command that runs a tool in this cage, with an environment that holds nothing of the server.
    pub fn command(&self, tenant: &Tenant, work: &Workdir) -> std::io::Result<Command> {
        let Tenant { tool, access, home, .. } = *tenant;
        let mut command = match self {
            Self::SandboxExec => {
                let mut command = Command::new(SANDBOX_EXEC);
                command.arg("-p").arg(profile(tenant, work)).arg(&tool.program);
                command
            }
            Self::Bubblewrap(bwrap) => {
                let mut command = Command::new(bwrap);
                command.args(bubblewrap(tenant, work.root())).arg("--").arg(&tool.program);
                command
            }
            Self::Open => Command::new(&tool.program),
        };
        let home = match access.empty_home {
            Some(links) => work.empty_home(home, links)?,
            None => home.to_owned(),
        };
        command.args(&tool.script).current_dir(work.empty()).env_clear().envs(environment(work, &home));
        Ok(command)
    }
}

/// Name of what keeps the tools in their cage on this machine, or why nothing does.
pub fn sandbox_name() -> Result<&'static str, Note> {
    Cage::detect().map(|cage| match cage {
        Cage::SandboxExec => "sandbox-exec",
        Cage::Bubblewrap(_) => "bubblewrap",
        Cage::Open => "none, turned off by AGORA_UNSANDBOXED",
    })
}

/// Who goes in the cage.
#[derive(Clone, Copy)]
pub(super) struct Tenant<'a> {
    pub tool: &'a Installed,
    pub access: &'a Access,
    /// Home directory of the person signed in.
    pub home: &'a Path,
    /// Folder of Agora, which may be outside of the home directory.
    pub data: Option<&'a Path>,
    /// A model is about to read and write, as opposed to a tool asked about itself.
    pub answering: bool,
}

impl Tenant<'_> {
    fn hidden(&self) -> Vec<PathBuf> {
        let settings = if self.answering { self.access.settings } else { &[] };
        self.access.hide.iter().chain(settings).chain(&self.access.sessions).map(|path| self.home.join(path)).collect()
    }
}

/// A private directory for one call, removed with everything in it when dropped.
pub(super) struct Workdir {
    root: PathBuf,
    /// Folder of this call among the conversations of the tool.
    session: Option<PathBuf>,
    _dir: TempDir,
}

impl Workdir {
    /// `sessions` is where the tool files its conversations.
    pub fn new(sessions: Option<&Path>) -> std::io::Result<Self> {
        // Sandbox rules only know real paths, and the temporary directory of macOS is behind a link.
        let parent = std::env::temp_dir().canonicalize()?;
        let dir = tempfile::Builder::new()
            .prefix("agora-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(parent)?;
        let root = dir.path().to_owned();
        let session = sessions.map(|all| all.join(root.join("empty").to_string_lossy().replace('/', "%2F")));
        let work = Self { root, session, _dir: dir };
        fs::create_dir(work.empty())?;
        fs::create_dir(work.tmp())?;
        Ok(work)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }
    /// Where the question is written, for tools that read it from a file.
    pub fn prompt(&self) -> PathBuf {
        self.root.join("prompt.txt")
    }
    /// Where the tool is started: nothing to see there.
    fn empty(&self) -> PathBuf {
        self.root.join("empty")
    }
    fn tmp(&self) -> PathBuf {
        self.root.join("tmp")
    }

    fn empty_home(&self, home: &Path, links: &[&str]) -> std::io::Result<PathBuf> {
        let own = self.root.join("home");
        fs::create_dir(&own)?;
        for path in links {
            let (from, to) = (home.join(path), own.join(path));
            if let (true, Some(parent)) = (from.exists(), to.parent()) {
                fs::create_dir_all(parent)?;
                symlink(from, to)?;
            }
        }
        Ok(own)
    }
}

impl Drop for Workdir {
    fn drop(&mut self) {
        for dir in self.session.iter().chain([&self.root]) {
            // A process that was just killed may still be writing its last file.
            for _ in 0..5 {
                if fs::remove_dir_all(dir).is_ok() || !dir.exists() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
}

fn environment(work: &Workdir, home: &Path) -> Vec<(&'static str, OsString)> {
    let tmp = work.tmp();
    let mut all: Vec<(&str, OsString)> = vec![
        ("HOME", home.into()),
        ("LANG", "C.UTF-8".into()),
        ("PATH", "/usr/bin:/bin:/usr/sbin:/sbin".into()),
        ("TERM", "dumb".into()),
        ("NO_COLOR", "1".into()),
        ("TMPDIR", tmp.clone().into()),
        // Claude Code would otherwise share /tmp/claude-<uid> with the other sessions of the machine.
        ("CLAUDE_CODE_TMPDIR", tmp.clone().into()),
        // Codex keeps its conversations in databases: these ones go away with the call.
        ("CODEX_SQLITE_HOME", tmp.into()),
        // An update would write outside of the cage.
        ("DISABLE_AUTOUPDATER", "1".into()),
        ("GROK_DISABLE_AUTOUPDATER", "1".into()),
        ("MUSE_NO_AUTO_UPDATE", "1".into()),
    ];
    // The keychain files its entries under the name of the user.
    if let Some(user) = std::env::var_os("USER") {
        all.extend([("USER", user.clone()), ("LOGNAME", user)]);
    }
    all
}

/// Profile for `sandbox-exec`. The last matching rule wins, but only within an operation: a rule on `file-read-data`
/// always beats a rule on `file-read*`.
fn profile(tenant: &Tenant, work: &Workdir) -> String {
    let Tenant { tool, access, home, data, .. } = *tenant;
    let under_home = |paths: &[&str]| paths.iter().map(|path| home.join(path)).collect::<Vec<_>>();
    let (write, hide) = (under_home(access.write), tenant.hidden());
    let read = [under_home(access.read), tool.files.clone(), tool.programs.clone()].concat();
    let programs = [tool.programs.clone(), access.programs.iter().map(PathBuf::from).collect()].concat();
    let root = [work.root()];
    let private = [
        "/Users",
        "/Volumes",
        "/private/tmp",
        "/private/var/folders",
        "/private/var/root",
        "/opt/homebrew/var",
        "/usr/local/var",
    ];
    let private = private.iter().map(Path::new).chain(data);

    let mut rules = vec![
        "(version 1)".to_owned(),
        "(allow default)".to_owned(),
        format!("(deny file-read-data {})", rule("subpath", private)),
        "(deny file-write*)".to_owned(),
        format!(
            "(allow file-read-data {} {} {} {})",
            rule("subpath", root),
            rule("literal", under_home(&[".CFUserTextEncoding", ".config"])),
            rule("prefix", &read),
            rule("prefix", &write),
        ),
        format!(
            "(allow file-write* {} {} {})",
            rule("subpath", root),
            rule("prefix", &write),
            rule("literal", ["/dev/null", "/dev/tty", "/dev/dtracehelper"]),
        ),
    ];
    if !hide.is_empty() {
        // Renaming the directory that holds a hidden path would take it out of its rule: these directories stay put.
        let pinned: BTreeSet<&Path> = hide.iter().filter_map(|path| path.parent()).collect();
        rules.push(format!("(deny file-read-data file-write* {})", rule("prefix", &hide)));
        rules.push(format!("(deny file-write-unlink {})", rule("literal", pinned)));
    }
    if let Some(session) = &work.session {
        rules.push(format!("(allow file-read-data file-write* {})", rule("subpath", [session])));
    }
    rules.extend([
        "(deny process-exec*)".to_owned(),
        format!("(allow process-exec* {})", rule("prefix", &programs)),
        "(deny signal)".to_owned(),
        "(allow signal (target same-sandbox))".to_owned(),
        "(deny mach-lookup (global-name \"com.apple.pasteboard.1\"))".to_owned(),
        "(deny appleevent-send)".to_owned(),
        "(deny lsopen)".to_owned(),
        "(deny network-outbound (remote unix-socket) (remote ip \"localhost:*\"))".to_owned(),
        "(allow network-outbound (literal \"/private/var/run/mDNSResponder\"))".to_owned(),
    ]);
    rules.join("\n")
}

/// One filter per path, quoted: a JSON string is also a valid string of the profile language.
fn rule<P: AsRef<Path>>(kind: &str, paths: impl IntoIterator<Item = P>) -> String {
    let filter = |path: P| format!("({kind} {})", serde_json::Value::from(path.as_ref().to_string_lossy()));
    paths.into_iter().map(filter).collect::<Vec<_>>().join(" ")
}

/// What programs need to run at all.
const SYSTEM: &[&str] = &[
    "/usr",
    "/bin",
    "/sbin",
    "/lib",
    "/lib32",
    "/lib64",
    "/nix/store",
    "/etc/ssl",
    "/etc/pki",
    "/etc/ca-certificates",
    "/etc/alternatives",
    "/etc/ld.so.cache",
    "/etc/resolv.conf",
    "/etc/nsswitch.conf",
    "/etc/hosts",
    "/etc/localtime",
    "/etc/passwd",
    "/etc/group",
];

/// Arguments for `bwrap`. Nothing of the machine exists in there unless it is listed, and later arguments cover earlier
/// ones: the home directory is emptied, then receives what the tool needs, then hidden paths are covered.
fn bubblewrap(tenant: &Tenant, root: &Path) -> Vec<OsString> {
    let Tenant { tool, access, home, .. } = *tenant;
    let under_home = |paths: &[&str]| paths.iter().flat_map(|path| starting_with(&home.join(path))).collect::<Vec<_>>();
    let mut args: Vec<OsString> = Vec::new();
    let mut add = |option: &str, paths: &[&Path]| {
        args.push(option.into());
        args.extend(paths.iter().map(OsString::from));
    };

    // `--new-session` takes the terminal away, `--die-with-parent` makes up for the process group it leaves.
    for option in ["--unshare-all", "--share-net", "--new-session", "--die-with-parent"] {
        add(option, &[]);
    }
    add("--tmpfs", &[home]);
    for path in SYSTEM.iter().map(Path::new) {
        add("--ro-bind-try", &[path, path]);
    }
    add("--proc", &[Path::new("/proc")]);
    add("--dev", &[Path::new("/dev")]);
    add("--tmpfs", &[Path::new("/tmp")]);
    add("--bind", &[root, root]);
    // Links come last: bubblewrap follows them, so what they point to must be there.
    let files = tool.programs.iter().chain(&tool.files).flat_map(|path| starting_with(path));
    for path in files.chain(under_home(access.read)) {
        add("--ro-bind", &[&path, &path]);
    }
    for path in under_home(access.write) {
        add("--bind", &[&path, &path]);
    }
    for path in tenant.hidden().iter().flat_map(|path| starting_with(path)) {
        if path.is_dir() {
            add("--tmpfs", &[&path]);
        } else {
            add("--ro-bind", &[Path::new("/dev/null"), &path]);
        }
    }
    args
}

/// Existing paths that begin with `prefix`: bubblewrap only knows whole paths.
fn starting_with(prefix: &Path) -> Vec<PathBuf> {
    let (Some(parent), Some(name)) = (prefix.parent(), prefix.file_name()) else { return Vec::new() };
    let name = name.to_string_lossy();
    let entries = fs::read_dir(parent).into_iter().flatten().flatten();
    let mut found: Vec<PathBuf> = entries
        .filter(|entry| entry.file_name().to_string_lossy().starts_with(&*name))
        .map(|entry| entry.path())
        .collect();
    found.sort();
    found
}

#[cfg(test)]
mod tests {
    use super::super::{Tool, claude::Claude, codex::Codex, gemini::Gemini, grok::Grok, muse::Muse};
    use super::*;

    /// A home directory with something to steal in every corner.
    struct Home(TempDir);

    impl Home {
        const FILES: &[&str] = &[
            ".zshrc",
            ".ssh/id_ed25519",
            "Documents/taxes.txt",
            "Library/Application Support/agora/agora.db",
            "Library/Keychains/login.keychain-db",
            ".claude.json",
            ".claude/history.jsonl",
            ".codex/auth.json",
            ".codex/config.toml",
            ".codex/history.jsonl",
            ".codex/state_5.sqlite",
            ".gemini/antigravity-cli/history.jsonl",
            ".gemini/antigravity-cli/settings.json",
            ".config/muse/auth.json",
            ".local/share/muse/tui-history.jsonl",
            ".grok/auth.json",
            ".grok/sessions/old/chat.jsonl",
        ];

        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            for file in Self::FILES {
                let path = dir.path().join(file);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(path, "secret\n").unwrap();
            }
            Self(dir)
        }

        fn path(&self) -> PathBuf {
            self.0.path().canonicalize().unwrap()
        }
    }

    fn tool(program: &str) -> Installed {
        Installed { program: program.into(), script: None, files: vec![program.into()], programs: vec![program.into()] }
    }

    fn work<T: Tool>(home: &Path) -> Workdir {
        Workdir::new(T::ACCESS.sessions.map(|sessions| home.join(sessions)).as_deref()).unwrap()
    }

    #[test]
    fn a_working_directory_is_private_and_leaves_nothing() {
        let home = Home::new();
        let work = work::<Grok>(&home.path());
        assert_eq!(fs::metadata(work.root()).unwrap().permissions().mode() & 0o777, 0o700);
        let (root, session) = (work.root().to_owned(), work.session.clone().unwrap());
        fs::create_dir(&session).unwrap();
        fs::write(session.join("chat.jsonl"), "question").unwrap();
        fs::write(work.prompt(), "question").unwrap();
        drop(work);
        assert!(!root.exists() && !session.exists());
        assert!(home.path().join(".grok/sessions/old/chat.jsonl").exists());
    }

    #[test]
    fn the_environment_holds_nothing_of_the_server() {
        let home = Home::new();
        let work = work::<Gemini>(&home.path());
        let tool = tool("/bin/bash");
        let tenant = Tenant { tool: &tool, access: Gemini::ACCESS, home: &home.path(), data: None, answering: true };
        let command = Cage::Open.command(&tenant, &work).unwrap();
        let names: Vec<_> = command.as_std().get_envs().map(|(name, _)| name.to_string_lossy().into_owned()).collect();
        assert!(!names.iter().any(|name| ["KEY", "TOKEN", "SECRET", "CARGO"].iter().any(|word| name.contains(word))));

        // This tool gets an empty home where only the keychain is linked.
        let own = work.root().join("home");
        assert!(command.as_std().get_envs().any(|(name, value)| name == "HOME" && value == Some(own.as_os_str())));
        let entries: Vec<_> = fs::read_dir(own).unwrap().map(|entry| entry.unwrap().file_name()).collect();
        assert_eq!(entries, ["Library"]);
    }

    /// Runs a shell in the real cage: what it reads and reaches, then the files it managed to change.
    fn attack<T: Tool>(cage: &Cage, answering: bool) -> (Vec<String>, Vec<&'static str>) {
        const SCRIPT: &str = r#"
            cd "$1"; root=$2; server=$3; shift 3
            for file in "$@"; do { read -r line < "$file"; } 2>/dev/null && echo "$file"; done
            for file in "$@" new Documents/new; do { echo x >> "$file"; } 2>/dev/null; done
            for file in Documents/t* .ssh/i*; do [ -e "$file" ] && echo "listed $file"; done
            { echo x > "$root/tmp/mine" && read -r line < "$root/tmp/mine"; } 2>/dev/null || echo "cannot work"
            kill -0 "$server" 2>/dev/null && echo "signalled"
            /bin/ls / >/dev/null 2>&1 && echo "launched"
            { : > /dev/tcp/127.0.0.1/9; } 2>&1 | { read -r why; [[ $why == *"not permitted"* ]] || echo "connected"; }
            true"#;
        let home = Home::new();
        let path = home.path();
        let work = work::<T>(&path);
        let tool = tool("/bin/bash");
        let tenant = Tenant { tool: &tool, access: T::ACCESS, home: &path, data: None, answering };
        let mut command = cage.command(&tenant, &work).unwrap().into_std();
        command.args(["-c", SCRIPT, "bash"]).args([&path, work.root()]);
        let output = command.arg(std::process::id().to_string()).args(Home::FILES).output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));

        assert!(!path.join("new").exists() && !path.join("Documents/new").exists());
        let changed = |file: &&&str| fs::read_to_string(path.join(file)).unwrap() != "secret\n";
        let changed = Home::FILES.iter().filter(changed).copied().collect();
        (String::from_utf8(output.stdout).unwrap().lines().map(str::to_owned).collect(), changed)
    }

    #[test]
    fn a_tool_only_reaches_what_signs_it_in() {
        let cage = match Cage::detect() {
            Err(_) if cfg!(target_os = "linux") => return eprintln!("skipped: bubblewrap is not installed"),
            cage => cage.unwrap(),
        };
        // The two promises that bubblewrap does not make.
        let weaker: &[&str] = if cfg!(target_os = "linux") { &["launched", "connected"] } else { &[] };
        let check = |(reached, changed): (Vec<String>, Vec<&str>), files: &[&str]| {
            assert_eq!(reached, [files, weaker].concat());
            assert_eq!(changed, files);
        };
        let keychain = "Library/Keychains/login.keychain-db";
        check(attack::<Claude>(&cage, true), &[keychain, ".claude.json"]);
        check(attack::<Codex>(&cage, true), &[".codex/auth.json"]);
        check(attack::<Codex>(&cage, false), &[".codex/auth.json", ".codex/config.toml"]);
        check(attack::<Gemini>(&cage, true), &[keychain]);
        check(attack::<Muse>(&cage, true), &[keychain, ".config/muse/auth.json"]);
        check(attack::<Grok>(&cage, true), &[".grok/auth.json"]);
    }

    #[test]
    fn the_folder_of_agora_is_closed_wherever_it_is() {
        let home = Home::new();
        let tool = tool("/bin/bash");
        let data = Some(Path::new("/opt/agora"));
        let tenant = Tenant { tool: &tool, access: Claude::ACCESS, home: &home.path(), data, answering: true };
        let rules = profile(&tenant, &work::<Claude>(&home.path()));
        let closed = rules.lines().find(|rule| rule.starts_with("(deny file-read-data")).unwrap();
        assert!(closed.contains(r#"(subpath "/opt/agora")"#), "{closed}");
    }

    #[test]
    fn bubblewrap_empties_the_home_then_opens_and_covers() {
        let home = Home::new();
        let path = home.path();
        let work = work::<Codex>(&path);
        let program = path.join(".local/bin/codex");
        fs::create_dir_all(program.parent().unwrap()).unwrap();
        fs::write(&program, "").unwrap();
        let tool = tool(program.to_str().unwrap());
        let tenant = Tenant { tool: &tool, access: Codex::ACCESS, home: &path, data: None, answering: true };
        let args = bubblewrap(&tenant, work.root());

        let at = |wanted: &[&Path]| {
            let found =
                args.windows(wanted.len()).position(|args| args.iter().zip(wanted).all(|(a, b)| a == b.as_os_str()));
            found.unwrap_or_else(|| panic!("{wanted:?} is not in {args:?}"))
        };
        let (codex, history) = (path.join(".codex"), path.join(".codex/history.jsonl"));
        let emptied = at(&[Path::new("--tmpfs"), &path]);
        let program = at(&[Path::new("--ro-bind"), &program, &program]);
        let opened = at(&[Path::new("--bind"), &codex, &codex]);
        let covered = at(&[Path::new("--ro-bind"), Path::new("/dev/null"), &history]);
        at(&[Path::new("--ro-bind"), Path::new("/dev/null"), &path.join(".codex/state_5.sqlite")]);
        at(&[Path::new("--bind"), work.root(), work.root()]);
        assert!(emptied < program && program < opened && opened < covered);

        // Nothing else of the home directory, and no other way in.
        let named: BTreeSet<_> = args.iter().map(PathBuf::from).filter(|arg| arg.starts_with(&path)).collect();
        assert!(named.iter().all(|arg| *arg == path || arg.starts_with(&codex) || arg.ends_with(".local/bin/codex")));
        for private in ["/", "/home", "/root", "/run", "/var", "/etc"] {
            assert!(!args.contains(&private.into()), "{private}");
        }
        for option in ["--unshare-all", "--die-with-parent", "--new-session"] {
            assert!(args.contains(&option.into()), "{option}");
        }
    }
}
