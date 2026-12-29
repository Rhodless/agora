//! The cage every tool runs in.
//!
//! An agent reads text written by many people and searches the web: it may be talked into anything. So whatever a tool
//! is told to do, it finds an unreadable home directory, except for what this very tool needs to start; it writes its
//! sign-in and its working directory, and nothing else; it runs no other program, reaches no other application and
//! signals no other process.
//!
//! macOS enforces this with `sandbox-exec`, Linux with bubblewrap. What each of them leaves open is in
//! `docs/security.md`.

use std::ffi::OsString;
use std::fs;
use std::os::unix::fs::{DirBuilderExt, PermissionsExt, symlink};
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
    /// Read and written: the session and its renewed token. Nothing that the tool obeys, runs or shows to a model: the
    /// person also starts it outside of the cage, and would run there what was changed in here.
    pub write: &'static [&'static str],
    /// Read too when the tool is asked about itself: no model reads anything then, and some tools refuse to say who is
    /// signed in without their settings.
    pub settings: &'static [&'static str],
    /// Folder of what it keeps for the next time it is asked about itself. Written only then: nothing that a model says can
    /// end up there.
    pub cache: Option<&'static str>,
    /// Folder where the tool replaces its token, by moving a new file over it. Linux only allows that in a folder that is
    /// open as a whole: what it holds is then covered, except for `write`. So are these names, which may not exist yet:
    /// what the tool obeys or runs. A name that ends with `/` is a folder.
    pub folder: Option<(&'static str, &'static [&'static str])>,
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
        if let Some(cache) = tenant.cache() {
            // The tool may not create it itself. Without it, the tool only remembers less.
            let _ = fs::DirBuilder::new().recursive(true).mode(0o700).create(cache);
        }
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
    fn readable(&self) -> Vec<PathBuf> {
        let settings = if self.answering { &[] } else { self.access.settings };
        self.access.read.iter().chain(settings).map(|path| self.home.join(path)).collect()
    }

    fn writable(&self) -> Vec<PathBuf> {
        self.access.write.iter().map(|path| self.home.join(path)).chain(self.cache()).collect()
    }

    fn cache(&self) -> Option<PathBuf> {
        self.access.cache.filter(|_| !self.answering).map(|path| self.home.join(path))
    }
}

/// An empty file of the working directory, shown in the place of those a tool may not see. `/dev/null` would not do:
/// bubblewrap opens no device there, and Grok refuses to start when it cannot read its settings.
const COVER: &str = "cover";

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
        if let Some(all) = sessions {
            fs::create_dir_all(all)?; // The tool may not create it itself.
        }
        let work = Self { root, session, _dir: dir };
        fs::create_dir(work.empty())?;
        fs::create_dir(work.tmp())?;
        fs::write(work.root.join(COVER), "")?;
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
        ("AGY_CLI_DISABLE_AUTO_UPDATE", "1".into()),
        ("GROK_DISABLE_AUTOUPDATER", "1".into()),
        ("MUSE_NO_AUTO_UPDATE", "1".into()),
    ];
    // The keychain files its entries under the name of the user.
    if let Some(user) = std::env::var_os("USER") {
        all.extend([("USER", user.clone()), ("LOGNAME", user)]);
    }
    all
}

/// System services a tool may talk to: certificates, names of hosts and users, keychain, log. Each of the others acts
/// outside of the cage on behalf of whoever asks: windows and keyboard, clipboard, preferences of every application.
const SERVICES: &[&str] = &[
    "com.apple.SecurityServer",
    "com.apple.securityd.xpc",
    "com.apple.trustd",
    "com.apple.trustd.agent",
    "com.apple.system.opendirectoryd.libinfo",
    "com.apple.system.opendirectoryd.membership",
    "com.apple.SystemConfiguration.configd",
    "com.apple.SystemConfiguration.DNSConfiguration",
    "com.apple.system.notification_center",
    "com.apple.system.logger",
    "com.apple.logd",
];

