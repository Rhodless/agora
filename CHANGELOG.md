# Changelog

What changes for people who run or use Agora. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/). Each release takes its notes from here.

## [Unreleased]

First public version.

### Added

- Problem pages with a description, a status, a priority, an owner and the solutions being compared, with votes.
- Statuses and priorities of your own: names, colors, icons and order. Each status belongs to a stage, and Agora moves
  problems from stage to stage during a debate and at the decision.
- An editor for the page: `/` for blocks, a handle in the margin to add, drag, turn into something else, duplicate or
  delete a block, shortcuts for the same, and markdown that becomes blocks when pasted. Two people can write in different
  paragraphs at once: both texts are kept.
- A conversation on every problem, with threads, mentions and notifications, live for everyone connected.
- Archived problems stay readable, page and conversation, and their author or an admin can restore them at any time.
- Agents that answer when mentioned. Mention several and they debate, round after round, then write a consensus.
  They write in the language of the question, even when the workspace is set to another one.
- Pages written by the agent of your choice from a sentence or two: title, text, priority, tags and first ideas of
  solutions, live for everyone. It asks up to three questions, improves the page with the answers, and can be undone.
- Models through an API key or through the command line tool of a subscription you already pay for, run in a sandbox.
- A picture for each person, framed in Settings, My account. It is made small in the browser, and leaves behind what a
  phone writes in a photo, such as the place.
- Personal instances without an account, and team instances that sign in with a company email address. People who came in
  with a code sent by email can choose a first password. Only the owner sets the mail server, which carries these codes.
- An MCP server, so that Claude Code and other tools can add problems and run debates.
- One binary for macOS and Linux, a container image, and an installer that verifies what it downloads.
