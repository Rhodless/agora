//! The `agora` command.

use std::env;
use std::fs::{DirBuilder, File, OpenOptions, TryLockError};
use std::io::ErrorKind;
use std::net::{IpAddr, Ipv6Addr, SocketAddr, UdpSocket};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;

use agora_agents::{Engine, Secrets, sandbox_name};
use agora_server::{App, Options, create_key, create_link, english, secret, serve};
use agora_store::Store;
use agora_types::{Provider, ProviderState, SignInMode, User, UserStatus};
use anyhow::{Context, bail};
use axum::http::Uri;
use clap::builder::FalseyValueParser;
use clap::{Args, Parser, Subcommand};
use nix::sys::resource::{Resource, getrlimit, setrlimit};
use tokio::net::{TcpListener, TcpStream};
use tokio::signal::unix::{SignalKind, signal};
use tracing_subscriber::EnvFilter;

/// Plenty, and the most macOS gives to one process.
const OPEN_FILES: u64 = 10_240;

/// A place for your team's problems, and for the agents that debate them.
#[derive(Parser)]
#[command(name = "agora", version, args_conflicts_with_subcommands = true)]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,
    #[command(flatten)]
    serve: ServeArgs,
}

#[derive(Subcommand)]
enum Command {
    /// Start the server. This is what `agora` alone does.
    Serve(ServeArgs),
    /// Print a single-use link to choose a new password, when you are locked out.
    LoginLink {
        /// Whose account. The owner's by default.
        email: Option<String>,
        #[command(flatten)]
        place: Place,
    },
    /// Print a key that lets an outside tool use the MCP server.
    Token {
        /// What the key is for, as shown in the settings.
        name: String,
        /// Email of the person the tool acts for. The owner by default.
        #[arg(long)]
        user: Option<String>,
        #[command(flatten)]
        place: Place,
    },
    /// Check what Agora needs on this machine.
    Doctor {
        #[command(flatten)]
        place: Place,
    },
}

/// Which instance, and where people reach it.
#[derive(Args)]
struct Place {
    /// Folder of the database and of the encryption key.
    #[arg(long, env = "AGORA_DATA_DIR")]
    data_dir: Option<PathBuf>,
    /// Port of the server.
    #[arg(long, env = "AGORA_PORT", default_value_t = 3400)]
    port: u16,
    /// Address people type, such as https://agora.example.com. Used for links, and accepted as a host name.
    #[arg(long, env = "AGORA_PUBLIC_URL", value_parser = public_url)]
    public_url: Option<String>,
}

#[derive(Args)]
struct ServeArgs {
    #[command(flatten)]
    place: Place,
    /// Address to listen on. 0.0.0.0 opens the server to the network.
    #[arg(long, env = "AGORA_HOST", default_value = "127.0.0.1")]
    host: String,
    /// Another host name the server answers to. Can be repeated.
    #[arg(long = "allowed-host", env = "AGORA_ALLOWED_HOSTS", value_delimiter = ',')]
    allowed_hosts: Vec<String>,
    /// Let a workspace without sign-in answer to the network. Anyone who reaches it acts as its owner.
    #[arg(long, env = "AGORA_ALLOW_OPEN", value_parser = FalseyValueParser::new())]
    allow_open: bool,
    /// Open the app in the browser.
    #[arg(long)]
    open: bool,
}

impl Place {
    fn data_dir(&self) -> anyhow::Result<PathBuf> {
        match &self.data_dir {
            Some(dir) => Ok(std::path::absolute(dir)?),
            None => default_data_dir().context("no home folder: choose one with --data-dir"),
        }
    }

    /// Address to print for someone at this machine.
    fn url(&self) -> String {
        self.public_url.clone().unwrap_or_else(|| format!("http://localhost:{}", self.port))
    }

    /// The database of an instance that may be running.
    fn store(&self) -> anyhow::Result<Store> {
        let file = database(&self.data_dir()?);
        if !file.exists() {
            bail!("no workspace in {} yet: start one with `agora`", file.display());
        }
        Ok(Store::attach(&file)?)
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    let command = {
        let cli = Cli::parse();
        cli.command.unwrap_or(Command::Serve(cli.serve))
    };
    // The other commands answer in a few lines: their log only shows when asked for.
    let default = if matches!(command, Command::Serve(_)) { "warn" } else { "off" };
    let filter = EnvFilter::try_from_env("AGORA_LOG").unwrap_or_else(|_| EnvFilter::new(default));
    tracing_subscriber::fmt().with_env_filter(filter).with_writer(std::io::stderr).init();
    let done = match command {
        Command::Serve(args) => start(args).await,
        Command::LoginLink { email, place } => login_link(&place, email.as_deref()).await,
        Command::Token { name, user, place } => token(&place, &name, user.as_deref()).await,
        Command::Doctor { place } => doctor(&place).await,
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("agora: {}", explain(&e));
            ExitCode::FAILURE
        }
    }
}