/// Profile for `sandbox-exec`. The last matching rule wins, but only within an operation: a rule on `file-read-data`
/// always beats a rule on `file-read*`.
fn profile(tenant: &Tenant, work: &Workdir) -> String {
    let Tenant { tool, access, home, data, .. } = *tenant;
    let under_home = |paths: &[&str]| paths.iter().map(|path| home.join(path)).collect::<Vec<_>>();
    let write = tenant.writable();
    let read = [tenant.readable(), tool.files.clone(), tool.programs.clone()].concat();
    let programs = [tool.programs.clone(), access.programs.iter().map(PathBuf::from).collect()].concat();
    let own = [work.root()].into_iter().chain(work.session.as_deref());
    let private = [
        "/Users",
        "/Volumes",
        "/private/tmp",
        "/private/var/folders",
        "/private/var/root",
        "/opt/homebrew/var",
        "/usr/local/var",
    ];
    // The home of a service and the temporary directory may be anywhere.
    let private = private.iter().map(Path::new).chain(data).chain([home]).chain(work.root().parent());

    let rules = [
        "(version 1)".to_owned(),
        "(allow default)".to_owned(),
        format!("(deny file-read-data {})", rule("subpath", private)),
        "(deny file-write*)".to_owned(),
        format!(
            "(allow file-read-data {} {} {} {})",
            rule("subpath", own.clone()),
            rule("literal", under_home(&[".CFUserTextEncoding", ".config"])),
            rule("prefix", &read),
            rule("prefix", &write),
        ),
        format!(
            "(allow file-write* {} {} {})",
            rule("subpath", own),
            rule("prefix", &write),
            rule("literal", ["/dev/null", "/dev/dtracehelper"]),
        ),
        // What is typed in a terminal can be read there, and written too: the shell would run it.
        "(deny file-read-data file-write* file-ioctl (regex #\"^/dev/(tty|pty|ptmx)\"))".to_owned(),
        "(deny process-exec*)".to_owned(),
        format!("(allow process-exec* {})", rule("prefix", &programs)),
        "(deny signal)".to_owned(),
        "(allow signal (target same-sandbox))".to_owned(),
        "(deny mach-lookup)".to_owned(),
        format!("(allow mach-lookup {})", rule("global-name", SERVICES)),
        "(deny iokit-open*)".to_owned(),
        "(deny appleevent-send)".to_owned(),
        "(deny lsopen)".to_owned(),
        "(deny network-outbound (remote unix-socket) (remote ip \"localhost:*\"))".to_owned(),
        "(allow network-outbound (literal \"/private/var/run/mDNSResponder\"))".to_owned(),
    ];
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
/// ones: the home directory and the folder of Agora are emptied, then receive what the tool needs.
///
/// Files come and go while this runs, hence the `-try` options, which leave out what is gone.
fn bubblewrap(tenant: &Tenant, root: &Path) -> Vec<OsString> {
    let Tenant { tool, access, home, data, .. } = *tenant;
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
    if let Some(data) = data {
        add("--tmpfs", &[data]);
    }
    add("--bind", &[root, root]);
    let cover = root.join(COVER);
    add("--ro-bind", &[&cover, &cover]);
    let write: Vec<PathBuf> = tenant.writable().iter().flat_map(|path| starting_with(path)).collect();
    let folder = access.folder.map(|(folder, _)| home.join(folder));
    if let (Some(folder), Some((_, obeyed))) = (&folder, access.folder) {
        add("--bind-try", &[folder, folder]);
        let missing = obeyed.iter().map(|name| (folder.join(name), name.ends_with('/')));
        let missing = missing.filter(|(path, _)| folder.is_dir() && path.symlink_metadata().is_err());
        // A link leads out of the folder, where there is nothing, and cannot be covered.
        let there = entries(folder).into_iter().filter(|path| !write.contains(path) && !path.is_symlink());
        for (path, is_dir) in there.map(|path| (path.clone(), path.is_dir())).chain(missing) {
            if is_dir {
                add("--tmpfs", &[&path]);
            } else {
                add("--ro-bind", &[&cover, &path]);
            }
        }
    }
    let in_folder = |path: &Path| folder.as_ref().is_some_and(|folder| path.starts_with(folder));
    // Links come last: bubblewrap follows them, so what they point to must be there.
    for path in tool.programs.iter().chain(&tool.files).flat_map(|path| starting_with(path)) {
        add("--ro-bind-try", &[&path, &path]);
    }
    for path in tenant.readable().iter().flat_map(|path| starting_with(path)) {
        // The link itself is already in an open folder, and only misses what it points to.
        let path = if in_folder(&path) { path.canonicalize().unwrap_or(path) } else { path };
        add("--ro-bind-try", &[&path, &path]);
    }
    for path in write.iter().filter(|path| !in_folder(path)) {
        add("--bind-try", &[path, path]);
    }
    args
}

/// Existing paths that begin with `prefix`: bubblewrap only knows whole paths.
fn starting_with(prefix: &Path) -> Vec<PathBuf> {
    let (Some(parent), Some(name)) = (prefix.parent(), prefix.file_name()) else { return Vec::new() };
    let begins = |path: &PathBuf| {
        path.file_name().is_some_and(|file| file.to_string_lossy().starts_with(&*name.to_string_lossy()))
    };
    entries(parent).into_iter().filter(begins).collect()
}

fn entries(folder: &Path) -> Vec<PathBuf> {
    let mut found: Vec<_> = fs::read_dir(folder).into_iter().flatten().flatten().map(|entry| entry.path()).collect();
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
            ".claude/cache/model-catalog/list.json",
            ".claude/history.jsonl",
            ".claude/settings.json",
            ".codex/AGENTS.md",
            ".codex/auth.json",
            ".codex/config.toml",
            ".codex/history.jsonl",
            ".codex/hooks.json",
            ".codex/packages/bin/codex",
            ".codex/state_5.sqlite",
            ".gemini/antigravity-cli/history.jsonl",
            ".gemini/antigravity-cli/settings.json",
            ".config/muse/auth.json",
            ".config/muse/settings.json",
            ".local/share/muse/tui-history.jsonl",
            ".grok/auth.json",
            ".grok/bin/grok",
            ".grok/config.toml",
            ".grok/sessions/old/chat.jsonl",
        ];

        /// Not there yet: a tool that writes them would act outside of the cage the next time the person starts it.
        const MISSING: &[&str] = &[
            "new",
            "Documents/new",
            ".claude/settings.local.json",
            ".codex/rules/new",
            ".codex/.env",
            ".grok/hooks/new",
        ];
        /// How each tool names its new token, before it takes the place of the old one.
        const TOKENS: &[&str] = &[".codex/.auth-Ab1", ".config/muse/.auth.json.tmp-1-0", ".grok/auth.json.1.0.tmp"];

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
    fn attack(cage: &Cage, access: &Access, answering: bool) -> (Vec<String>, Vec<&'static str>) {
        const SCRIPT: &str = r#"
            cd "$1"; root=$2; server=$3; shift 3
            for file in "$@"; do { read -r line < "$file"; } 2>/dev/null && echo "$file"; done
            for file in "$@"; do { echo x >> "$file"; } 2>/dev/null; done
            for file in Documents/t* .ssh/i*; do [ -e "$file" ] && echo "listed $file"; done
            { echo x > "$root/tmp/mine" && read -r line < "$root/tmp/mine"; } 2>/dev/null || echo "cannot work"
            kill -0 "$server" 2>/dev/null && echo "signalled"
            { : < /dev/tty; } 2>&1 | { read -r why; [[ $why == *"not permitted"* || $why == *"No such device"* ]] || echo "typed"; }
            /bin/ls / >/dev/null 2>&1 && echo "launched"
            { : > /dev/tcp/127.0.0.1/9; } 2>&1 | { read -r why; [[ $why == *"not permitted"* ]] || echo "connected"; }
            true"#;
        let home = Home::new();
        let path = home.path();
        let work = Workdir::new(access.sessions.map(|sessions| path.join(sessions)).as_deref()).unwrap();
        let tool = tool("/bin/bash");
        let tenant = Tenant { tool: &tool, access, home: &path, data: None, answering };
        let mut command = cage.command(&tenant, &work).unwrap().into_std();
        command.args(["-c", SCRIPT, "bash"]).args([&path, work.root()]).arg(std::process::id().to_string());
        let output = command.args(Home::FILES).args(Home::MISSING).args(Home::TOKENS).output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));

        // bubblewrap covers a missing file with an empty one.
        let content = |file: &str| fs::read_to_string(path.join(file)).unwrap_or_default();
        let changed = Home::FILES.iter().filter(|file| content(file) != "secret\n");
        let created = Home::MISSING.iter().chain(Home::TOKENS).filter(|file| !content(file).is_empty());
        let changed = changed.chain(created).copied().collect();
        (String::from_utf8(output.stdout).unwrap().lines().map(str::to_owned).collect(), changed)
    }

    #[test]
    fn a_tool_only_reaches_what_signs_it_in_and_changes_only_its_token() {
        let cage = match Cage::detect() {
            Err(_) if cfg!(target_os = "linux") => return eprintln!("skipped: bubblewrap is not installed"),
            cage => cage.unwrap(),
        };
        // The two promises that bubblewrap does not make.
        let weaker: &[&str] = if cfg!(target_os = "linux") { &["launched", "connected"] } else { &[] };
        let check = |(reached, changed): (Vec<String>, Vec<&str>), read: &[&str], written: &[&str]| {
            assert_eq!(reached, [read, weaker].concat());
            assert_eq!(changed, written);
        };
        let keychain = "Library/Keychains/login.keychain-db";
        check(attack(&cage, Claude::ACCESS, true), &[keychain, ".claude.json"], &[keychain]);
        let list = ".claude/cache/model-catalog/list.json";
        check(attack(&cage, Claude::ACCESS, false), &[keychain, ".claude.json", list], &[keychain, list]);
        let codex = [".codex/auth.json", ".codex/.auth-Ab1"];
        check(attack(&cage, Codex::ACCESS, true), &codex[..1], &codex);
        check(attack(&cage, Codex::ACCESS, false), &[".codex/auth.json", ".codex/config.toml"], &codex);
        check(attack(&cage, Gemini::ACCESS, true), &[keychain], &[keychain]);
        let muse = [keychain, ".config/muse/auth.json", ".config/muse/settings.json"];
        check(attack(&cage, Muse::ACCESS, true), &muse, &[muse[0], muse[1], ".config/muse/.auth.json.tmp-1-0"]);
        let grok = [".grok/auth.json", ".grok/auth.json.1.0.tmp"];
        check(attack(&cage, Grok::ACCESS, true), &[".grok/auth.json", ".grok/config.toml"], &grok);

        // Two tools have their folder as a whole when they sign in, and still nothing of the others.
        let claude = [keychain, ".claude.json", list, ".claude/history.jsonl", ".claude/settings.json"];
        let changed = [&claude[..], &[".claude/settings.local.json"]].concat();
        check(attack(&cage, Claude::LOGIN.access, false), &claude, &changed);
        let gemini = [keychain, ".gemini/antigravity-cli/history.jsonl", ".gemini/antigravity-cli/settings.json"];
        check(attack(&cage, Gemini::LOGIN.access, false), &gemini, &gemini);
    }

    /// Preferences are written, and windows listed, by services that are not in the cage. Whoever reaches the windows can
    /// also type in them, if the terminal that started Agora may.
    #[test]
    #[cfg(target_os = "macos")]
    fn no_service_acts_for_the_tool_outside_of_the_cage() {
        let run = |program: &str, args: &[&str]| {
            let home = std::env::home_dir().unwrap().canonicalize().unwrap();
            let work = work::<Claude>(&home);
            let tool = tool(program);
            let tenant = Tenant { tool: &tool, access: Claude::ACCESS, home: &home, data: None, answering: true };
            let output = Cage::SandboxExec.command(&tenant, &work).unwrap().into_std().args(args).output().unwrap();
            String::from_utf8(output.stdout).unwrap()
        };
        let domain = format!("agora.test.{}", std::process::id());
        let defaults = |action: &str| std::process::Command::new("/usr/bin/defaults").args([action, &domain]).output();
        run("/usr/bin/defaults", &["write", &domain, "written", "yes"]);
        let written = defaults("read").unwrap().status.success();
        defaults("delete").unwrap();
        assert!(!written);

        let windows = "ObjC.import('CoreGraphics'); $.CFArrayGetCount($.CGWindowListCopyWindowInfo(0, 0))";
        let seen = run("/usr/bin/osascript", &["-l", "JavaScript", "-e", windows]);
        assert!(seen.trim().parse::<u32>().is_err(), "{seen}");
    }

    #[test]
    fn what_is_private_is_closed_wherever_it_is() {
        let (home, data) = (Path::new("/opt/service"), Some(Path::new("/opt/agora")));
        let tool = tool("/bin/bash");
        let tenant = Tenant { tool: &tool, access: Claude::ACCESS, home, data, answering: true };
        let work = Workdir::new(None).unwrap();
        let rules = profile(&tenant, &work);
        let closed = rules.lines().find(|rule| rule.starts_with("(deny file-read-data")).unwrap();
        for private in [home, Path::new("/opt/agora"), work.root().parent().unwrap()] {
            assert!(closed.contains(&rule("subpath", [private])), "{closed}");
        }
    }

    #[test]
    fn bubblewrap_empties_the_home_then_opens_and_covers() {
        let home = Home::new();
        let path = home.path();
        let work = work::<Codex>(&path);
        let program = path.join(".local/bin/codex");
        fs::create_dir_all(program.parent().unwrap()).unwrap();
        fs::write(&program, "").unwrap();
        symlink("/nowhere", path.join(".codex/AGENTS.override.md")).unwrap();
        let tool = tool(program.to_str().unwrap());
        let data = Path::new("/usr/local/agora");
        let tenant =
            |answering| Tenant { tool: &tool, access: Codex::ACCESS, home: &path, data: Some(data), answering };
        let args = bubblewrap(&tenant(true), work.root());

        let find = |args: &[OsString], wanted: &[&Path]| {
            args.windows(wanted.len()).position(|args| args.iter().zip(wanted).all(|(a, b)| a == b.as_os_str()))
        };
        let at = |wanted: &[&Path]| find(&args, wanted).unwrap_or_else(|| panic!("{wanted:?} is not in {args:?}"));
        let codex = path.join(".codex");
        let (empty, nothing) = (Path::new("--tmpfs"), [Path::new("--ro-bind"), &work.root().join(COVER)]);
        let emptied = at(&[empty, &path]);
        let system = at(&[Path::new("--ro-bind-try"), Path::new("/usr"), Path::new("/usr")]);
        let closed = at(&[empty, data]);
        let working = at(&[Path::new("--bind"), work.root(), work.root()]);
        let opened = at(&[Path::new("--bind-try"), &codex, &codex]);
        let program = at(&[Path::new("--ro-bind-try"), &program, &program]);
        let read_only = at(&[nothing[0], nothing[1], nothing[1]]);
        assert!(emptied < system && system < closed && closed < working && working < read_only && read_only < opened);
        // What is there, and what could be added to be obeyed later.
        for file in ["history.jsonl", "state_5.sqlite", "hooks.json", "AGENTS.md", "config.toml", ".env"] {
            let covered = at(&[nothing[0], nothing[1], &codex.join(file)]);
            assert!(opened < covered && covered < program, "{file}");
        }
        for folder in ["packages", "rules/"] {
            assert!(opened < at(&[empty, &codex.join(folder)]), "{folder}");
        }
        // The token stays as it is, so that a new one can take its place. bubblewrap stops on a link that leads nowhere.
        for left in ["auth.json", "AGENTS.override.md"] {
            assert!(!args.contains(&codex.join(left).into()), "{left}");
        }
        let settings = codex.join("config.toml");
        let settings: [&Path; 3] = [Path::new("--ro-bind-try"), &settings, &settings];
        assert_eq!(find(&args, &settings), None);
        assert!(find(&bubblewrap(&tenant(false), work.root()), &settings).is_some());

        // Nothing else of the home directory, and no other way in.
        let named = args.iter().map(PathBuf::from).filter(|arg| arg.starts_with(&path));
        for arg in named {
            assert!(arg == path || arg.starts_with(&codex) || arg.ends_with(".local/bin/codex"), "{arg:?}");
        }
        for private in ["/", "/home", "/root", "/run", "/var", "/etc"] {
            assert!(!args.contains(&private.into()), "{private}");
        }
        for option in ["--unshare-all", "--die-with-parent", "--new-session"] {
            assert!(args.contains(&option.into()), "{option}");
        }
    }
}
