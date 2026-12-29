//! The `agora` command.

use std::env;
use std::fs::{DirBuilder, File, OpenOptions, TryLockError};
use std::io::{ErrorKind, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, UdpSocket};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use agora_agents::{Engine, Secrets, sandbox_name};
use agora_server::{App, create_link, english, export, is_here, serve};
use agora_store::{LinkTo, Store, text::printable};
use agora_types::{Provider, ProviderState};
use anyhow::{Context, bail};
use clap::builder::FalseyValueParser;
use clap::{Parser, Subcommand};
use tokio::net::{TcpListener, TcpStream};
use tokio::signal::unix::{SignalKind, signal};
use tracing_subscriber::EnvFilter;

/// Puts a hard question to rival AI models, has them object to each other's answers, and lets you decide.
#[derive(Parser)]
#[command(name = "agora", version)]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,
    /// Folder of your questions and of the key that seals your API keys.
    #[arg(long, env = "AGORA_DATA_DIR", global = true)]
    data_dir: Option<PathBuf>,
    /// Port of the app.
    #[arg(long, env = "AGORA_PORT", default_value_t = 3400, global = true)]
    port: u16,
    /// Open the app in the browser.
    #[arg(long)]
    open: bool,
    /// Answer other machines too, at the IP address of this one. People then sign in.
    #[arg(long, env = "AGORA_ALLOW_OPEN", value_parser = FalseyValueParser::new())]
    allow_open: bool,
    /// Answer at this name too, for a proxy or a tunnel in front of Agora: agora.example.com. People then sign in.
    #[arg(long, env = "AGORA_HOST_NAMES", value_name = "NAME", value_delimiter = ',', value_parser = host_name)]
    host_name: Vec<String>,
    /// Keep the models off the web, without any tool: they answer from what they know and what you tell them.
    #[arg(long)]
    no_web: bool,
}

/// A scheme or a port would never match what a browser says.
fn host_name(text: &str) -> Result<String, &'static str> {
    let known = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.');
    let name = text.trim();
    let is_name = !name.is_empty() && name.bytes().all(known);
    if is_name { Ok(name.to_owned()) } else { Err("give the name alone, such as agora.example.com") }
}

#[derive(Subcommand)]
enum Command {
    /// Check what Agora needs on this machine, and print how to connect Claude Code.
    Doctor,
    /// Print a question with its debates as one web page: agora export 12 > question.html
    Export {
        /// Number of the question, as in its address.
        number: String,
        /// Markdown instead of a web page.
        #[arg(long)]
        md: bool,
    },
    /// Print a link that creates the account of an admin or, with an email address, that gives this person a new password.
    Link {
        /// Address of someone who has an account.
        email: Option<String>,
    },
}

impl Cli {
    fn data_dir(&self) -> anyhow::Result<PathBuf> {
        match &self.data_dir {
            Some(dir) => Ok(std::path::absolute(dir)?),
            None => default_data_dir().context("no home folder: choose one with --data-dir"),
        }
    }

    /// The data of an Agora that was started at least once. It may be running.
    fn existing(&self) -> anyhow::Result<Store> {
        let file = database(&self.data_dir()?);
        if !file.exists() {
            bail!("nothing in {} yet: start Agora first", file.display());
        }
        Ok(Store::open(&file)?)
    }

