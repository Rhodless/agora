# Agora from Claude Code and other tools

Agora is also an MCP server. From your editor or your terminal, an assistant can write down a problem, add a solution,
start a debate, wait for its consensus and bring it back to you.

## Connect

In Settings, MCP, connect a tool: Agora creates its key, shows it once and gives you what to paste.

You can also create it from the command line of the server. The key is alone on the standard output, so for Claude Code
one command does everything:

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp \
  --header "Authorization: Bearer $(~/.local/bin/agora token 'Claude Code')"
```

With the container, the last part is `$(docker compose exec -T agora agora token 'Claude Code')`.

`agora token` makes a key for the owner of the workspace. For someone else, add `--user ada@example.com`.

Any other client works if it speaks MCP over HTTP and lets you set a header:

- address: `http://localhost:3400/api/mcp`, or your public address followed by `/api/mcp`
- header: `Authorization: Bearer agora_…`

Agora answers one JSON-RPC request per `POST` with JSON. It opens no session and no stream.

## Then ask

> Write down in Agora that our invoices go out two days late, with what we found today.

> Start a debate on problem 12 and give me the consensus.

> What did we decide about the pricing page, and who voted against?

## Tools

| Tool | What it does |
| --- | --- |
| `list_problems` | Lists problems, all of them, those with one status, or the archived ones |
| `read_problem` | Returns the page, the solutions and their votes, the decision, the latest messages |
| `search` | Searches problems with their decision, solutions, messages and the consensus of debates |
| `create_problem` | Creates a problem, with its text and first solutions |
| `update_problem` | Changes properties, decision or text. The text is added at the end unless `text_mode` is `replace` |
| `add_solution` | Adds a solution, with its pros, cons and compromise |
| `update_solution` | Changes a solution. `chosen` marks the problem as decided |
| `vote` | Votes in your name, or takes your vote back |
| `send_message` | Writes in the conversation. `@Name` asks one agent, `@Agents` starts a debate |
| `read_conversation` | Returns the latest messages, or a thread with the answer or the debate its message started. With `wait`, waits up to 50 seconds for the agents |
| `adopt_proposal` | Adds a proposal of the consensus to the page |
| `archive_problem`, `restore_problem` | Takes a problem out of the lists and stops its agents, or brings it back |
| `delete_solution`, `delete_message` | Deletes for good, with the same rights as in the app |
| `stop_agents` | Stops the answers, debates and pages being written on a problem |

A problem goes by its number: `12` or `#12`. There is no way to erase one: deleting archives it. An archived problem is in
neither the usual list nor the search. It can still be read by its number, and changes again only once it is restored.

A status or a priority goes by the name your workspace gave it, in any case and with or without its accents: `to decide`
is `To decide`. A name that does not exist is answered with the ones that do.

A debate lasts longer than one call may. `send_message` returns at once and says what to call next;
`read_conversation` with `wait` is then called again for as long as it answers `"busy": true`.

## What a key can do

A key acts as the person who made it: messages and votes carry their name. It opens `/api/mcp` and nothing else. No tool
reads or changes settings, members, providers or other keys.

An assistant with a key can start debates, which use your quota or your credit. Agora tells it to do so, to vote and to
remove things only when you ask. That is an instruction to a model, not a lock: keep the confirmation of your client on
for the tools that write. Agora marks as destructive the ones that replace what is there without a history to go back to
(`update_problem`, `update_solution`, `vote`) and the ones that take something away (`archive_problem`, `delete_solution`,
`delete_message`, `stop_agents`).

Delete a key in Settings, MCP. It stops working at once. A person can have 20.

## When it does not work

- **"This key is missing or was deleted."** The header is absent or the key was deleted. Create another one in Settings, MCP.
- **"Agora does not answer to this address" or "This request came from an address Agora does not know".** You reach the
  server by a name it does not know. See [`--public-url` and `--allowed-host`](configuration.md#which-names-the-server-answers-to).
