# Agora

A self-hosted app where a team writes down a problem, compares solutions, lets AI agents debate them and decides. Pages
like Notion, conversation like Slack. One Rust binary serves the API, the live events, an MCP server and the web app.

This file is for everyone who changes the code, people and coding agents. [docs/architecture.md](docs/architecture.md)
explains why things are the way they are; this says where they are and what to respect.

## Commands

| | |
| --- | --- |
| `just dev` | Server on 3402, web app on http://localhost:3401, both reload. Its data is in `data/dev`, not in your own workspace |
| `just test` | Every test |
| `just fmt` | Formats everything, Rust and web |
| `just lint` | Format, clippy, dependencies, Biome, TypeScript, translations. What CI checks |
| `just types` | Rewrites `web/src/lib/types.gen.ts` from the Rust types |
| `just build` | The release binary |
| `cargo test -p agora-store votes` | One crate, one filter: the fast loop |

## Map

| Where | What |
| --- | --- |
| `crates/agora-types/src/lib.rs` | The contract between the server and the web app. Everything that crosses HTTP |
| `crates/agora-store/src/` | Database and rules of the data, one file per area. `schema.sql`; `db.rs` for transactions, events, migrations; `text.rs` for mentions and plain text |
| `crates/agora-agents/src/engine.rs` | Who answers a message: nobody, one agent, a debate |
| `crates/agora-agents/src/debate.rs` | The rounds and the consensus. `prompts.rs` holds every word sent to a model, `consensus.rs` reads the answer |
| `crates/agora-agents/src/draft.rs` | An agent writes the page of a problem. `draft/read.rs` reads it as it comes, `drafts.rs` in the store puts it in place and undoes it |
| `crates/agora-agents/src/cli/` | Subscriptions: one file per vendor's tool, `sandbox.rs` around them, `process.rs` to run them |
| `crates/agora-agents/src/api/` | API keys: one file per format, `levels.rs` for reasoning levels |
| `crates/agora-server/src/routes/` | HTTP routes, one file per area |
| `crates/agora-server/src/extract.rs` | `Me`, `Admin`, `Body`, `Visit`: who asks, with which rights, from where |
| `crates/agora-server/src/mcp.rs` | The MCP server and its tools |
| `crates/agora-server/src/main.rs` | The `agora` command and its options |
| `web/src/lib/client/api.ts` | Every read and write of the web app, the cache, the live events |
| `web/src/lib/storage.ts` | What the browser keeps, with the list of its keys. Nothing else touches `localStorage` |
| `web/src/lib/i18n.tsx`, `web/messages/` | Words and dates, by language |
| `web/src/components/ui/` | The kit: `controls`, `overlay`, `display`, `toast` |

## How it behaves

- **Mentions** are `<@id>` in the text: a person, an agent, or `agents` for all of them. `text::mention_ids` decides.
- **One agent mentioned** answers with a message in the same place, conversation or thread.
- **Two or more, or `@Agents`**, open a debate. A card of kind `debate` appears where the message was sent. The
  `position` messages, with their `round`, go in the thread of the card, or in the current thread if the debate started in
  one. The conversation only receives the consensus.
- An agent that fails says so in the thread, and the debate goes on without it.
- An agent asked to write a page fills in what is blank, never what a person wrote. It can be undone until someone changes it.
- A proposal enters the page only when a person adopts it. Only a person decides.
- An MCP key acts for its owner, opens `/api/mcp` only, and finds neither members nor settings there.
- Agents see what they are given: no files, no shell. Every vendor's tool runs through `cli/sandbox.rs`.
- Without sign-in, the server only answers on its own machine, unless `--allow-open`.

## Rust

- Small functions, plain types, no `unsafe`. No trait with a single implementation, no option nobody asked for, no code
  for later. Standard library first, then the dependencies already there; a new one needs a reason in the pull request.
- No `unwrap` or `expect` outside tests, except for an invariant that a comment names.
- An error people can meet is a code (`Error::invalid("title_too_long").with("max", 200)`) with its sentence in
  `web/messages/en/errors.json`: what happened, then what to do. Technical detail goes to the log.
- A route is private because its handler takes `Me` or `Admin`. One that takes neither is public: say why.
- Writes go through `Store`, in one transaction. Events are sent after the commit, never inside it.
- Migrations are only ever appended to `MIGRATIONS` in `db.rs`. Never edit one that was released.
- Never log a key, a token, a link, a message or a prompt.
- Comments say why, in plain English. The code says what.
- Tests sit next to the code, or in `tests/` for what crosses crates. `Store::memory()` rather than a mock.

## Interface

- **Words.** Short sentences, everyday verbs. A button names its effect and keeps the same word up to the toast. No em
  dash, no strings of middle dots, no capitals for labels, no marketing tone. The polite form in languages that have one.
- **No sentence in a component**: `useT('chat')` and a key in `web/messages/en`. English is the source.
- **Look.** White page, `bg-side` for the bar, `border-line` for rules, `text-ink`, then `text-soft`, and `text-faint` at
  the lightest for icons and placeholders. One blue, for action and selection. Lines and flat areas: no cards with
  shadows, no gradients, no decorative badges.
- **Solid colours only**: `bg-hover`, never `bg-black/5` or `text-x/60`. Opacities add up and leave stains.
- **Type.** Exact weights (`font-[550]`, `font-semibold`). Interface 14 px, page 16 px, messages 15 px.
- **Icons.** `@phosphor-icons/react`, names ending in `Icon`. `weight="fill"` for objects and navigation, `weight="bold"`
  for action glyphs (plus, cross, chevrons, arrows). Sizes 14, 16, 18, and 12 for small chevrons, crosses and ticks.
- **Never `window.confirm`, `alert` or `prompt`**: `ConfirmDialog`, `Dialog`, `toast`.
- **Every control does something.** One that waits shows `loading`. One that is unavailable says why.
- **States.** Loading is a `Skeleton` with the exact shape of the content, never a page spinner. Empty is `Empty`, with the
  action to begin. An error is the sentence of the API and a way to try again.
- **Motion.** One leading movement, 0.14 to 0.28 s, curve `[0.22, 0.8, 0.24, 1]`, the rest in fades. No flying `layoutId`,
  no bounce.
- **Keyboard and phone.** Everything can be reached, `Esc` closes, the focus comes back. Usable at 390 px.

## Before you finish

1. `just lint` and `just test` pass.
2. If you changed `agora-types`, run `just types`.
3. If a flag, a variable, a route or a behaviour changed, so did the page of `docs/` that mentions it.
4. If people will notice, `CHANGELOG.md` says it.
5. Commits follow Conventional Commits, in English: `feat:`, `fix:`, `refactor:`. One subject each.
