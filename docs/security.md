# Security

What Agora sends, what it keeps, and what it protects you from. To report a problem, see [SECURITY.md](../SECURITY.md).

## What leaves your machine

Agora has no account of its own, no telemetry and no update check. It talks to the outside in two cases:

**An agent answers.** The vendor of its model receives:

- the page of the problem, its properties, its solutions and votes, its decision;
- the recent conversation, the thread the question was asked in, and the debate so far;
- the workspace context, and the role of the agent;
- the names of the active people of the workspace and of the other agents.

Never sent: email addresses of accounts, passwords, other problems. Text that people type goes as they typed it.

This happens when someone mentions an agent, and only then. In a debate, each vendor also receives what the agents of the
others wrote. What a vendor keeps, and whether it trains on it, depends on your contract with it. If a problem must not
leave the building, use a [server of your own](models.md#a-server-of-your-own) for every agent.

**An email goes out**, through the mail server you set.

Agora also asks each provider for its models and limits: when it starts, and when someone looks at the agents or the
providers and the last answer is more than five minutes old. No content goes with it.

## What agents can do

Agents have no access to files, to a terminal or to Agora itself: they receive text and return text. Many can search the
web, through their vendor: [Models](models.md#web-search) says which.

Text can lie to them. A page, a message or a web page may hold instructions meant for the model. Agora marks what is
material and what is the request, and tells agents to obey only the request, but no model is immune. The worst cases are:

- an answer that is wrong or biased on purpose. It is still text that people read before anything is decided;
- a web search whose words carry something from the page. Keep secrets out of problems.

The web app loads no remote image, so an answer cannot leak what it read through the address of a picture.

## The sandbox

API keys need no sandbox: nothing runs on your machine.

Subscriptions go through a program, `claude` for instance, which could do anything you can. So Agora runs each one in a
sandbox, `sandbox-exec` on macOS and [bubblewrap](https://github.com/containers/bubblewrap) on Linux. For every call, the
tool:

- finds your home directory closed, except for the files it needs to sign in, and the data folder of Agora too;
- writes only there and in a temporary folder, removed after the call;
- does not see your other conversations with it, nor your personal instructions for it;
- receives no environment variable of the server, and none of your API keys;
- cannot run other programs than the few it is made of, control other applications or signal other processes;
- cannot reach services on your machine.

It is told not to use its own tools either. The sandbox is there for the day it does it anyway.

On Linux, two of these are weaker: the programs in `/usr` can run, inside the same sandbox, and services listening on the
machine can be reached, because the network is shared.

What the sandbox does not do: it lets the tool use the internet, since it has to reach its vendor, and it lets the tool
read its own credentials.

Without a sandbox, Agora refuses to run these tools. `AGORA_UNSANDBOXED=1` lifts that, for a machine or a container that
holds nothing but Agora.

## What is stored, and how

Everything is in [the data folder](configuration.md#the-data-folder), open to your system account only.

| | |
| --- | --- |
| Problems, messages, debates | In clear, in SQLite. Encrypt the disk if the machine can be stolen |
| API keys, mail password | Sealed with XChaCha20-Poly1305. The key is in `secret.key`, next to the database |
| Passwords | Argon2id |
| Sessions, links, sign-in codes, MCP keys | Only a SHA-256 digest |

Someone who gets the database alone reads your problems but not your API keys. Someone who gets the whole folder has both.

A key is never sent back to the browser: it only shows the last four characters.

## People

- Without sign-in, whoever reaches the server is the owner. It therefore only answers on its own machine, unless you pass
  `--allow-open`.
- A password has at least 10 characters. A session lasts 30 days. Changing a password closes the other sessions.
- Eight wrong tries for an account, or forty from one address, and Agora waits: tries are counted over fifteen minutes.
- An invitation works once, for 7 days. A code sent by email works for 10 minutes.
- The same answer comes back whether an address has an account or not.
- Everyone in the workspace sees every problem. Admins also manage people, models, agents and settings.

## The browser

- A request must name a host the server knows, which stops DNS rebinding.
- A write must come from Agora's own pages.
- The session cookie is out of reach of scripts, not sent with writes from other sites, and marked `Secure` over HTTPS.
- A content security policy forbids loading or sending anything outside the server.

HTTPS is up to your [reverse proxy](self-hosting.md#open-it-to-your-team).
