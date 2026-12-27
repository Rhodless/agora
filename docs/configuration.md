# Configuration

What concerns the machine is set when Agora starts, on the command line or in the environment. What concerns the team
(name, language, sign-in, mail, models, agents, debates) is set in the app and kept in the database.

There is no configuration file.

## Commands

| Command | What it does |
| --- | --- |
| `agora` | Starts the server. `agora serve` is the same |
| `agora login-link [email]` | Prints a link to choose a new password, for the owner by default. Works once, for 7 days |
| `agora token <name>` | Prints a key for the [MCP server](mcp.md). `--user <email>` makes it for someone else than the owner |
| `agora doctor` | Says whether the data folder is writable and which command line tools are ready |

`agora --help` and `agora <command> --help` list the options.

`login-link` and `token` work while the server runs.

## Options of the server

An option on the command line wins over the environment.

| Option | Variable | Default | |
| --- | --- | --- | --- |
| `--data-dir` | `AGORA_DATA_DIR` | see [below](#the-data-folder) | Folder of the database and of the encryption key |
| `--port` | `AGORA_PORT` | `3400` | |
| `--host` | `AGORA_HOST` | `127.0.0.1` | Address to listen on. `0.0.0.0` opens the server to the network |
| `--public-url` | `AGORA_PUBLIC_URL` | none | Address people type, such as `https://agora.example.com`. Used in links |
| `--allowed-host` | `AGORA_ALLOWED_HOSTS` | none | Another host name to answer to. Repeat the option, or separate names with commas in the variable |
| `--allow-open` | `AGORA_ALLOW_OPEN` | off | Lets a workspace without sign-in answer to the network |
| `--open` | none | off | Opens the app in the browser |

`--data-dir`, `--port` and `--public-url` also exist for the other commands. Give them the same values as the server.

## Other variables

| Variable | |
| --- | --- |
| `AGORA_LOG` | What the server writes on its error output. `warn` by default; `info`, `debug`, or a filter such as `agora_agents=debug`. Keys and messages are not meant to appear there, but read it before you share it |
| `AGORA_UNSANDBOXED` | `1` runs the command line tools without a sandbox. Only for a machine or a container that holds nothing else: see [Security](security.md#the-sandbox) |
| `AGORA_CLAUDE_BIN`, `AGORA_CODEX_BIN`, `AGORA_GEMINI_BIN`, `AGORA_MUSE_BIN`, `AGORA_GROK_BIN` | Where a vendor's tool is, when Agora does not find it or finds the wrong one |
| `AGORA_IMAGE` | For `compose.yaml` only: another container image |

## The data folder

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/agora` |
| Linux | `$XDG_DATA_HOME/agora`, or `~/.local/share/agora` |
| Container | `/data` |

It holds:

- `agora.db`, the database, with `agora.db-wal` and `agora.db-shm` next to it while the server runs;
- `secret.key`, which seals the API keys and the mail password. Lose it and you type them again;
- `agora.lock`, which keeps two servers from using the same folder.

Agora creates the folder and the files for your account alone, and the [sandbox](security.md#the-sandbox) closes them to
the vendors' tools, wherever they are. [Back up](self-hosting.md#back-up) the first two files.

## Which names the server answers to

Agora refuses a request sent to a host name it does not know, so that a malicious site cannot reach it through your
browser. It always knows `localhost`, `127.0.0.1` and `[::1]`, and the name in `--public-url`. When it listens on the
network, it also knows its own address there.

Add any other name with `--allowed-host`: the name of the machine on your network, for instance.

```sh
agora --host 0.0.0.0 --allowed-host studio.lan
```

## When the server is reachable by others

Agora considers itself exposed when it listens on something else than this machine, when `--public-url` is not a local
address, or when `--allowed-host` is set. Then:

- a new instance can only be set up with the link printed in the terminal;
- a workspace without sign-in refuses to start, unless you pass `--allow-open`. Anyone who reaches it then acts as its
  owner, reads everything and spends your quota.
