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
| `agora-agents` | The models and the sandbox, the prompts, the debate | HTTP |
| `agora-server` | Routes, MCP, the export, the embedded app, the `agora` command | SQL |

`agora-types` is the contract. `just types` writes `web/src/lib/types.gen.ts` from it and CI fails when the two differ, so
the web app cannot drift from the server.

## A write

1. `guard` checks that the request comes from this machine, or through its public name, and from Agora's own pages. Where people sign
   in, it finds who calls and refuses whoever may not: a route that its list does not name is for admins.
2. A handler in `routes/` calls one method of `Store`, which checks the rules and writes in a single transaction. The id of the
   person goes with it, `by`, from the route or the MCP call down to the row.
3. Once the transaction is committed, and never before, the store broadcasts an `Event`.
4. `GET /api/stream` pushes the event to every open tab as a server-sent event.

A request that was received is carried out to the end, even when the browser that sent it is gone: `guard` runs every handler
in a task of its own. Adding or changing a key is the exception: whoever cancels while it is being checked does not find it
saved afterwards.

A client that is too slow is told to read everything again, which is simpler than replaying what it missed.

There is one connection to the database, behind a mutex, on blocking threads. Queries take microseconds.

## A debate

1. `Engine::open` checks that someone can answer and that there is room, then creates the question and its debate.
2. `debate.rs` conducts the rounds. Each model of a round has a `turn`, created before it answers so that people see who is
   thinking. The last one to finish has two minutes, then the debate goes on without it.
3. The model's `Backend` streams its text. `headers.rs` takes the lines that open a turn (`CLAIM`, `AGAINST`, `DROPPED`)
   out of it. The engine sends the rest to the web app about thirty times a second, and saves it twice a second.
4. `result.rs` reads the result that a model wrote, and works out from the turns what the debate changed.

`Backend` hides where a model lives. It has two families behind it: `cli/`, for the vendors' tools, and `api/`, for HTTP. The
engine cannot tell them apart. `prompts.rs` holds every word sent to a model.

Work under way lives in memory. A restart loses it, and the store marks as cut the debates it finds open.

## Errors

An error is a `Note`: a code and its values. `web/messages/en/errors.json` holds the sentence for each code, for the web
app and for the server when it answers a program. What went wrong inside goes to the log and never to people.

## Choices worth knowing

- **Accounts only when others come in.** Alone on a computer, the machine is the account: a sign-in would protect nothing and annoy
  every day. Once another machine is answered, everybody signs in. The address decides, not an option that someone could forget.
- **Links instead of emails.** An invitation, a forgotten password and the first account are the same thing: a random address that opens
  one door for a while. No mail server to set up, and a terminal on the server is always a way back in.
- **Two kinds of people, no private question.** A team shares what it asks. Rights by question would be another product.
- **The state of a question is computed**, from its debates and its decision. Nobody sets it, and it cannot be wrong.
- **An option is a line of a result**, not an object that someone creates, edits or votes on.
- **Search without an index.** It reads everything, which is fast enough for one person or a team. An index would be one more thing to
  keep right.
- **Server-sent events, not WebSockets.** Traffic goes one way, and browsers reconnect by themselves.
- **Vendor tools, not their private APIs.** A plan is used through the program its vendor ships, never by imitating it.
