# Reporting a security problem

Please do not open a public issue. Use **Report a vulnerability** in the Security tab of this repository: only the
maintainers see it.

Tell us what an attacker gains, how to reproduce it, and the version (`agora --version`). A few lines are enough. If you
used a tool or a model to find it, check it on a real instance first.

We will confirm that we received it, tell you what we think of it, and credit you when the fix is out unless you prefer
otherwise. This is a project run by volunteers, so we make no promise on dates; we do treat these reports before anything
else.

Fixes go in the latest version. Older ones are not maintained.

## What counts

Anything that breaks a promise of the [security page](docs/security.md). For example:

- a command line tool that gets out of its sandbox, or reads a conversation or a file it should not see;
- a way to read or change a workspace without being signed in, or to become an admin;
- a site that acts on Agora through the browser of someone signed in;
- an API key, a password or a session that leaks, in a log for instance;
- text written by a person or a model that runs as code in the web app.

## What does not

- A model that is talked into a wrong answer, or into searching the web for something: the limits are described in
  [What agents can do](docs/security.md#what-agents-can-do). A model that is talked into leaving its sandbox does count.
- What an admin, or someone with access to the data folder, can do by design.
- An instance opened to the network with `--allow-open`, or run with `AGORA_UNSANDBOXED=1`.
