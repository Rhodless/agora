<p align="center">
  <img src="docs/images/logo.svg" alt="" width="112" height="112">
</p>

<h1 align="center">Agora</h1>

<p align="center"><strong>Tired of asking one AI and getting your own opinion back? Have three argue about it.</strong></p>

<p align="center">An open source app that runs on your own machine, with the AI plans you already pay for or with API keys.</p>

<p align="center"><a href="#run-it">Run it</a>, <a href="https://rhodless.github.io/agora-site/">watch a debate on the site</a> or <a href="README.fr.md">lire en français</a></p>

## "Should I quit my job?"

Nora's app brings in €1,260 a month. She spends €2,200, and has €19,000 saved. She works on it 15 hours a week, after her job,
and customers wait three days for an answer. Two years ago she asked for a four-day week, and her boss said no. Everybody tells
her to go for it, her AI included. So she asks three: Claude, GPT, and Muse, which is Meta's.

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

**Then each one says what it gives up.** Claude had counted on enough customers in 13 months, and takes it back: "Each €9 is before
tax and costs, so the real target is higher and later." GPT no longer tells her to wait until the app pays enough: "Limited
hours may keep the app from ever reaching that point." This is where they end up:

> Keep your job for now and ask again for a four-day week as a trial.

None of the first answers had mentioned the four-day week. GPT and Muse are now for it. Claude still tells her to quit: "GPT's
four-day trial hangs on a boss who already refused." Nora reads both sides, and chooses to ask her boss again.

![Nora's question in Agora: the options with who is for and against, and beside them the objections, each quoting what it attacks](docs/images/debate.png)

*Nora is invented, like the people below. The words of the models are not: this debate took 100 seconds, and every quote is
word for word.*

## Two more

**Rewrite the PHP app in Go?** A new feature takes three weeks, up from one. All three models said no to the rewrite at once, and one
would have been enough for that. But Claude blamed "tangled, untested code", and Muse objected that nobody had shown the cause. So
before anything else: "Trace where the three weeks of your last feature went".

**Two co-founders no longer agree.** Lea wants to raise €500,000, Tom wants to keep control. All three models sided with Tom, then
found the hole in his plan: nine customers leaving would eat the whole margin. They stay independent, and now count every month who
leaves and who says no.

## Is it better than one good model?

We don't know. [One study](https://arxiv.org/abs/2305.14325) found that debating helps models with maths and facts,
[a later one](https://arxiv.org/abs/2502.08788) that it is often no better than asking one model several times. Neither is about a
choice like Nora's, and we have not measured it. Three models can also be wrong together.

You could tell your usual model to argue the other side. Here, the other side is another company's model. It answered before seeing
the first answer, and has to quote the sentence it attacks. Agora checks the quote.

Others had the idea first. In Andrej Karpathy's [LLM Council](https://github.com/karpathy/llm-council), models rank each
other's answers without knowing who wrote what, then one of them writes the final response. **Take it when you want one good
answer to read.** Agora ends with options, who is for, who is against and why, because the choice is yours.

## Run it

On macOS or Linux, or in WSL on Windows:

```sh
curl -fsSL https://github.com/Rhodless/agora/raw/main/install.sh | sh
~/.local/bin/agora --open
```

[The script](install.sh) downloads one program, checks its sum and puts it in `~/.local/bin`. Your questions stay in
[one folder](docs/configuration.md#the-data-folder). To remove Agora, delete both.

Or [in a container](docs/self-hosting.md#with-docker), built on your machine the first time, then open `http://localhost:3400`:

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d
```

Then connect two models or more in the settings, better from rival companies:

- **A plan you already pay for**: Claude, ChatGPT, Gemini, Meta or Grok. The settings give the command that installs the company's
  own tool, then a **Sign in** button. You sign in on the company's page and its tool keeps the sign-in: Agora never sees your
  password. Some companies restrict this: [read what yours allows](docs/models.md#what-the-companies-say) first.
- **An API key**, which Agora keeps encrypted, or [a server of your own](docs/models.md#a-server-of-your-own), such as Ollama.

On Linux, these tools also need [bubblewrap](docs/models.md#the-plans-you-already-pay-for). The container already holds them all.

## How a debate works

First answers, objections, final answers, then one of the models writes the result. With three models, that makes ten calls in one
to three minutes: don't spend them on the colour of a button. Add a fact, and they start again. [More](docs/debates.md)

## From Claude Code

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp
```

Then ask it to have something [debated in Agora](docs/mcp.md).

## What leaves your machine

The company behind each model receives the question, what was said and decided about it, and what you wrote about yourself in the
settings, but nothing of your other questions. Agora has no telemetry. Models cannot open your files, but most can search the web.
With models on your own server only, no question leaves your network. [Details and limits](docs/security.md)

## What it does not do

It does not decide for you, and an answer is not right because it comes out of a debate. Nobody votes, and no question is private:
people who share an Agora see everything in it, with the name of who asked and who decided.

On your computer, there is no account: Agora only answers the machine it runs on. To share it or to reach it from elsewhere,
[put it on a server](docs/self-hosting.md#from-anywhere). Everyone then signs in.

## Documentation

[Configuration](docs/configuration.md), [self-hosting](docs/self-hosting.md), [architecture](docs/architecture.md),
[contributing](CONTRIBUTING.md), [reporting a security problem](SECURITY.md).

Agora is young: back up before you update. [MIT licence](LICENSE)
