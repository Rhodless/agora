# Architecture

One process, one SQLite file, and a web app embedded in the binary.

```mermaid
flowchart LR
    browser[Web app] -- "HTTP + live events" --> server
    tool[Claude Code and others] -- MCP --> server
    subgraph process [agora]
        server[agora-server] --> agents[agora-agents]
        server --> store[agora-store]
        agents --> store
    end
    store --- db[(SQLite)]
    agents -- "sandbox" --> cli[Vendor tools]
    agents -- "HTTPS" --> api[Vendor APIs]
```

## The crates

| Crate | Holds | Does not know |
| --- | --- | --- |
| `agora-types` | Everything that crosses HTTP: structs, enums, events | anything else |
| `agora-store` | The database, the rules of the data, the live events | HTTP, models |
| `agora-agents` | Providers, the sandbox, prompts, debates | HTTP |
| `agora-server` | Routes, sign-in, MCP, mail, the embedded app, the `agora` command | SQL |

`agora-types` is the contract. `just types` writes `web/src/lib/types.gen.ts` from it and CI fails when the two differ, so
the web app cannot drift from the server.

## A write

1. A handler in `routes/` reads the body and asks for `Me` or `Admin`, which is what makes a route private.
2. It calls one method of `Store`. That method checks the rules and writes in a single transaction.
3. Once the transaction is committed, and never before, the store broadcasts an `Event`.
4. `GET /api/stream` pushes the event to every open tab as a server-sent event, and the web app reads again what changed.

A request that was received is carried out to the end, even when the browser that sent it is gone: `guard` in `app.rs` runs
every handler in a task of its own. Adding or changing a provider is the exception: whoever cancels while the key is being
checked does not find it saved afterwards.

A client that is too slow loses its place and is disconnected. It comes back and reads everything again, which is simpler
than replaying what it missed.

There is one connection to the database, behind a mutex, on blocking threads. Queries take microseconds. When that stops
being true, readers get a pool. Search already has a connection of its own: it reads every message, and nobody waits for
it.

## An answer

1. `Engine::dispatch` reads the mentions of a message and decides: nobody, one agent, or a debate.
2. It inserts a `pending` message at once, so people see that someone is thinking.
3. The agent's `Backend` streams its text. The engine sends the pieces to the web app about thirty times a second and
   saves them twice a second.
4. The message ends as `done`, `error` or `stopped`.

`Backend` hides where a model lives. It has two families behind it: `cli/`, for the vendors' tools, and `api/`, for
HTTP. The engine cannot tell them apart. `debate.rs` conducts the rounds, `prompts.rs` holds every word sent to a model,
`consensus.rs` reads what the clerk wrote.

A page an agent writes follows the same path: `draft.rs` conducts it, `draft/read.rs` tells the page from its header and
from the questions while it is being written, and `drafts.rs` in the store puts everything in place at once and remembers
what was there. Nothing a person wrote meanwhile is replaced.

Work under way lives in memory. A restart loses it, and the store marks as failed the answers that were cut.

## Errors

An error is a `Note`: a code and its values. `web/messages/en/errors.json` holds the sentence for each code, for the web
app in every language and for the server when it answers a program. What went wrong inside goes to the log and never to
people.

## The web app

A Next.js app exported as static files, with its own small router in `web/src/lib/router.tsx`. The server returns the same
page for every address outside `/api`. A release build embeds `web/out`; a debug build reads it from the disk.
Its texts are compressed with gzip in memory, the first time each is asked for, so no proxy needs to do it.

## Choices worth knowing

- **A status has a name and a kind.** The name, the color and the icon belong to the workspace. Rules only look at the kind,
  one of the five of `StatusKind`: no code compares a status with `decided`. A built-in one that nobody renamed has no
  name in the database, so everyone reads it in their language.
- **SQLite, not a server.** A team does not write fast enough to need more, and one file is easier to run, back up and
  move.
- **Search without an index.** FTS5, the one SQLite comes with, answers sooner but misses what people type: words of two
  characters, most of them in Chinese or Japanese, with one tokenizer, parts of words with the other.
- **Server-sent events, not WebSockets.** Traffic goes one way, it passes through every proxy, and browsers reconnect by
  themselves.
- **One process.** Throttling, live events and work under way are in memory. Running two servers on the same data is
  refused by a lock file.
- **Vendor tools, not their private APIs.** A subscription is used through the program its vendor ships, never
  by imitating it.
