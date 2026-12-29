# Configuration

What concerns the machine is set when Agora starts, on the command line or in the environment. The rest (models, language,
rounds, what the models should know about you) is in the settings of the app. There is no configuration file.

## Commands

| Command | What it does |
| --- | --- |
| `agora` | Starts Agora. `Ctrl+C` stops it |
| `agora doctor` | Says whether the data folder is writable and which models are ready and, without `--host-name`, how to connect Claude Code |
| `agora link` | Where people sign in, prints a link that creates the account of an admin, once. `agora link ada@example.com` gives Ada a new password |
| `agora export 12` | Prints question 12 with its debates as one web page: `agora export 12 > question.html`. `--md` gives Markdown |

`doctor`, `export` and `link` work while Agora runs.

## Options

An option on the command line wins over the environment.

| Option | Variable | Default | |
| --- | --- | --- | --- |
| `--open` | none | off | Opens the app in the browser |
| `--port` | `AGORA_PORT` | `3400` | |
| `--data-dir` | `AGORA_DATA_DIR` | see [below](#the-data-folder) | Folder of your questions |
| `--no-web` | none | off | Keeps the models off the web: see [Models](models.md#web-search) |
| `--allow-open` | `AGORA_ALLOW_OPEN` | off | Answers other machines too, and people sign in: see [below](#from-another-machine) |
| `--host-name` | `AGORA_HOST_NAMES` | none | Answers at this name too, for a proxy in front of Agora, and people sign in: see [below](#behind-a-proxy) |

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

- `questions.db`, everything you asked and the accounts, with `-wal` and `-shm` files next to it while Agora runs;
- `secret.key`, which seals your API keys. Lose it and you type them again;
- `agora.lock`, which keeps two Agoras from using the same folder.

To back up, stop Agora and copy the folder. While it runs, `sqlite3 questions.db ".backup copy.db"` makes a sound copy.

## Accounts

Alone on your computer, nobody signs in. As soon as Agora answers other machines, with `--allow-open` or a `--host-name` other than
`localhost`, everybody does, with an email address and a password. There is no option to turn that on or off.

- **The first account.** Until somebody has one, Agora prints a link each time it starts. It creates the first account, that of an
  admin. In Docker, `docker compose logs agora` shows it.
- **The team.** An admin creates a link in the settings and sends it to everyone. Whoever opens it within 7 days gives a name, an
  address and a password, and is in. A new link kills the one before.
- **A forgotten password.** An admin creates a link for that person, from the list of people. It works once, for 24 hours. Without an
  admin at hand, whoever has a terminal on the server runs `agora link ada@example.com`. A new password closes the other sessions of
  that person and ends their [key for tools](mcp.md#connect), wherever it was changed.
- **Nobody can come in any more.** `agora link` prints a link that creates another admin. It works once, for 7 days.

Agora sends no email: you pass the links on yourself, and it never checks that an address belongs to whoever gives it.

**Everyone reads every question**, with the name of who asked, stopped, decided or deleted. Everyone can ask, add, decide, delete
and restore. Admins also manage the people, the models and the number of rounds, and erase a question for good. The language and what
the models should know about you belong to each person: a debate gets what was written by whoever started it.

Removing someone closes everything at once: their sessions, their key, and every link that an admin made and nobody has used yet, that
of the team included, since they may have kept one. Those links also end when someone is no longer an admin, or when an admin
changes their password. A link made with `agora link` stays.

What the person did keeps their name, and what they wrote about themselves is erased. If they come back with the same address, through
a new link, they find the same account, without the rights of an admin.

Questions from before the accounts stay, without a name.

## From another machine

By itself, Agora only answers the machine it runs on, and refuses what a proxy or a tunnel passes on.

`--allow-open` opens it to your network, by IP address only: `http://192.168.1.7:3400`. People then [sign in](#accounts), but nothing
is encrypted on the way: whoever listens to the network can read a password. Keep it to a network you trust. For the rest, use a
name and https.

## Behind a proxy

To reach Agora from anywhere, put something that speaks https in front of it, a proxy or a tunnel, and give Agora the name people
type:

```sh
agora --host-name agora.example.com
```

Repeat the option for several names, or separate them with commas in `AGORA_HOST_NAMES`. The name goes alone, without `https://`
nor port. People then [sign in](#accounts).

What the proxy has to do:

- keep the `Host` of the request: Agora then gives nothing under another name, `localhost` included;
- say `X-Forwarded-Proto: https`: the cookie of a session then never travels in clear, and the links that Agora gives to other tools
  are right;
- add the address of the caller at the end of `X-Forwarded-For`: wrong passwords are counted by address. Caddy, Traefik, Apache and
  Cloudflare Tunnel do it by themselves. nginx and HAProxy only do it when told to. Without it, Agora cannot tell one caller from
  another: it still stops whoever guesses the password of one account, but after 100 tries instead of 8;
- pass on `GET /api/stream` as it comes. It never ends, and Agora asks not to buffer or compress it. It says something every 15
  seconds, so any longer timeout will do;
- wait a minute for an answer: a tool that waits for a debate over MCP is answered after 50 seconds at most.

With nginx, whose own `Host` would be refused:

```nginx
server {
    listen 443 ssl;
    server_name agora.example.com;
    ssl_certificate     /etc/ssl/agora.example.com.pem;
    ssl_certificate_key /etc/ssl/agora.example.com.key;

    location / {
        proxy_pass http://127.0.0.1:3400;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Agora now listens on the network too. **Let only the proxy reach its port**, with a firewall or a network policy in Kubernetes: around
the proxy, passwords would travel in clear, and a caller could hide where its wrong guesses come from.

A proxy that checks who comes in, such as Cloudflare Access or a VPN, is a second door in front of this one. It is worth having on
the internet.

To check that Agora is up, ask for `/` with `localhost` as `Host`: the page holds nothing of yours. An IP address is refused
without `--allow-open`.