/// Our own failures are codes: say their sentence.
fn explain(e: &anyhow::Error) -> String {
    e.downcast_ref::<agora_store::Error>().map_or_else(
        || format!("{e:#}"),
        |known| {
            let sentence = english(&known.note);
            match &known.cause {
                Some(cause) => format!("{sentence} ({cause})"),
                None => sentence,
            }
        },
    )
}

async fn start(args: ServeArgs) -> anyhow::Result<()> {
    let ServeArgs { mut place, host, mut allowed_hosts, allow_open, open } = args;
    let dir = place.data_dir()?;
    create_private_dir(&dir).with_context(|| format!("cannot create {}", dir.display()))?;
    let _lock = lock(&dir)?;
    let file = database(&dir);
    create_private_file(&file).with_context(|| format!("cannot write {}", file.display()))?;
    let store = Store::open(&file)?;
    let secrets = Secrets::load_or_create(&dir.join("secret.key")).context("cannot read the encryption key")?;

    let listener = TcpListener::bind((host.as_str(), place.port)).await.map_err(|e| match e.kind() {
        ErrorKind::AddrInUse => {
            anyhow::anyhow!("port {} is already in use: choose another one with --port", place.port)
        }
        _ => anyhow::Error::new(e).context(format!("cannot listen on {host}:{}", place.port)),
    })?;
    let address = listener.local_addr()?;
    place.port = address.port();
    if place.public_url.is_none() && hidden(address).await {
        bail!("another program already answers at {}: stop it, or choose another port with --port", place.url());
    }

    if let Err(e) = raise_open_files() {
        tracing::warn!("could not raise the limit of open files: {e}");
    }

    // A tunnel or a proxy in front of a local port exposes it just as well.
    let public = place.public_url.as_deref().is_some_and(|url| !is_local(url));
    let exposed = !address.ip().is_loopback() || public || !allowed_hosts.is_empty();
    let network = reachable_ip(address.ip()).map(|ip| if ip.is_ipv6() { format!("[{ip}]") } else { ip.to_string() });
    allowed_hosts.extend(network.clone());

    let unclaimed = store.owner().await?.is_none();
    if exposed && !allow_open && !unclaimed && store.config().await?.mode == SignInMode::None {
        bail!(
            "this workspace has no sign-in, so it only answers on this machine. Start `agora` without network options \
             and turn on sign-in in Settings, or pass --allow-open to let anyone who reaches it act as its owner"
        );
    }
    let setup_token = (unclaimed && exposed).then(secret);
    let path = setup_token.as_ref().map(|token| format!("/setup?token={token}")).unwrap_or_default();
    let elsewhere = network.filter(|_| place.public_url.is_none()).map(|ip| format!("http://{ip}:{}", place.port));
    welcome(&place.url(), elsewhere.as_deref(), &path, unclaimed, &dir);

    let engine = Engine::new(store.clone(), secrets.clone());
    let detecting = engine.clone();
    tokio::spawn(async move {
        if let Err(e) = detecting.detect().await {
            tracing::warn!(error = ?e, "could not look for command line tools");
        }
    });
    if open {
        open_browser(&format!("{}{path}", place.url()));
    }
    let options = Options { allowed_hosts, public_url: place.public_url, setup_token, allow_open, exposed };
    serve(App { store, engine, secrets, options: Arc::new(options) }, listener, stop_signal()?).await
}

fn welcome(url: &str, elsewhere: Option<&str>, path: &str, unclaimed: bool, dir: &Path) {
    println!("\n  Agora {}\n", env!("CARGO_PKG_VERSION"));
    if unclaimed {
        println!("  Welcome. Open this address to set up your workspace:\n");
    }
    println!("  {url}{path}");
    if let Some(elsewhere) = elsewhere {
        println!("  {elsewhere}{path}  from your network");
    }
    if unclaimed && !path.is_empty() {
        println!("\n  Whoever opens this link first owns the workspace: keep it to yourself.");
    }
    println!("\n  Your data stays in {}", dir.display());
    println!("  Press Ctrl+C to stop.\n");
}

