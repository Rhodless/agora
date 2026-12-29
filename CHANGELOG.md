# Changelog

What changes for people who run or use Agora. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/). Each release takes its notes from here.

## [Unreleased]

### Added

- Two buttons on each model in the settings: reload the list of models, and sign out. Signing out of an API key forgets it, with
  its models.

## [0.2.0] - 2026-12-29

### Added

- Accounts, as soon as Agora answers other machines: everyone signs in with an email address and a password. Alone on your computer,
  nothing changes and nobody signs in.
- Who did what: who asked, ran a debate again, stopped it, decided and deleted, in the app, in the export and for the tools that
  use MCP.
- One link to invite a whole team, from the settings. Agora sends no email.
- Admins, who manage the people, the models and the number of rounds, and erase a question for good. Everyone else does the rest.
- `agora link`, for whoever has a terminal on the server: it creates an admin or, with an email address, gives someone a new password.
- A key for each person, sent as `X-Agora-Key`, so that Claude Code and other tools act in their name where people sign in.
  A new password ends it.

### Changed

- **Copy your data folder before you update.** The first command of this version that opens it changes it, `agora export`
  included, and version 0.1.0 then refuses it.
- **With `--allow-open`, or a `--host-name` other than `localhost`, people now have to sign in.** After the update, open the link that
  Agora prints when it starts (`docker compose logs agora`) to create the first account. Your questions are kept, without a name. The
  tools you connected over MCP need a key.
- The language and what the models should know about you belong to each person where people sign in. A new account starts with neither.

## [0.1.0] - 2026-12-29

First public version.

### Added

- A question, with some context if you want: models from rival companies answer it without seeing each other, object to each
  other's answers and give up what does not hold. You watch it live.
- Their answer in one sentence, what the debate changed, the options with who is for and against, what they still disagree on,
  and what to check before acting.
- Your decision: an option, or your own words. You can change your mind, or add a fact and run the debate again.
- Models through the plan you already pay for, with the vendor's own tool in a sandbox, or through an API key. Plans that answer
  take part from the first start.
- Sign in to a plan, and out of it, from the settings, on your computer or on a server. It goes on when you close the window.
- `--no-web`, to keep every model off the web and without any tool.
- One page to send to someone who does not have the app: `agora export 12`, or from the app.
- An MCP server without a key, so that Claude Code and other tools of your machine can ask, wait for the answer and write your
  decision down.
- `--host-name agora.example.com`, to reach Agora on a server through a proxy that checks who comes in.
- A container with the tools of the five plans, for a server. It is built on your machine.
- One binary for macOS and Linux, and an installer that verifies what it downloads. English and French.
