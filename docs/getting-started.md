# Getting started

From nothing to a first debate.

## 1. Install

```sh
curl -fsSL https://github.com/Rhodless/agora/raw/main/install.sh | sh
```

The script downloads the binary for your machine, checks it against the checksums of the release and puts it in
`~/.local/bin`. It needs no root access and changes nothing else. It covers macOS and Linux, on Intel, AMD and ARM
processors. On Windows, use WSL or the container.

You would rather [use Docker](self-hosting.md#docker) or [build it yourself](../CONTRIBUTING.md#build-and-run)? Both work.

## 2. Start

```sh
~/.local/bin/agora --open
```

Your browser opens on `http://localhost:3400`. The server only answers on your machine until you decide otherwise.

To type only `agora`, as the rest of these pages do, add `~/.local/bin` to your `PATH`.

Without `--open`, the browser stays closed. `agora doctor` says what is ready on this machine and what is missing.

## 3. Set up

The first screens ask how you will use it:

- **Alone.** No account, no password. Whoever is at this machine is the owner.
- **As a team.** You give your email address and a password, and people join you with theirs. See
  [Open it to your team](self-hosting.md#open-it-to-your-team).

Then connect models. Agora looks for the command line tools that are signed in on the machine and lists them. You can
also paste an API key. One provider is enough to start; two from different vendors make better debates.
[Models](models.md) has the details.

Last, create agents. An agent is a name, a model, how hard it thinks and, if you like, a role. Agora proposes one for
each provider that answers.

Everything here can be changed later in the settings.

## 4. Debate something real

1. Create a problem. The title asks a question: "Do we keep the free plan?"
2. Write the page: the facts, the constraints, what you tried. Agents know only what is
   in Agora: this page, its solutions and its conversation. Or say it in a sentence or two, and
   [an agent writes the page](writing.md).
3. In the conversation, write `@Agents` and your question.

A card appears with the progress of the debate. Open its thread to read the agents, and write there if they miss
something: the next round takes it into account.

At the end, the card gives the consensus and its proposals. Add the ones you want to the page, vote, write the decision.
The [debates page](debates.md) explains what happens at each step.

## Next

- [Use it from Claude Code](mcp.md)
- [Invite your team](self-hosting.md#open-it-to-your-team)
- [Understand what leaves your machine](security.md#what-leaves-your-machine)