    /// What other people type to reach Agora, as far as these options say. A proxy may speak http or https.
    fn address(&self, port: u16) -> Option<String> {
        let name = self.host_name.iter().find(|name| !is_here(name, false)).cloned();
        let ip = || network_ip().map_or("localhost".to_owned(), |ip| ip.to_string());
        name.or_else(|| self.allow_open.then(|| format!("http://{}:{port}", ip())))
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    let cli = Cli::parse();
    // The other commands answer in a few lines: their log only shows when asked for.
    let default = if cli.command.is_none() { "warn" } else { "off" };
    let filter = EnvFilter::try_from_env("AGORA_LOG").unwrap_or_else(|_| EnvFilter::new(default));
    tracing_subscriber::fmt().with_env_filter(filter).with_writer(std::io::stderr).init();
    let done = match &cli.command {
        None => start(&cli).await,
        Some(Command::Doctor) => doctor(&cli).await,
        Some(Command::Export { number, md }) => print_question(&cli, number, *md).await,
        Some(Command::Link { email }) => print_link(&cli, email.as_deref()).await,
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

async fn start(cli: &Cli) -> anyhow::Result<()> {
    let dir = cli.data_dir()?;
    create_private_dir(&dir).with_context(|| format!("cannot create {}", dir.display()))?;
    let _lock = lock(&dir)?;
    let file = database(&dir);
    create_private_file(&file).with_context(|| format!("cannot write {}", file.display()))?;
    let store = Store::open(&file)?;
    let secrets = Secrets::load_or_create(&dir.join("secret.key")).context("cannot read the encryption key")?;

    let open = cli.allow_open || !cli.host_name.is_empty();
    let host = if open { Ipv4Addr::UNSPECIFIED } else { Ipv4Addr::LOCALHOST };
    let listener = TcpListener::bind((host, cli.port)).await.map_err(|e| match e.kind() {
        ErrorKind::AddrInUse => anyhow::anyhow!("port {} is already in use: choose another one with --port", cli.port),
        _ => anyhow::Error::new(e).context(format!("cannot listen on port {}", cli.port)),
    })?;
    let port = listener.local_addr()?.port();
    let url = format!("http://localhost:{port}");
    if hidden(port).await {
        bail!("another program already answers at {url}: stop it, or choose another port with --port");
    }

    println!("\n  Agora {}\n", env!("CARGO_PKG_VERSION"));
    if cli.host_name.is_empty() {
        println!("  {url}");
    }
    if let Some(ip) = network_ip().filter(|_| cli.allow_open) {
        println!("  http://{ip}:{port}  from your network");
    }
    for name in &cli.host_name {
        println!("  {name}  through your proxy");
    }
    let engine = Engine::new(store.clone(), secrets, cli.no_web);
    let app = App { store, engine, allow_open: cli.allow_open, host_names: cli.host_name.clone().into() };
    if !app.has_accounts() {
        if open {
            println!("\n  There is no password: whoever reaches it can read everything and use your plans.");
        }
    } else if app.store.is_empty().await? {
        let link = create_link(&app.store, LinkTo::Admin).await?.path;
        println!("\n  Nobody has an account yet. This link creates the first one, once:");
        println!("  {}{link}", cli.address(port).unwrap_or_default());
    } else {
        println!("\n  People sign in. For someone who no longer can: agora link their@address");
    }
    println!("\n  Your data stays in {}\n  Press Ctrl+C to stop.\n", dir.display());

    let preparing = app.clone();
    tokio::spawn(async move {
        if let Err(e) = preparing.prepare().await {
            tracing::warn!(error = ?e, "could not look for command line tools");
        }
    });
    if cli.open {
        open_browser(&url);
    }
    serve(app, listener, stop_signal()?).await
}

/// On the standard output, so that it goes to a file or to another command.
async fn print_question(cli: &Cli, number: &str, md: bool) -> anyhow::Result<()> {
    let store = cli.existing()?;
    let question = store.question(number.trim_start_matches('#')).await?;
    let (agents, people) = (store.agents().await?, store.people().await?);
    // Nobody signs in here: whoever asked chose a language.
    let locale = store.settings(question.summary.asked_by.as_deref()).await?.language();
    let page = if md { export::markdown } else { export::html };
    // Not `print!`, which panics when the other command stops reading.
    Ok(std::io::stdout().write_all(page(&question, &agents, &people, locale).as_bytes())?)
}

/// The link alone on the standard output, for another command to take. The rest is for whoever reads.
async fn print_link(cli: &Cli, email: Option<&str>) -> anyhow::Result<()> {
    let store = cli.existing()?;
    let (to, what) = match email {
        Some(email) => {
            let Some((person, _)) = store.credentials(email).await? else {
                bail!(
                    "nobody with the address {email} can come in: check it, or let them in with the link of the team"
                );
            };
            let what = format!("It gives {} a new password. It works once, for 24 hours.", printable(&person.name));
            (LinkTo::PasswordFromTerminal(person.id), what)
        }
        None => (LinkTo::Admin, "It creates the account of an admin. It works once, for 7 days.".to_owned()),
    };
    let link = create_link(&store, to).await?.path;
    let address = cli.address(cli.port);
    println!("{}{link}", address.as_deref().unwrap_or_default());
    if address.is_none() {
        eprintln!(
            "\nPut it after the address of Agora, which has to run with --host-name or --allow-open: nobody signs in otherwise."
        );
    }
    eprintln!("\n{what}");
    Ok(())
}

async fn doctor(cli: &Cli) -> anyhow::Result<()> {
    let dir = cli.data_dir()?;
    match create_private_dir(&dir).and_then(|()| check_writable(&dir)) {
        Ok(()) => line("Data folder", &format!("{} is writable", dir.display())),
        Err(e) => line("Data folder", &format!("{} cannot be written: {e}", dir.display())),
    }
    line("Sandbox", &sandbox_name().map_or_else(|why| english(&why), str::to_owned));
    // Looks at the machine without touching the data.
    let engine = Engine::new(Store::memory()?, Secrets::ephemeral(), cli.no_web);
    engine.detect().await?;
    for provider in engine.providers().await? {
        line(&provider.label, &describe(&provider));
    }
    // Behind a proxy, it depends on what the proxy asks for: docs/mcp.md.
    if cli.host_name.is_empty() {
        println!("\nTo ask from Claude Code, while Agora runs:");
        let key = if cli.allow_open { " --header \"X-Agora-Key: your key\"" } else { "" };
        println!("claude mcp add --scope user --transport http agora http://localhost:{}/api/mcp{key}", cli.port);
        if cli.allow_open {
            println!("Your key is in the settings of Agora.");
        }
    }
    Ok(())
}

fn line(name: &str, text: &str) {
    println!("{name:<16}{text}");
}

fn describe(provider: &Provider) -> String {
    match provider.state {
        ProviderState::Ok => match &provider.plan {
            Some(plan) => format!("ready, {plan}"),
            None => "ready".to_owned(),
        },
        ProviderState::Missing => format!("not installed: {}", provider.install_command.as_deref().unwrap_or_default()),
        ProviderState::SignedOut => "signed out: sign in from the settings of Agora".to_owned(),
        state => provider.detail.as_ref().map_or_else(|| state.to_string(), english),
    }
}

/// An older version kept its own in `agora.db`, which is left alone.
fn database(dir: &Path) -> PathBuf {
    dir.join("questions.db")
}

fn default_data_dir() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        return Some(env::home_dir()?.join("Library/Application Support/agora"));
    }
    let shared = env::var_os("XDG_DATA_HOME").map(PathBuf::from).filter(|dir| dir.is_absolute());
    Some(shared.or_else(|| Some(env::home_dir()?.join(".local/share")))?.join("agora"))
}

/// Questions and sealed keys: other accounts of this machine have no business there.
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

/// Two servers on the same data would each believe that the other's debates were cut by a crash.
fn lock(dir: &Path) -> anyhow::Result<File> {
    let file = File::create(dir.join("agora.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => bail!("another Agora is already running on {}", dir.display()),
        Err(TryLockError::Error(e)) => Err(e).with_context(|| format!("cannot lock {}", dir.display())),
    }
}

/// Where other machines reach this one. Nothing is sent: connecting a UDP socket only asks the system which of its
/// addresses it would use.
fn network_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    socket.local_addr().ok().map(|address| address.ip()).filter(|ip| !ip.is_unspecified())
}

/// Browsers try `[::1]` first for `localhost`: a program that listens there would show up in place of Agora. Asked rather
/// than bound: macOS lets a program bind an address that another one already covers with `[::]`.
async fn hidden(port: u16) -> bool {
    TcpStream::connect((Ipv6Addr::LOCALHOST, port)).await.is_ok()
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
        let cli = Cli::parse_from(["agora", "export", "12", "--md", "--data-dir", "/tmp/a"]);
        assert_eq!(cli.data_dir, Some("/tmp/a".into()));
        assert!(matches!(cli.command, Some(Command::Export { number, md: true }) if number == "12"));
        let cli = Cli::parse_from(["agora", "--port", "4000"]);
        assert!(!cli.allow_open && cli.host_name.is_empty() && cli.address(4000).is_none());
        let cli = Cli::parse_from(["agora", "--host-name", "a.example.com, b.example.com", "--host-name", "c"]);
        assert_eq!(cli.host_name, ["a.example.com", "b.example.com", "c"]);
        let cli = Cli::parse_from(["agora", "--host-name", "localhost,a.example.com", "link", "ada@example.com"]);
        assert_eq!(cli.address(3400).as_deref(), Some("a.example.com"));
        assert!(matches!(cli.command, Some(Command::Link { email: Some(email) }) if email == "ada@example.com"));
        for wrong in ["", "a,", "https://a.example.com", "a.example.com:443", "*.example.com", "a.example.com/x"] {
            assert!(Cli::try_parse_from(["agora", "--host-name", wrong]).is_err(), "{wrong}");
        }
    }

    #[tokio::test]
    async fn the_database_is_private_even_in_a_folder_open_to_others() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
        let file = database(dir.path());
        create_private_file(&file).unwrap();
        let store = Store::open(&file).unwrap();
        store.settings(None).await.unwrap();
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
        let started = tokio::time::timeout(std::time::Duration::from_secs(5), start(&cli)).await;
        assert!(started.expect("it refuses at once").unwrap_err().to_string().contains("already answers"));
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
