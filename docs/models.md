# Models

A debate needs two models at least, better from rival companies: models of one family share their blind spots. There are
two ways to reach them, and you can mix both.

## The plans you already pay for

Your plan comes with a command line tool. Agora runs that tool on your machine, signed in as you, and answers count
against your plan.

| Vendor | Install | Sign in |
| --- | --- | --- |
| Anthropic | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude auth login` |
| OpenAI | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` | `codex login` |
| Google | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | `agy login` |
| Meta | `curl -fsSL https://dev.meta.ai/install.sh \| bash` | `muse login` |
| xAI | `curl -fsSL https://x.ai/cli/install.sh \| bash` | `grok login` |

The first time it starts, Agora looks for these tools and adds a model for each plan that answers. Later, add one in the
settings, which also say what is not ready and the command that fixes it. `agora doctor` says the same in a terminal.

Your plan is yours: this is meant for your own use, on your own machine. Read what your vendor says about it.

The tools run in a [sandbox](security.md#the-sandbox). macOS has one. Linux needs
[bubblewrap](https://github.com/containers/bubblewrap) (`apt install bubblewrap`, `dnf install bubblewrap`) and must let
ordinary accounts create user namespaces, which some distributions restrict. Without it, Agora says so and does not run
the tools.

Agora looks for a tool in the usual install folders, then in `PATH`, and skips the small scripts that version managers
leave under the same name. To settle the question, give its path in a [variable](configuration.md#other-variables) such as
`AGORA_CLAUDE_BIN`.

## API keys

Agora calls the vendor, which bills you for what you use. Anthropic, OpenAI, Google, Meta, xAI and Mistral need a key, and
so does OpenRouter, for the models of many vendors. Before it saves a key, Agora asks for the list of models with it, which
is free: a key that is refused is not saved. Keys are [sealed](security.md#what-is-stored-and-how) and never shown again.

## A server of your own

Ollama, vLLM, LM Studio and others speak the OpenAI format. Give the address up to `/v1`, and a key if there is one:

| Server | Usual address |
| --- | --- |
| Ollama | `http://localhost:11434/v1` |
| LM Studio | `http://localhost:1234/v1` |
| vLLM | `http://localhost:8000/v1` |

If every model runs on such a server, nothing leaves your network. Mind the context window: a debate can need tens of
thousands of tokens, and some servers cut without a word what does not fit.

## Model and thinking level

Without a choice, a model is the one its vendor recommends, and follows it when that changes. The list of models and their
thinking levels come from the tool or the API, never from Agora: an API that does not list levels gives none to choose, and
its model then uses its own. You can type the id of a model that is not in the list. A higher level is slower and uses
more of your plan.

## Web search

| | Web search |
| --- | --- |
| Plans | yes |
| Anthropic, OpenAI, Google and OpenRouter keys | yes, for the models that support it |
| Meta, xAI, Mistral keys, your own server | no |

The vendor searches, not Agora, and some bill it apart.

`agora --no-web` keeps every model off the web, and takes away any other tool it had: a model that uses one all the same is
stopped, and the debate goes on without it. One exception: the tool of Google has no switch for its search. It can no longer
open a page, but only the instructions tell it not to search, and Agora does not see it if it does.

## When a model does not answer

A debate goes on without it and says why. The settings say what to do: sign in again, replace the key, wait for the quota to
come back, check the connection. Agora checks again by itself when you look at the models, at most every five minutes.

If a tool works in your terminal and not in Agora, look at what Agora prints: it holds the tool's own words. They can name
files of your machine, so read them before you share them.
