# Security

What Agora sends, what it keeps, and what it protects you from. To report a problem, see [SECURITY.md](../SECURITY.md).

## What leaves your machine

Agora has no account of its own, no telemetry and no update check. It talks to the outside in three cases:

**An agent answers.** The vendor of its model receives:

- the page of the problem, its properties, its solutions and votes, its decision;
- the recent conversation, the thread the question was asked in, and the debate so far;
- the workspace context, and the role of the agent;
- the names of the active people of the workspace and of the other agents.

Never sent: email addresses and pictures of accounts, passwords, the content of other problems. Text that people type goes
as they typed it.

This happens when someone mentions an agent. In a debate, each vendor also receives what the agents of the
others wrote, and the agent chosen in Settings, Debates to write the consensus receives all of it even if nobody mentioned
it. OpenRouter passes what it receives on to whoever hosts the model. What a vendor keeps, and whether it trains on it,
depends on your contract with it. If a problem must not leave the building, use a
[server of your own](models.md#a-server-of-your-own) for every agent.

**An agent writes a page.** The vendor receives the same, with what the person asked for and the titles, numbers and tags
of the other problems of the workspace: that is how the agent notices that one is about the same subject.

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

- finds your home directory closed, except for the files it needs to sign in and to start, and the data folder of Agora
  too;
- writes only its own sign-in, and in a temporary folder removed after the call. It cannot change its program, its
  settings or its instructions, which would then act outside of the sandbox the next time you run it yourself;
- does not see your other conversations with it, nor the personal instructions you wrote for it on this machine;
- receives no environment variable of the server, and none of your API keys;
- cannot run other programs than the few it is made of, or signal other processes;
- cannot reach your windows, keyboard, clipboard, terminal or the preferences of other applications;
- cannot reach services on your machine.

It is told not to use its own tools either. The sandbox is there for the day it does it anyway.

What the sandbox does not do, anywhere:

- It lets the tool use the internet, since it has to reach its vendor.
- It lets the tool read, and replace, its own sign-in. The tool also reads its own state: the settings file of Grok and of
  Muse, and the `.claude.json` of Claude Code. That one names the projects you opened with it and holds the MCP servers you
  added to it, with their keys: the one of Agora too, if you [connected them](mcp.md).
- It closes your home directory, not the rest of the system: programs and settings shared by all accounts can be read.
- It does not change what the vendor adds. Claude Code, for one, passes on the address you sign in with and the
  instructions your organization has set in its Claude account.

On macOS:

- Claude Code and Gemini CLI can read what other command line tools stored in your keychain, the token of GitHub's `gh`
  for instance: they go through a program of the system, `security`, which those tools use too.
- A tool can read the arguments and the environment of your other programs. A key exported in a terminal is within reach.
- A tool can tell whether a file exists, even where it cannot read it.
- A process that a tool detaches on purpose can outlive the call. It stays in the sandbox.

On Linux:

- The programs in `/usr` can run, inside the same sandbox.
- Services listening on the machine can be reached, because the network is shared.
- Codex, Grok and Muse replace their sign-in by moving a new file into their settings folder, which has to stay open for
  that. What it holds is hidden or read-only, and so are the settings Agora knows of that do not exist yet, for which you
  may find empty files. But a tool could add a file under another name, or replace one that is a link.

If one of these matters to you, use an API key for that vendor.

Without a sandbox, Agora refuses to run these tools. `AGORA_UNSANDBOXED=1` lifts that, for a machine or a container that
holds nothing but Agora.

## What is stored, and how

Everything is in [the data folder](configuration.md#the-data-folder), open to your system account only.

| | |
| --- | --- |
| Problems, messages, debates | In clear, in SQLite. Encrypt the disk if the machine can be stolen |
| Pictures of people | In clear, in SQLite, cut to 256 pixels by the web app without the place or the camera a photo names. Only people who are signed in can see them |
| API keys, mail password | Sealed with XChaCha20-Poly1305. The key is in `secret.key`, next to the database |
| Passwords | Argon2id |
| Sessions, links, sign-in codes, MCP keys | Only a SHA-256 digest |

Someone who gets the database alone reads your problems but not your API keys. Someone who gets the whole folder has both.

A key is never sent back to the browser: it only shows the last four characters.

## People

- Without sign-in, whoever reaches the server is the owner. It therefore only answers on its own machine, unless you pass
  `--allow-open`. A request that a proxy or a tunnel passes on for someone else is refused too, when the proxy says so in
  `X-Forwarded-For`. nginx with a bare `proxy_pass` does not: always give `--public-url` when you put something in front.
- A password has at least 10 characters. A session lasts 30 days. Changing a password closes the other sessions.
- Someone who came in with a code has no password. They can choose one in Settings, My account, within an hour of signing
  in: after that, they sign in with a new code first, so a session left open is not enough to take the account.
- Wrong tries are counted over fifteen minutes. Agora then waits after eight passwords for an account from one address, a
  hundred for an account from everywhere, or forty tries of any kind from one address. Codes are shorter: eight tries for
  an account, wherever they come from. An IPv6 network (/64) counts as one address.
- An invitation works once, for 7 days. A code sent by email works for 10 minutes.
- The same answer comes back whether an address has an account or not.
- Everyone in the workspace sees every problem, archived ones included. Admins also manage people, models, agents and settings.
- Only the owner sets the mail server and turns sign-in off. Whoever runs the mail server reads the codes it carries, so
  they can sign in as anyone.

## The browser

- A request must name a host the server knows, which stops DNS rebinding.
- A write must come from Agora's own pages.
- The session cookie is out of reach of scripts, not sent with writes from other sites, and marked `Secure` over HTTPS.
- A content security policy forbids loading or sending anything outside the server.

HTTPS is up to your [reverse proxy](self-hosting.md#open-it-to-your-team).
