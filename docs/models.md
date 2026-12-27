# Models

A **provider** is a way to reach models. An **agent** is a model from a provider, with a name, a reasoning level and,
optionally, a role. Several agents can share a provider.

There are two kinds of providers, and you can mix them.

## Subscriptions

You already pay for a plan that comes with a command line tool. Agora runs that tool on your machine, signed in as you,
and answers count against your plan.

| Vendor | Command | Install | Sign in |
| --- | --- | --- | --- |
| Anthropic | `claude` | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude auth login` |
| OpenAI | `codex` | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` | `codex login` |
| Google | `agy` | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | `agy login` |
| Meta | `muse` | `curl -fsSL https://dev.meta.ai/install.sh \| bash` | `muse login` |
| xAI | `grok` | `curl -fsSL https://x.ai/cli/install.sh \| bash` | `grok login` |

There is nothing to add in Agora: it finds the tools by itself and shows, in the settings, which ones are ready, which
are signed out and the command that fixes it. `agora doctor` says the same in a terminal.

![Settings, Models: three subscriptions ready, two of them with the quota already used, a fourth signed out with the command that fixes it](images/models.png)

Two conditions:

- Agora runs under the account of the person who signed in to the tool.
- The system can sandbox the tool. macOS can. Linux needs [bubblewrap](https://github.com/containers/bubblewrap)
  (`apt install bubblewrap`, `dnf install bubblewrap`) and must let ordinary accounts create user namespaces, which some
  distributions restrict. When it cannot, Agora says so and does not run the tool.

Agora looks for a tool in the usual install folders, then in `PATH`. It skips small shell scripts that bear the name of a
tool, since version managers leave some around. To settle the question, give the path in a
[variable](configuration.md#other-variables) such as `AGORA_CLAUDE_BIN`.

What a tool may see and do is on the [security page](security.md#the-sandbox).

### Subscriptions and teams

A subscription belongs to a person. Agora uses it through the vendor's own tool, on that person's machine, and this is
meant for that person's own use.

When a team shares one instance, every question goes through the plan of whoever hosts it. Vendors have rules about that,
they differ and they change: read the terms of each one before you do it. **For a team, use API keys.** They are made for
it, and nobody's personal quota runs out in the middle of a debate.

## API keys

Agora calls the vendor's API, which bills you for what you use. Add a key in the settings.

| Vendor | What to give |
| --- | --- |
| Anthropic, OpenAI, Google, Meta, xAI, Mistral | A key |
| OpenRouter | A key, for the models of many vendors |
| Custom | The address of any server compatible with the OpenAI API, and a key if it wants one |

Before it saves a key, Agora asks the vendor for the list of models with it. This is free. A key that is refused is not
saved.

Keys are [sealed](security.md#what-is-stored-and-how) in the database and never shown again. You can add several for the
same vendor. A key only goes to the address it was given for: change the address of a custom server, and Agora forgets
the key until you type it again.

## A server of your own

Ollama, vLLM, LM Studio and others speak the OpenAI format. Choose Custom and give the address up to `/v1`:

| Server | Usual address |
| --- | --- |
| Ollama | `http://localhost:11434/v1` |
| LM Studio | `http://localhost:1234/v1` |
| vLLM | `http://localhost:8000/v1` |

The address is seen from the machine that runs Agora. From a container, `localhost` is the container itself: use the
address of the host. Everyone in the workspace can read it, so it cannot hold a password: `https://user:password@host` is
refused.

If every agent uses such a server, no problem ever leaves your network. Mind the context window: a debate on a long page
can need tens of thousands of tokens, and some servers cut without a word what does not fit.

## Model and reasoning level

An agent without a model uses the default of its provider, and follows it when it changes. Pick a model to keep it.

The list comes from the provider and can lag behind it: you can type any model id. Reasoning levels are those the model
accepts. A higher level is slower and costs more; raise the time limit of the agent along with it.

## Web search

Agents can search the web when their provider offers it:

| | Web search |
| --- | --- |
| Subscriptions | yes |
| Anthropic, OpenAI and Google keys | yes, for the models that support it |
| OpenRouter | yes |
| Meta, xAI and Mistral keys | no |
| Custom | no |

The search is done by the vendor, not by Agora. Some vendors bill it apart.

## When a provider does not answer

| State | What to do |
| --- | --- |
| Not installed | Open the line of the tools that are not installed: it gives the command to run on the machine that hosts Agora. Then sign in and refresh |
| Signed out, or key refused | Sign in again, or replace the key |
| Key needed | Your own server now asks for a key: add one |
| Quota reached | Wait. When the vendor says when the quota comes back, Agora shows it |
| Not answering | Check the connection of the machine. For a server of your own, check that it runs, and its address |
| Ready, but the agent cannot answer | The provider lists no models: give the agent an exact model ID |

`@Agents` leaves these agents out and says why. Agora checks again by itself when you look at the agents.

If a tool works in your terminal and not in Agora, look at what the server prints: it holds the tool's own words. They can
name files of your machine, so read them before you share them.
