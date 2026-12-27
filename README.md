<img src="docs/images/logo.svg" alt="" width="48" height="48">

# Agora

**Ask several AI models the same hard question, make them argue, and decide with your team.**

Agora is a self-hosted app: one binary, one folder, MIT licence. It works with the Claude, ChatGPT, Gemini, Meta or Grok
plan you already pay for, with API keys, or with your own models.

![A problem in Agora: the page on the left, and on the right the consensus of four agents, with their disagreements and their votes](docs/images/debate.png)

*The real app, with example content.* [Français](README.fr.md)

## Why a debate

One model gives you one confident answer, and nothing in it tells you whether it is right.

In Agora, the models first answer without seeing each other. Then each one attacks the strongest argument of another. Then
each says what it gives up and what it still refuses. You read a short consensus, with the disagreements that remain and
who holds them. Your team votes and decides, and the reasons stay on the page.

Three agents and three rounds make ten calls. Keep it for the questions where being wrong costs more than that.

## Start

On macOS or Linux:

```sh
curl -fsSL https://github.com/Rhodless/agora/raw/main/install.sh | sh
~/.local/bin/agora --open
```

Your browser opens on `http://localhost:3400` and the app takes you through the rest: alone or as a team, models, agents.
There is no account to create anywhere, and your data stays in one folder on your machine. To type only `agora`, add
`~/.local/bin` to your `PATH`.

Prefer a container?

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d && docker compose logs agora
```

It asks for an email address and a password, [unless you say otherwise](docs/self-hosting.md#docker).

[Getting started](docs/getting-started.md) goes from here to a first debate.

## Connect models

Two ways, which you can mix. Two vendors are enough for a good debate.

| | Subscription you already have | API key |
| --- | --- | --- |
| Anthropic | with `claude` | yes |
| OpenAI | with `codex` | yes |
| Google | with `agy` | yes |
| Meta | with `muse` | yes |
| xAI | with `grok` | yes |
| Mistral | | yes |
| OpenRouter | | yes |
| Ollama, vLLM, LM Studio, any OpenAI-compatible server | | address, and a key if it needs one |
| In the container | no | yes |

**About subscriptions.** Agora does not imitate anything: it runs each vendor's own tool, on your machine, signed in as
you. That is meant for your own use. Before you share one instance with a team, check the terms of each vendor. For a
team, use API keys. [More about models](docs/models.md)

## How a debate runs

Write `@Agents` in the conversation of a problem, or mention two agents or more.

```mermaid
flowchart TD
    question["Your question, with the page of the problem"] --> first
    first["Round 1: each agent takes a position, without seeing the others"] --> middle
    middle["Round 2: each agent attacks the strongest argument of another"] --> last
    last["Round 3: each agent says what it gives up, refuses and approves"] --> clerk
    clerk["One agent writes the consensus: outcome, disagreements, proposals, votes"] --> team
    team["You add the proposals you want to the page, vote and decide"]
```

Three rounds by default, from one to six. The exchanges stay in a thread, live, and you can step in between two rounds. An
agent that fails says why and the others go on. [More about debates](docs/debates.md)

A single mention, `@Claude` for instance, gets a single answer.

## From Claude Code

Agora is also an MCP server. Write down a problem, start a debate and get its consensus without leaving your terminal:

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp \
  --header "Authorization: Bearer $(~/.local/bin/agora token 'Claude Code')"
```

Any MCP client that speaks HTTP works the same way. [The tools](docs/mcp.md)

## What leaves your machine

- When someone mentions an agent, the provider of its model receives the page, the conversation, the debate, your shared
  context and the names of the people in the workspace. The agent chosen to write the consensus receives the same, even if
  nobody mentioned it. OpenRouter passes all this on to whoever hosts the model.
- An agent asked to write a page also receives the titles and the tags of your other problems.
- Agora also asks your providers for their models and limits. It has no telemetry.
- With agents on a model server of your own, nothing leaves your network.
- Agents have no access to your files or your terminal. Many can search the web, through their vendor.
- The tools of your subscriptions run in a sandbox, `sandbox-exec` on macOS and bubblewrap on Linux: they find your home
  directory closed, except for what they need to sign in. Without a sandbox, Agora does not run them.
- API keys are encrypted in the database. Problems and messages are not: encrypt your disk.

The limits of all this are written down too, in [Security](docs/security.md).

## Documentation

| | |
| --- | --- |
| [Getting started](docs/getting-started.md) | Install, set up, first debate |
| [Models](docs/models.md) | Subscriptions, keys, your own server |
| [Pages written by an agent](docs/writing.md) | What it writes, its questions, undo |
| [Debates](docs/debates.md) | Rounds, consensus, limits, cost |
| [MCP](docs/mcp.md) | Use Agora from Claude Code and other tools |
| [Self-hosting](docs/self-hosting.md) | Team, HTTPS, mail, backup, updates |
| [Configuration](docs/configuration.md) | Commands, options, variables, data folder |
| [Security](docs/security.md) | What is sent, stored and sandboxed |
| [Architecture](docs/architecture.md) | How the code is organised |
| [Translating](docs/translating.md) | Improve or add a language |

## Take part

Bug reports, translations and code are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) says how. For a security problem, use
[a private report](SECURITY.md).

Agora is young. Its data format will be migrated from one version to the next, but back up before you update.

[MIT licence](LICENSE). The licences of the software it contains are in `third-party.txt`, in each release and at
`/third-party.txt` on your server.
