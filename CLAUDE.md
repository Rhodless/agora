# Agora

You ask a hard question. AI models from rival companies answer without seeing each other, object to each other's answers and
give up what does not hold. You read where they ended up, and you decide. It runs on your own machine for you alone, or on a
server for a team, with the plans you already pay for or with API keys. One Rust binary serves the API, the live events, an
MCP server and the web app.

Three words, and no others: a **question**, its **debates**, your **decision**. An option is a line of a result, not an
object. Agora stays small: what is not needed to ask, watch, read and decide does not go in.

This file is for everyone who changes the code, people and coding agents. [docs/architecture.md](docs/architecture.md)
explains why things are the way they are; this says where they are and what to respect.

## Commands

| | |
| --- | --- |
| `just dev` | Server on 3402, web app on http://localhost:3401, both reload. Its data is in `data/dev`, not with your own questions |
| `just test` | Every test |
| `just fmt` | Formats everything, Rust and web |
| `just lint` | Format, clippy, dependencies, Biome, TypeScript, translations. What CI checks |
| `just types` | Rewrites `web/src/lib/types.gen.ts` from the Rust types |
| `just build` | The release binary |
| `cargo test -p agora-store decision` | One crate, one filter: the fast loop |

## Map

| Where | What |
| --- | --- |
| `crates/agora-types/src/lib.rs` | The contract between the server and the web app. Everything that crosses HTTP |
| `crates/agora-store/src/` | Database and rules of the data, one file per area. `schema.sql`; `db.rs` for transactions, events, migrations |
| `crates/agora-agents/src/engine.rs` | Who takes part in a debate, and how many run at once. `live.rs`: a model writes its turn under the eyes of the person |
| `crates/agora-agents/src/debate.rs` | The rounds, then the result. `prompts.rs` holds every word sent to a model; `headers.rs` and `result.rs` read what comes back |
| `crates/agora-agents/src/providers.rs` | The plans and keys that reach models, and whether they answer |
| `crates/agora-agents/src/sign_in.rs` | Signing in to a plan, step by step. `cli/login.rs` reads what the tool says |
| `crates/agora-agents/src/cli/` | Plans: one file per vendor's tool, `sandbox.rs` around them, `process.rs` to run them |
| `crates/agora-agents/src/api/` | API keys: one file per format |
| `crates/agora-store/src/people.rs` | Accounts, sessions, links and keys. `accounts.sql` for their tables |
| `crates/agora-server/src/guard.rs` | Who may call: this machine or its public name, Agora's own pages and, where people sign in, who may do what |
| `crates/agora-server/src/caller.rs` | The person behind a request. `password.rs` for what is secret, `throttle.rs` against guesses |
| `crates/agora-server/src/routes/` | HTTP routes, one file per area |
| `crates/agora-server/src/mcp.rs` | The MCP server and its tools |
| `crates/agora-server/src/export.rs` | A question as one page, or as Markdown. MCP answers with it too |
| `crates/agora-server/src/main.rs` | The `agora` command and its options |
| `web/src/lib/client/api.ts` | Every read and write of the web app, the cache, the live events |
| `web/src/lib/storage.ts` | What the browser keeps, with the list of its keys. Nothing else touches `sessionStorage` |
| `web/src/lib/i18n.tsx`, `web/messages/` | Words and dates, by language |
| `web/src/components/auth.tsx` | What shows before the app where people sign in: signing in, the first account, the links |
| `web/src/lib/people.ts` | The initials and the colour of someone |
| `web/src/components/chat/` | A question as a conversation: the card of a debate, its exchanges beside it, the composer |
| `web/src/components/ui/` | The kit: `controls`, `picker`, `overlay`, `display`, `toast` |

## How it behaves

- **A debate**: first answers without seeing the others, objections, final answers, then one of the models writes the result. One
  model asked alone gives an `answer`, without a result.
- **What a model says is checked against the turns.** A quote is kept only if its words are there. What the debate changed is
  computed, not written by a model.
- A model that fails says so at its place, and the debate goes on without it.
- Only the person decides, and nobody sets the state of a question: it is computed from its debates and its decision.
- Deleting can be undone, until someone erases for good.
- Models see what they are given: no files, no shell. Every vendor's tool runs through `cli/sandbox.rs`.
- The server only answers its own machine, and nobody signs in. With `--allow-open`, or a `--host-name` that is not this
  machine, others are answered and everybody signs in. `App::has_accounts` is the only place that decides.
- Signing in to Agora is about **people**, and signing in to a plan about **providers**: `sign_in.rs`, `SignIn` and `signed_out`
  as a `ProviderState` are the second one.
- Lists of models and thinking levels come from the tool or the API, never from our code.

## Rust

- Small functions, plain types, no `unsafe`. No trait with a single implementation, no option nobody asked for, no code
  for later. Standard library first, then the dependencies already there; a new one needs a reason in the pull request.
- No `unwrap` or `expect` outside tests, except for an invariant that a comment names.
- An error people can meet is a code (`Error::invalid("title_too_long").with("max", 200)`) with its sentence in
  `web/messages/en/errors.json`: what happened, then what to do. Technical detail goes to the log.
- Every route is behind `guard`. A new way in goes through it too. A new route is for admins until `needs` names it.
- What a person does carries their id, `by`, from the `Caller` of the route down to the store. `None` where nobody signs in.
- Writes go through `Store`, in one transaction. Events are sent after the commit, never inside it.
- Migrations are only ever appended to `MIGRATIONS` in `db.rs`. Never edit one that was released.
- Never log a key, a password, a link, a cookie, a question, an answer or a prompt.
- Comments say why, in plain English. The code says what.
- Tests sit next to the code, or in `tests/` for what crosses crates. `Store::memory()` rather than a mock.

## Interface

- **Words.** Short sentences, everyday verbs. A button names its effect and keeps the same word up to the toast. No em
  dash, no strings of middle dots, no capitals for labels, no marketing tone. The polite form in languages that have one.
- **No sentence in a component**: `useT('chat')` and a key in `web/messages/en`. English is the source.
- **Look.** The side of Notion, the conversation of Slack. White page, `bg-side` for the bar, `border-line` for rules, `text-ink`, then `text-soft`, and `text-faint` at
  the lightest for icons and placeholders. One blue, for action and selection. Lines and flat areas: no cards with
  shadows, no gradients, no decorative badges.
- **Solid colours only**: `bg-hover`, never `bg-black/5` or `text-x/60`. Opacities add up and leave stains.
- **Type.** Exact weights (`font-[550]`, `font-semibold`). Interface 14 px, messages 15 px, the title of a page 26 px and nothing larger.
- **Icons.** `@phosphor-icons/react`, names ending in `Icon`. `weight="fill"` for objects and navigation, `weight="bold"`
  for action glyphs (plus, cross, chevrons, arrows). Sizes 14, 16, 18, and 12 for small chevrons, crosses and ticks.
- **Never `window.confirm`, `alert` or `prompt`**: `ConfirmDialog`, `Dialog`, `toast`.
- **Nothing drawn by the browser**: no `<select>`, `<datalist>`, checkbox or `title` tooltip. `Picker`, `Popover`, `Tip`.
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