async fn login_link(place: &Place, email: Option<&str>) -> anyhow::Result<()> {
    let store = place.store()?;
    if store.config().await?.mode == SignInMode::None {
        println!("This workspace has no sign-in. Open {}", place.url());
        return Ok(());
    }
    let user = person(&store, email).await?;
    let link = create_link(&store, &user.id).await?;
    eprintln!("Choose a new password for {}. The link works once, for 7 days.", user.name);
    println!("{}{link}", place.url());
    Ok(())
}

async fn token(place: &Place, name: &str, email: Option<&str>) -> anyhow::Result<()> {
    let store = place.store()?;
    let user = person(&store, email).await?;
    if user.status != UserStatus::Active {
        bail!("the account of {} is not active", user.name);
    }
    // Alone on the standard output, so that it can be used in another command.
    println!("{}", create_key(&store, &user.id, name).await?.1);
    Ok(())
}

async fn person(store: &Store, email: Option<&str>) -> anyhow::Result<User> {
    match email {
        Some(email) => {
            let account = store.credentials(email).await?.with_context(|| format!("nobody has the address {email}"))?;
            Ok(account.user)
        }
        None => store.owner().await?.context("this workspace has no owner yet: open it to set it up"),
    }
}

async fn doctor(place: &Place) -> anyhow::Result<()> {
    let dir = place.data_dir()?;
    match create_private_dir(&dir).and_then(|()| check_writable(&dir)) {
        Ok(()) => line("Data folder", &format!("{} is writable", dir.display())),
        Err(e) => line("Data folder", &format!("{} cannot be written: {e}", dir.display())),
    }
    line("Sandbox", &sandbox_name().map_or_else(|why| english(&why), str::to_owned));
    // Looks at the machine without touching the workspace.
    let engine = Engine::new(Store::memory()?, Secrets::ephemeral());
    engine.detect().await?;
    for provider in engine.providers().await? {
        line(&provider.label, &describe(&provider));
    }
    Ok(())
}

fn line(name: &str, text: &str) {
    println!("{name:<16}{text}");
}

fn describe(provider: &Provider) -> String {
    let hint = |command: &Option<String>| command.as_ref().map(|c| format!(": {c}")).unwrap_or_default();
    match provider.state {
        ProviderState::Ok => match &provider.plan {
            Some(plan) => format!("ready, {plan}"),
            None => "ready".to_owned(),
        },
        ProviderState::Missing => format!("not installed{}", hint(&provider.install_command)),
        ProviderState::SignedOut => format!("signed out{}", hint(&provider.login_command)),
        state => provider.detail.as_ref().map_or_else(|| state.to_string(), english),
    }
}

fn database(dir: &Path) -> PathBuf {
    dir.join("agora.db")
}

fn default_data_dir() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        return Some(env::home_dir()?.join("Library/Application Support/agora"));
    }
    let shared = env::var_os("XDG_DATA_HOME").map(PathBuf::from).filter(|dir| dir.is_absolute());
    Some(shared.or_else(|| Some(env::home_dir()?.join(".local/share")))?.join("agora"))
}

/// Conversations and sealed keys: other accounts of this machine have no business there.
fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    DirBuilder::new().recursive(true).mode(0o700).create(dir)
}

/// The folder may have been there before us, open to others. SQLite gives its side files the rights of this one.
fn create_private_file(file: &Path) -> std::io::Result<()> {
    OpenOptions::new().append(true).create(true).mode(0o600).open(file).map(drop)
}

fn check_writable(dir: &Path) -> std::io::Result<()> {
    let probe = dir.join(format!(".probe-{}", std::process::id()));
    File::create_new(&probe)?;
    std::fs::remove_file(probe)
}

