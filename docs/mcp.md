# Agora from Claude Code and other tools

Agora is also an MCP server. From your terminal or your editor, an assistant can ask a question, wait for the debate and
bring you the answer.

## Connect

While Agora runs:

```sh
claude mcp add --scope user --transport http agora http://localhost:3400/api/mcp
```

On your own computer there is no key: Agora only answers the machine it runs on. Where people [sign in](configuration.md#accounts),
create yours in the settings and send it with each request:

```sh
claude mcp add --scope user --transport http agora https://agora.example.com/api/mcp --header "X-Agora-Key: agora_…"
```

What comes with your key is done in your name, with your rights. It only opens this MCP server, not the rest of the app. Agora
shows it once and keeps only its digest. A new one replaces the one before, and a new password ends it.

When `claude mcp list` fails to connect, the end of its line says why: a key that is missing or refused, for instance.

If a proxy asks something of a program too, a service token for Cloudflare Access for instance, add it with a second `--header`.

Any other client that speaks MCP over HTTP works with the same address. Agora answers one JSON-RPC request per `POST`, with JSON; it
opens no session and no stream.

## Then ask

> I hesitate between a heat pump and a pellet stove. Have it debated in Agora with what you know of my house, then tell me
> what comes out of it.

> Add to question 12 that the landlord said no, and run the debate again.

> I take the first option. Write it down.

## Tools

| Tool | What it does |
| --- | --- |
| `ask` | Creates a question, with its context, and starts its debate |
| `wait_for_result` | Waits up to 50 seconds for the debate to end, then returns the question. Called again until it is over |
| `read_question` | Returns a question in Markdown: decision, answer, what the debate changed, options, every round, and who did what |
| `list_questions` | Lists the questions, searches them, or lists the deleted ones |
| `run_again` | Starts another debate with a new fact or an objection. With one model named, it answers alone |
| `decide` | Writes down what you decided: the number of an option, or your words |
| `stop_debate` | Stops a debate. What was said stays |
| `delete_question`, `restore_question` | Takes a question out of the list, or brings it back. Nothing here erases one for good |

A question goes by its number: `12` or `#12`.

An assistant that starts a debate uses your plans or your credit. Agora tells it to do so only when you ask, and never to
decide for you. That is an instruction to a model, not a lock: keep the confirmation of your client on for the tools that
write. Agora marks as destructive those that take something away: `decide`, `stop_debate` and `delete_question`.
