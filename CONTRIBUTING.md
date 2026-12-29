# Contributing

Thank you for being here. A bug report with clear steps, a corrected translation or a sentence made simpler is as
welcome as code.

## Before you write code

For a fix, go ahead. For a feature or a change in behaviour, open an issue first: Agora stays small on purpose, and we
would rather tell you before you spend a weekend on it.

What gets in easily: fixes with a test, new models and providers kept up to date, translations, accessibility, speed that
you measured, code that disappears. What rarely does: options for a single use, dependencies that save a few lines,
abstractions for later.

## Build and run

You need [Rust](https://rustup.rs) (the version in `Cargo.toml` or later), [Bun](https://bun.sh) and
[just](https://just.systems) 1.42 or later. `just dev` also uses [watchexec](https://watchexec.github.io).

```sh
git clone https://github.com/Rhodless/agora
cd agora
just dev
```

The web app is on `http://localhost:3401` and reloads as you type. It passes API calls to the server on port 3402, which
restarts when the Rust code changes.

That server keeps its data in `data/dev`, apart from your own questions. Delete the folder to start afresh.

| Command | |
| --- | --- |
| `just build` | One binary with the web app inside: `target/release/agora` |
| `just test` | Every test |
| `just fmt` | Formats everything, with rustfmt and [Biome](https://biomejs.dev) |
| `just lint` | Everything CI checks without running the code |
| `just types` | Rewrites `web/src/lib/types.gen.ts` from the Rust types |

`just lint` also needs `cargo-deny` and `shellcheck`. When Biome is wrong, one line above the code says why:
`// biome-ignore lint/group/rule: the reason`. Rules turned off everywhere have theirs in `web/biome.jsonc`.

## Find your way

[docs/architecture.md](docs/architecture.md) explains how the pieces fit. [CLAUDE.md](CLAUDE.md) holds the map of the code
and its rules, for people and for coding agents alike.

## Tests

Logic comes with a test that fails without it. Tests use the real store, in memory, and a real server on a free port. We
do not mock our own code. Models are the exception: tests play their part, and no test needs a key or spends a token.

## Words and languages

The interface is written in English first, in `web/messages/en`, and what the server says to people in `errors.json`, by
code. French is checked against it. Short sentences, everyday words, the polite form. An error says what happened, then what
to do.

Another language is welcome: add it to `Locale` in `crates/agora-types/src/lib.rs`, run `just types`, follow the two
compilers, then copy `web/messages/en` and translate the values. Models answer in the language of the question already.

## Pull requests

- One subject each. A small one is read today, a large one next week.
- The title follows [Conventional Commits](https://www.conventionalcommits.org): `fix: keep the text of a stopped debate`.
- Say what changes for people, and how you checked it. For the interface, add a screenshot, at 390 px wide too.
- If people will notice, add a line to `CHANGELOG.md`.
- `just lint` and `just test` pass.

Work done with an AI assistant is welcome under one condition: you have read it, you understand it, and you can defend it
in the review.

By contributing, you agree that your work is published under the [MIT licence](LICENSE).

Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md). Security problems go through
[a private report](SECURITY.md).