/// Two servers on the same data would each believe that the other's answers were cut by a crash.
fn lock(dir: &Path) -> anyhow::Result<File> {
    let file = File::create(dir.join("agora.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => bail!("another Agora is already running on {}", dir.display()),
        Err(TryLockError::Error(e)) => Err(e).with_context(|| format!("cannot lock {}", dir.display())),
    }
}

/// Every open tab holds a file. Systems allow 256 or 1024 at first, and more to whoever asks.
fn raise_open_files() -> nix::Result<()> {
    let (now, most) = getrlimit(Resource::RLIMIT_NOFILE)?;
    setrlimit(Resource::RLIMIT_NOFILE, now.max(most.min(OPEN_FILES)), most)
}

/// Where the network reaches a server that listens on every address.
fn reachable_ip(listening: IpAddr) -> Option<IpAddr> {
    if listening.is_loopback() {
        return None;
    }
    if !listening.is_unspecified() {
        return Some(listening);
    }
    // Nothing is sent: connecting a UDP socket only asks the system which of our addresses it would use.
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    socket.local_addr().ok().map(|a| a.ip()).filter(|ip| !ip.is_unspecified())
}

/// Browsers try `[::1]` first for `localhost`: a program that listens there would show up in place of Agora.
async fn hidden(address: SocketAddr) -> bool {
    let local = address.is_ipv4() && (address.ip().is_loopback() || address.ip().is_unspecified());
    // Asked rather than bound: macOS lets a program bind an address that another one already covers with `[::]`.
    local && TcpStream::connect((Ipv6Addr::LOCALHOST, address.port())).await.is_ok()
}

fn is_local(url: &str) -> bool {
    let host = url.parse::<Uri>().ok().and_then(|url| url.host().map(str::to_owned)).unwrap_or_default();
    host == "localhost" || host.trim_matches(['[', ']']).parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

fn public_url(raw: &str) -> Result<String, String> {
    let url: Uri = raw.parse().map_err(|_| "not an address".to_owned())?;
    if !matches!(url.scheme_str(), Some("http" | "https")) || url.host().is_none() {
        return Err("write it in full, such as https://agora.example.com".to_owned());
    }
    if url.path() != "/" || url.query().is_some() {
        return Err("Agora needs a host name of its own: remove what follows it".to_owned());
    }
    Ok(raw.trim_end_matches('/').to_owned())
}

fn open_browser(url: &str) {
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    if let Err(e) = tokio::process::Command::new(opener).arg(url).spawn() {
        tracing::warn!("could not open the browser: {e}");
    }
}

fn stop_signal() -> std::io::Result<impl Future<Output = ()> + Send + 'static> {
    let mut terminate = signal(SignalKind::terminate())?;
    let mut interrupt = signal(SignalKind::interrupt())?;
    Ok(async move {
        tokio::select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
    })
}

#[cfg(test)]
mod tests {
    use clap::CommandFactory;

    use super::*;

    #[test]
    fn the_command_line_is_consistent() {
        Cli::command().debug_assert();
        let cli = Cli::parse_from(["agora", "--port", "4000", "--allowed-host", "a.lan", "--allowed-host", "b.lan"]);
        assert_eq!((cli.serve.place.port, cli.serve.allowed_hosts), (4000, vec!["a.lan".into(), "b.lan".into()]));
        assert!(matches!(Cli::parse_from(["agora", "token", "Claude Code"]).command, Some(Command::Token { .. })));
    }

    #[test]
    fn a_public_url_is_a_bare_address() {
        assert_eq!(public_url("https://agora.example.com/").unwrap(), "https://agora.example.com");
        for bad in
            ["agora.example.com", "ftp://agora.example.com", "https://example.com/agora", "https://a.com/?x=1", ""]
        {
            assert!(public_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_public_address_exposes_a_local_port() {
        assert!(is_local("http://localhost:3400") && is_local("http://127.0.0.1") && is_local("http://[::1]:3400"));
        assert!(!is_local("https://agora.example.com") && !is_local("http://192.168.1.7:3400"));
    }

    #[tokio::test]
    async fn the_database_is_private_even_in_a_folder_open_to_others() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
        let file = database(dir.path());
        create_private_file(&file).unwrap();
        let store = Store::open(&file).unwrap();
        store.config().await.unwrap();
        for entry in std::fs::read_dir(dir.path()).unwrap() {
            let entry = entry.unwrap();
            assert_eq!(entry.metadata().unwrap().permissions().mode() & 0o777, 0o600, "{:?}", entry.file_name());
        }
    }

    #[tokio::test]
    async fn does_not_start_behind_a_program_that_already_answers_on_localhost() {
        let other = TcpListener::bind((Ipv6Addr::LOCALHOST, 0)).await.unwrap();
        let port = other.local_addr().unwrap().port().to_string();
        let dir = tempfile::tempdir().unwrap();
        let cli = Cli::parse_from(["agora", "--port", &port, "--data-dir", dir.path().to_str().unwrap()]);
        let started = tokio::time::timeout(std::time::Duration::from_secs(5), start(cli.serve)).await;
        assert!(started.expect("it refuses at once").unwrap_err().to_string().contains("already answers"));
    }

    #[test]
    fn many_tabs_can_stay_open() {
        raise_open_files().unwrap();
        let (now, most) = getrlimit(Resource::RLIMIT_NOFILE).unwrap();
        assert!(now >= most.min(OPEN_FILES), "{now} of {most}");
    }

    #[test]
    fn one_server_per_data_folder() {
        let dir = tempfile::tempdir().unwrap();
        let first = lock(dir.path()).unwrap();
        assert!(lock(dir.path()).is_err());
        drop(first);
        assert!(lock(dir.path()).is_ok());
    }
}
