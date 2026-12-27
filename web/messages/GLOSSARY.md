# Glossary

The words Agora uses, and what each one means. One word per thing: pick a translation for each term, then use it in
every file. How to edit and check a language is in [docs/translating.md](../../docs/translating.md).

## Problems and decisions

| Term | Meaning | For translators |
| --- | --- | --- |
| **Problem** | A question the team has to settle. It has a page and a conversation | The central word. Not "issue", "ticket" or "topic" |
| **Page** | The written side of a problem: description, solutions, decision | |
| **Conversation** | The messages of a problem | "Chat" is only the short label of the layout switch, where there is little room |
| **Thread** | The replies to one message | Use the word people know from Slack in your language |
| **Solution** | One possible answer to a problem, on its page | |
| **Proposed solution** | A solution written by the agents at the end of a debate. It joins the page when a person adds it | The button says "Add to page" |
| **Pros**, **cons** | Arguments for and against a solution | Short column headings |
| **Compromise** | What people give up so that a solution works. Also an outcome of a debate and a label on a solution | One word for the three uses, neutral or positive. Never "compromised" |
| **Vote** | An opinion on a solution: *Approve*, *With reservations*, *Reject* | "With reservations" is a yes with conditions, not an abstention |
| **Decision** | What the team settles on, written by a person | Agents never decide. Do not write that they do |
| **Status** | Where a problem stands. Every workspace starts with *Open*, *Debating*, *To decide*, *Decided*, *Dropped*, then renames them or adds its own | They describe the problem. "Dropped" means given up, not deleted |
| **Stage** | One of the five groups of statuses, named like the statuses a workspace starts with. It tells Agora when to move a problem | A step in the life of a problem. Not "status" |
| **Priority** | How urgent a problem is: *Urgent*, *High*, *Medium*, *Low*, or what the workspace defines | |
| **Owner** | Of a problem: the person in charge of it. Of a workspace: the person who set it up, whose account only they can change | Use two words if your language needs them |
| **Archive** | Takes a problem out of the lists and the search. It can be restored | Not "delete" |

## Agents and debates

| Term | Meaning | For translators |
| --- | --- | --- |
| **Agent** | A model with a name, a reasoning level and, if you like, a role | Not "bot" or "assistant". An agent is "it", not a person |
| **@Agents** | Mentions every agent at once | Write it exactly like `agents` in `common.json`. Typed by hand, only `@Agents` is recognised, so keep "Agents" if you can |
| **Mention** | `@` and a name. It notifies a person, or asks an agent to answer | |
| **Role** | Of an agent: the instruction that shapes its part in debates. Of a member: *Admin* or *Member* | |
| **Reasoning** | How hard a model thinks before it answers, from *None* to *Ultra* | Not "effort", even though the keys say `effort` |
| **Debate** | Several agents answer the same question, criticize each other, then look for common ground | |
| **Round** | One turn in which every agent speaks | As in a negotiation, not a boxing match |
| **Position**, **critique**, **convergence** | The first round, the middle ones, the last one | "Critique" is about the argument, never about the agent |
| **Consensus** | The text that closes a debate, written by one agent | It exists even when the agents disagree |
| **Outcome** | What the consensus found: *Agreement*, *Compromise*, *Disagreement* | |
| **Left out** | Said of an agent that `@Agents` did not call because it cannot answer right now | Not "excluded": nobody chose it |

## Models

| Term | Meaning | For translators |
| --- | --- | --- |
| **Model** | The AI that writes an answer, such as Claude or GPT | Never translate the names of models |
| **Vendor** | The company that makes or sells models: Anthropic, OpenAI, Google | Keep it apart from "provider" |
| **Provider** | One way to reach models, set up in Agora: a subscription or a key | Two providers can come from the same vendor |
| **Subscription** | A plan someone already pays a vendor for, used through a command line tool | |
| **API key**, **key** | The secret that gives access to a vendor, or opens Agora to an MCP connection | |
| **Quota** | How much a plan allows over a period | Not "limit", which is for time and length |
| **Shared context** | What every agent should know about the team, sent with each question | Not the "context window" of a model |

## Workspace and access

| Term | Meaning | For translators |
| --- | --- | --- |
| **Agora** | The product, and the copy of it a team runs | Never translated |
| **Workspace** | The space of one team: its members, problems and settings | |
| **Computer that hosts Agora** | Where the server runs. Often not the one the reader is using | Not "this computer", unless they are the same |
| **Admin**, **member** | The two roles of people. An admin also manages members, sign-in, models and agents | |
| **Sign in**, **sign-in**, **sign out** | Verb, noun, and the way out | Not "log in". Leaves "connect" free for models and tools |
| **Work email** | The email people sign in with | A "company domain" is what follows the @ |
| **Invitation** | Lets one person join, by email or with a link that works once | |
| **MCP connection** | A program, such as Claude Code, that acts in Agora in someone's name with its own key. MCP is never translated | |

## Verbs that go in pairs

A button and the message that follows it use the same verb.

| Verb | When |
| --- | --- |
| **Delete** | It is gone: a message, a solution, an agent, an invitation, an MCP connection |
| **Remove** | It is taken off, and still exists elsewhere: a provider, a tag, a filter, a link |
| **Turn on**, **turn off** | An agent, an account, sign-in. Not "enable", "activate" or "disable" |
| **Try again** | After an error |
| **Run again** | For an answer or a debate that was stopped or did not finish |

## Style of the English

- Sentence case everywhere. Buttons drop the article: "Add agent", "Copy link".
- A failure to load is always "… could not be loaded".
- An error says what happened, then what to do.
- No exclamation mark, no em dash, no "please", no "oops".
- Settings are named by their path: "Settings, Agents".
