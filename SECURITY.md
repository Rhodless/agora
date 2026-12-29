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
- another machine that reads or changes something in Agora, or someone without an account where people sign in;
- someone who signed in and does what only admins may, acts in the name of another, or is still in after being removed;
- a site that reads Agora or acts on it through your browser;
- an API key, a password, a link or a session that leaks, in a log for instance;
- text written by a person or a model that runs as code in the web app.

## What does not

- A model that is talked into a wrong answer, or into searching the web for something: the limits are described in
  [What models can do](docs/security.md#what-models-can-do). A model that is talked into leaving its sandbox does count.
- What someone with access to your account or to the data folder can do.
- What people who signed in read: everyone sees every question. An admin who gives someone a new password.
- A password read on a network without https: `--allow-open`, or a port that others than the proxy reach.
- An instance run with `AGORA_UNSANDBOXED=1`.
