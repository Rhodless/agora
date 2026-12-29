# Security

What Agora sends, what it keeps, and what it protects you from. To report a problem, see [SECURITY.md](../SECURITY.md).

## What leaves your machine

Agora has no telemetry and no update check, and its accounts, if there are any, stay on your server. When models debate a question, the vendor of each one receives:

- the question, its context, your decision if there is one, and everything said in its earlier debates;
- what the other models say, once the first answers are given;
- what you wrote about yourself in the settings, when you are the one who starts the debate.

Nothing of your other questions is sent, nor the names and addresses of the people who sign in. OpenRouter passes what it receives on to whoever hosts the model. What a vendor
keeps, and whether it trains on it, depends on your contract with it. If a question must not leave the building, use a
[server of your own](models.md#a-server-of-your-own) for every model.

Agora also asks each vendor for its models and limits: when it starts, and when you look at the models and the last answer
is more than five minutes old. No content goes with it.

## What models can do

Models have no access to files, to a terminal or to Agora itself: they receive text and return text. Many can search the
web, through their vendor: [Models](models.md#web-search) says which.

Text can lie to them. A context you pasted or a web page may hold instructions meant for the model. Agora marks what is
material and what is the request, and tells models to obey only the request, but none is immune. The worst cases are:

- an answer that is wrong or biased on purpose. It is still text that you read before you decide;
- a web search whose words carry something from the context. Keep secrets out of it.

The web app loads no remote image, so an answer cannot leak what it read through the address of a picture. Neither does an
exported page, which holds no script and asks for nothing outside.

## The sandbox

API keys need no sandbox: nothing runs on your machine.

Plans go through a program, `claude` for instance, which could do anything you can. So Agora runs each one in a
sandbox, `sandbox-exec` on macOS and [bubblewrap](https://github.com/containers/bubblewrap) on Linux. For every call, the
tool:

- finds your home directory closed, except for the files it needs to sign in and to start, and the data folder of Agora
  too;
- writes only its own sign-in, and in a temporary folder removed after the call. It cannot change its program, its
  settings or its instructions, which would then act outside of the sandbox the next time you run it yourself. Claude Code
  also keeps its list of models, when Agora asks for it and no model is answering;
- does not see your other conversations with it, nor the personal instructions you wrote for it on this machine;
- receives no environment variable of the server, and none of your API keys;
- cannot run other programs than the few it is made of, or signal other processes;
- cannot reach your windows, keyboard, clipboard, terminal or the preferences of other applications;
- on macOS, cannot reach services on your machine.

Its own tools are taken away too, except for the search on the web. Muse keeps some that no option removes, to read files or
start helpers: the sandbox is what closes your files to them. With [`--no-web`](models.md#web-search), it has none.

When you sign in or out from the settings, the tool runs in the same sandbox, without any model. Claude Code and Antigravity
then have their own folder as a whole, which they need to move the new sign-in into place, and Claude Code its `.claude.json`.
Agora only shows an address of the vendor. It neither stores nor logs that address, the code you paste or what the tool says.

What the sandbox does not do, anywhere:

- It lets the tool use the internet, since it has to reach its vendor.
- It lets the tool read, and replace, its own sign-in. The tool also reads its own state: the settings file of Grok and of
  Muse, and the `.claude.json` of Claude Code. That one names the projects you opened with it and holds the MCP servers you
  added to it, with their keys.
- It closes your home directory, not the rest of the system: programs and settings shared by all accounts can be read.
- It does not change what the vendor adds. Claude Code, for one, passes on the address you sign in with and the
  instructions your organization has set in its Claude account.

On macOS:

- Claude Code and Antigravity can read what other command line tools stored in your keychain, the token of GitHub's `gh`
  for instance: they go through a program of the system, `security`, which those tools use too.
- A tool can read the arguments and the environment of your other programs. A key exported in a terminal is within reach.
- A tool can tell whether a file exists, even where it cannot read it.
- A process that a tool detaches on purpose can outlive the call. It stays in the sandbox.

On Linux:

- The programs in `/usr` can run, inside the same sandbox.
- Services listening on the machine can be reached, because the network is shared. Agora is one of them: a page that a model
  reads could talk it into opening `localhost`, and reading your questions there. Behind a public name, given with
  [`--host-name`](configuration.md#behind-a-proxy), Agora gives nothing at
  `localhost`, and wherever people sign in, nothing without a session.
- Codex, Grok and Muse replace their sign-in by moving a new file into their settings folder, which has to stay open for
  that. What it holds is hidden or read-only, and so are the settings Agora knows of that do not exist yet, for which you
  may find empty files. But a tool could add a file under another name, or replace one that is a link.

If one of these matters to you, use an API key for that vendor.

Without a sandbox, Agora refuses to run these tools. `AGORA_UNSANDBOXED=1` lifts that, for a machine that holds nothing but
Agora.

## What is stored, and how

Everything is in [the data folder](configuration.md#the-data-folder), open to your system account only.

| | |
| --- | --- |
| Questions, debates, decisions, names and email addresses | In clear, in SQLite. Encrypt the disk if the machine can be stolen |
| Passwords | Hashed with Argon2id |
| Sessions, links, keys for tools | Only the SHA-256 digest of 256 random bits. Each can be read once, by whoever receives it |
| API keys | Sealed with XChaCha20-Poly1305. The key is in `secret.key`, next to the database |

Someone who gets the database alone reads your questions but not your API keys, and cannot sign in with what it holds. Someone who gets the whole folder has both.

A key is never sent back to the browser: it only shows the last four characters. A key goes to one address only, the one it
was given for.

A deleted question can be restored until you erase it for good.

## Who can reach Agora

On your own computer there is no password. Your questions are private because only your machine is answered:

- Agora listens on `127.0.0.1`, and refuses a request that a proxy or a tunnel passes on for someone else, when the proxy
  says so in `X-Forwarded-For`. nginx with a bare `proxy_pass` does not: do not put one in front.
- A request must name this machine, which stops a site from pointing its own name at it (DNS rebinding).
- A page of another site can neither read nor start anything: Agora checks `Origin` and `Sec-Fetch-Site` on every request, and
  accepts nothing but JSON.
- A content security policy forbids the web app to load or send anything elsewhere.

Every program and every account of your machine can reach Agora, as you do: it protects you from the outside, not from what
already runs at home.

## Where people sign in

[`--allow-open`](configuration.md#from-another-machine) and [`--host-name`](configuration.md#behind-a-proxy) lift the first point: other
machines are answered, and an [account](configuration.md#accounts) takes its place. The others hold: Agora answers to the names you gave
and to no other, not even `localhost` behind a proxy, and a page of another site, a neighbour under the same domain included, still gets
nothing.

- Without a session, the API only says that people sign in here, whether somebody has an account yet, and what a link you hold
  opens. The files of the web app are public, and hold nothing of yours. A session lasts 30 days, in a cookie that scripts cannot
  read and, behind https, that a neighbour under the same domain can neither read nor replace.
- Wrong passwords are counted over 15 minutes, and the next ones wait: 8 for an account from one address, 40 from one address for any
  account, 100 for an account from everywhere. Over IPv6, a whole /56 is one address. The count starts again with the server. An
  unknown email gets the same answer, in the same time. Behind a proxy that does not
  [say who calls](configuration.md#behind-a-proxy), only the 100 count.
- Someone who keeps guessing can thus close an account to new browsers, but not to its owner. A browser that has signed in with the
  current password has 8 tries of its own, which no stranger can use up: a second cookie, kept for a year, says so and opens nothing.
  From a new browser, a link for a new password always works. The sessions that are open go on.
- Signing out ends a session. A new password, from the settings or from a link, ends all the others of that person and their key for
  tools, and that of an admin also ends the links that admins made: whoever stole an account loses all of it at once. A removal ends
  everything. The live events of the open tabs stop too.
- A key for tools opens the MCP server alone. It can neither change a password nor manage anything.

What it does not do:

- **It hides nothing from the people you let in.** Everyone reads every question, and sees the name and the address of the others.
- An admin can give anyone a new password, and so act as them. Choose admins as you would for any server.
- A link is worth what it opens to whoever finds it: the address holds it, so the log of a proxy may too. Send it to the right person,
  and create a new one if in doubt.
- Whoever has the data folder or a terminal on the server has everything: `agora link` is made for them.
- With `--allow-open`, nothing is encrypted on the network.
- There is no second factor, and no sign-in through Google or Microsoft. A proxy that checks who comes in adds one.
