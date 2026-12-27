<p align="center">
  <img src="docs/images/logo.svg" alt="" width="112" height="112">
</p>

<h1 align="center">Agora</h1>

<p align="center"><strong>Tired of one model and one biased opinion? Make several argue.</strong></p>

<p align="center">
  <a href="#run-it">Run it</a> · <a href="docs/getting-started.md">Docs</a> · <a href="docs/mcp.md">From Claude Code</a> · <a href="README.fr.md">Français</a>
</p>

Ask an AI about your problem and it tends to agree with you. Ask again and it agrees again. Agora puts the question to
models from different companies, has them attack each other's best argument, and lets your team decide.

Open source, on your own machine.

## You and your co-founder can't agree?

Lea wants to raise €2M now. Tom wants to cut two costs and stay independent. They have been arguing for three weeks. Lea's AI
would probably side with Lea, and Tom's with Tom. So they asked three, for a compromise to sign on Monday.

*Lea and Tom are invented. The debate is real: 43 seconds, quoted word for word, […] where we cut.*

**Round 1. Nobody sees the other answers.**

> **Claude:** Sign a 90-day deal on Monday: run Tom's plan now, with Lea's raise starting automatically on 31 March if it
> misses agreed numbers.
>
> **GPT:** Sign a six-week agreement on Monday […] Lea gets written commitments from three prospects to buy if specific
> features ship […]
>
> **Muse:** Do not raise €2M now […] Trigger: if cash runway falls below 6 months […] launch the €2M raise within 7 days.

**Round 2. Agreeing is forbidden.**

> **Muse, to Claude:** Miss on 31 March and you start a 4–6 month raise with ~8 months left; one slip and you negotiate
> with <3 months cash, when terms collapse.
>
> **Claude, to GPT:** […] three prospects show demand, not a €2M need.
>
> **GPT, to Muse:** […] six months leaves no margin if fundraising takes six months.

**Round 3. Say what you give up.**

> **Claude:** 31 March: Muse is right that one slip in a raise started then leaves under three months of cash.
>
> **GPT:** I give up my three-prospect trigger.
>
> **Muse:** I give up my 6-month runway trigger […]

**The consensus.**

> **Sign a six-week break-even trial on Monday, prepare the raise in parallel, and let a pre-signed cash rule decide by 9
> February.**
>
> […] Claude dropped its 90 days for GPT's six weeks; Muse still wants 90.

Tom gets his cuts. Lea gets her raise prepared. They still have to settle the cash threshold, and sign.

![The same problem in Agora: Lea and Tom's page on the left, and on the right the consensus of three models, with their disagreements and their votes](docs/images/debate.png)

*The same debate, in the app.*

## Or is it one of these?

These debates are real too.

**Every AI calls your idea brilliant,** and you are about to quit your job. All three said to keep it and test for
30 days. Claude: "A pass earns a prototype, not a resignation."

**Half the team wants a rewrite.** Features take three weeks, so PHP must go. Claude: "And nobody has shown that PHP causes
the three weeks."

**Nobody dares to raise the price.** Muse wanted to tell customers the rise would pay for two hires. Claude: "Customers
don't pay more to fund your payroll." Muse dropped it.

A debate like these makes ten model calls. Don't spend them on the colour of a button.

## Run it

On macOS or Linux:

```sh
curl -fsSL https://github.com/Rhodless/agora/raw/main/install.sh | sh
~/.local/bin/agora --open
```

Your browser opens on `http://localhost:3400`. Connect two models, create a problem, then type `@Agents` and your question
in its conversation. [Your first debate](docs/getting-started.md)

With Docker, the logs give you the [setup link](docs/self-hosting.md#docker):

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d && docker compose logs agora
```

## How it works

The facts go on a page, the arguing beside it. Between rounds, you can step in. Your team votes and decides.

The models have no stake in the outcome. They do share blind spots, and a consensus is not a proof.
[More about debates](docs/debates.md)

## Models

Two vendors are enough. [Mix as you like](docs/models.md):

- **A plan you already pay for:** Claude, ChatGPT, Gemini, Meta or Grok, through the vendor's own tool on your machine.
  For your own use, and not in Docker.
- **API keys, for a team:** Anthropic, OpenAI, Google, Meta, xAI, Mistral, OpenRouter.
- **Your own server:** Ollama, or any OpenAI-compatible server.

## From Claude Code

Agora is also an [MCP server](docs/mcp.md). Start a debate from your terminal:

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp \
  --header "Authorization: Bearer $(~/.local/bin/agora token 'Claude Code')"
```

## What leaves your machine

No telemetry, and your data is one folder. The provider of each model in a debate, and of the one that writes the
consensus, receives the page, the conversation, your shared context and the names of the people in the workspace. If every
model runs on your own server, none of it leaves your network.

Agents cannot open your files or your terminal. API keys are encrypted; problems and messages are not, so encrypt your
disk. [Details and limits](docs/security.md)

## Agora Cloud

Self-hosting is free and complete, and stays so. A hosted version is coming: follow the
[releases](https://github.com/Rhodless/agora/releases) to know when.

## Docs and contributing

[Pages written by an agent](docs/writing.md), [self-hosting](docs/self-hosting.md),
[configuration](docs/configuration.md), [architecture](docs/architecture.md), [translating](docs/translating.md).

[Contributions](CONTRIBUTING.md) are welcome. Report [security problems](SECURITY.md) privately. Agora is young: back up
before you update.

[MIT licence](LICENSE)
