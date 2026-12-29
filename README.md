<p align="center">
  <img src="docs/images/logo.svg" alt="" width="112" height="112">
</p>

<h1 align="center">Agora</h1>

<p align="center"><strong>Tired of asking one AI and getting your own opinion back? Have three argue about it.</strong></p>

<p align="center"><a href="#run-it">Run it</a> or <a href="README.fr.md">lire en français</a></p>

## "Should I quit my job?"

Nora's app brings in €1,260 a month. She spends €2,200, and works on it in the evenings. Everybody tells her to go for it, her
AI included. So she asks three: Claude, GPT, and Muse, which is Meta's.

**Each one answers without seeing the others.**

> **Claude:** Yes, hand in your notice now, because your savings last longer than the app needs to cover your spending.
>
> **GPT:** Keep your job until the app consistently brings in enough after costs and taxes to cover your living expenses.
>
> **Muse:** Do not hand in your notice now.

**Then each one goes after another's answer.**

> **Muse, to Claude:** It treats €1,260 before tax and costs as if it were money you can spend.
>
> **Claude, to GPT:** With 15 hours a week already swamped by support, the app may never reach that bar.
>
> **GPT, to Muse:** Ask again for a four-day week, this time as a trial with an end date.

**Then each one says what it gives up.** GPT drops its whole first answer: "Limited hours may keep the app from ever reaching
that point." This is where they end up:

> Keep your job for now and ask again for a four-day week as a trial.

Nobody had started there. GPT and Muse are for it. Claude still is not: "GPT's four-day trial hangs on a boss who already
refused." Nora reads both sides, and chooses the four-day week.

![Nora's question in Agora: the answer, the options with who is for and against, and the debate beside it](docs/images/debate.png)

*Nora is invented, like the people below. The words of the models are not: this debate took 100 seconds, and every quote is
word for word.*

## Two more

**Half the team wants to rewrite the PHP app.** All three models said no at once, and one would have been enough for that. But
Claude blamed "tangled, untested code", and Muse answered: "You gave a symptom and no cause." Claude took it back. So before
anything else: "Trace where the three weeks of your last feature went".

**Two co-founders no longer agree.** Lea wants to raise €500,000, Tom wants to keep control. The models sided with Tom, then
found the hole in his plan: nine customers leaving would eat the whole margin. [The full story is in French](README.fr.md)

## Is it better than one good model?

Nobody has shown that, and neither have we. Three models can be wrong together. What you get is what can be said against each
answer, before you act.

<!-- measure -->

Others had the idea first. In Andrej Karpathy's [LLM Council](https://github.com/karpathy/llm-council), models rank each
other's answers without knowing who wrote what, then one of them writes the final response. **Take it when you want one good
answer to read.** Agora is for a choice that is yours to make, so it keeps the answers apart. A model has to quote the sentence
it objects to, and Agora checks the quote. Each one says what it gives up, and the one that writes the result cannot touch that.
You choose between options, with who is for, who is against and why.

## Run it

On macOS or Linux, or in WSL on Windows:

```sh
curl -fsSL https://github.com/Rhodless/agora/raw/main/install.sh | sh
~/.local/bin/agora --open
```

Or in a container, then open `http://localhost:3400`. On ARM, [build the image](docs/self-hosting.md#with-docker) first:

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d
```

Two models are enough, better from rival companies. Press **Sign in** in the settings to use the plans you already pay for:
Claude, ChatGPT, Gemini, Meta or Grok. It happens on the vendor's page, and Agora never sees your password. API keys work too,
and so does a server of your own, such as Ollama. [All the ways](docs/models.md)

## How a debate works

First answers, objections, final answers, then one of the models writes the result: ten calls for three models, in one to three
minutes. Don't spend them on the colour of a button. Add a fact and they start again. [More](docs/debates.md)

## From Claude Code

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp
```

Then ask it to have something [debated in Agora](docs/mcp.md).

## What leaves your machine

The company behind each model receives the question, its context, what was said and decided about it, and what you wrote about
yourself in the settings, but nothing of your other questions. Agora has no telemetry. Models cannot open your files, but most
can search the web. With models on your own server only, nothing leaves your network. [Details and limits](docs/security.md)

## What it does not do

It does not decide for you, and a debate does not make an answer right. It is for one person: no accounts, no team, no votes.
It does not count what a debate costs: your vendor does.

## If you put it on a server

Agora has no password. Whoever reaches it reads your questions and uses your plans, so it only answers the machine it runs on.
To open it from elsewhere, put a lock in front that checks who comes in: Cloudflare Access, a VPN, or a proxy with a sign-in.
Let nothing else reach its port, and [give Agora its name](docs/self-hosting.md):

```sh
agora --host-name agora.example.com
```

## Documentation

[Configuration](docs/configuration.md), [self-hosting](docs/self-hosting.md), [architecture](docs/architecture.md),
[contributing](CONTRIBUTING.md), [reporting a security problem](SECURITY.md).

Agora is young: back up before you update. [MIT licence](LICENSE)
