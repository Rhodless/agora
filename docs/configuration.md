# Configuration

What concerns the machine is set when Agora starts, on the command line or in the environment. The rest (models, language,
rounds, what the models should know about you) is in the settings of the app. There is no configuration file.

## Commands

| Command | What it does |
| --- | --- |
| `agora` | Starts Agora. `Ctrl+C` stops it |
| `agora doctor` | Says whether the data folder is writable and which models are ready and, without `--host-name`, how to connect Claude Code |
| `agora export 12` | Prints question 12 with its debates as one web page: `agora export 12 > question.html`. `--md` gives Markdown |

`doctor` and `export` work while Agora runs.

## Options

An option on the command line wins over the environment.

| Option | Variable | Default | |
| --- | --- | --- | --- |
| `--open` | none | off | Opens the app in the browser |
| `--port` | `AGORA_PORT` | `3400` | |
| `--data-dir` | `AGORA_DATA_DIR` | see [below](#the-data-folder) | Folder of your questions |
| `--no-web` | none | off | Keeps the models off the web: see [Models](models.md#web-search) |
| `--allow-open` | `AGORA_ALLOW_OPEN` | off | Answers other machines too: see [below](#from-another-machine) |
| `--host-name` | `AGORA_HOST_NAMES` | none | Answers at this name too, for a proxy in front of Agora: see [below](#behind-a-proxy) |

## Other variables

| Variable | |
| --- | --- |
| `AGORA_LOG` | What Agora writes on its error output: `warn` by default; `info`, `debug`, or a filter such as `agora_agents=debug`. Keys and prompts are not meant to appear there, but read it before you share it |
| `AGORA_CLAUDE_BIN`, `AGORA_CODEX_BIN`, `AGORA_GEMINI_BIN`, `AGORA_MUSE_BIN`, `AGORA_GROK_BIN` | Where a vendor's tool is, when Agora does not find it or finds the wrong one |
| `AGORA_UNSANDBOXED` | `1` runs these tools without a sandbox. Only for a machine that holds nothing else: see [Security](security.md#the-sandbox) |

## The data folder

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/agora` |
| Linux | `$XDG_DATA_HOME/agora`, or `~/.local/share/agora` |

It is open to your account alone, and holds:

- `questions.db`, everything you asked, with `-wal` and `-shm` files next to it while Agora runs;
- `secret.key`, which seals your API keys. Lose it and you type them again;
- `agora.lock`, which keeps two Agoras from using the same folder.

To back up, stop Agora and copy the folder. While it runs, `sqlite3 questions.db ".backup copy.db"` makes a sound copy.

A folder used by a version before this one also holds `agora.db`. Agora neither reads it nor changes it.

## From another machine

Agora has no password. It only answers the machine it runs on, and refuses what a proxy or a tunnel passes on.

`--allow-open` opens it to your network, by IP address only: `http://192.168.1.7:3400`. Whoever reaches it can then read
everything and use your plans, so keep it to a network where you trust everyone, and never to the internet.

## Behind a proxy

To reach Agora from anywhere, put something in front of it that checks who comes in: Cloudflare Access, a VPN, a proxy with a
sign-in. Then give Agora the name people type:

```sh
agora --host-name agora.example.com
```

Repeat the option for several names, or separate them with commas in `AGORA_HOST_NAMES`. The name goes alone, without `https://`
nor port. Agora then listens on the network, so **only the proxy may reach its port**: whoever gets there without going through
the proxy needs no password. A firewall does it, or a network policy in Kubernetes.

What the proxy has to do:

- keep the `Host` of the request: Agora then gives nothing under another name, `localhost` included;
- say `X-Forwarded-Proto: https` when it serves https, for the links that Agora gives to other tools;
- pass on `GET /api/stream` as it comes. It never ends, and Agora asks not to buffer or compress it. It says something every 15
  seconds, so any longer timeout will do;
- wait a minute for an answer: a tool that waits for a debate over MCP is answered after 50 seconds at most.

To check that Agora is up, ask for `/` with `localhost` as `Host`: the page holds nothing of yours. An IP address is refused
without `--allow-open`.
