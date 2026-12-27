# Debates

Ask one model a hard question and you get one confident answer. Ask several, make each of them attack the others, and
you see where the answer holds and where it does not. That is all a debate is.

## Who answers

Mention agents in a message, in the conversation of a problem or in a thread.

| You write | What happens |
| --- | --- |
| `@Claude` | One agent answers, where you wrote. |
| `@Claude @Codex` | Those two debate. |
| `@Agents` | Every agent that is available debates. The others are listed on the card, with the reason. |

An agent you name is always called, even if its provider did not answer the last time it was checked. An agent that is
turned off is not, and the conversation says so.

When `@Agents` finds a single agent available, it answers alone.

![The thread of a debate, second round: GPT and Muse attack the other positions](images/debate-thread.png)

*Second round of a real debate between three models. The question is an example.*

## The rounds

A debate has three rounds unless you change it, from 1 to 6, in Settings, Debates.

1. **Position.** Every agent answers at the same time. None of them sees the others, so none of them is influenced. Each
   one decides in its first sentence, gives its strongest argument, and names the main risk of its own position.
2. **Critique.** Each agent reads the others and attacks the strongest argument it finds, by name. Agreement is forbidden
   in this round. With more than three rounds, the middle ones are all critiques.
3. **Convergence.** Always the last round. Each agent gives its final position, what it gives up and which argument
   changed its mind, what it still refuses, and what it thinks of each solution still standing.

With a single round there is only the position. With two, there is no critique.

Agents are asked for 120 words per turn. People do not read debates that are longer than the problem.

You can write in the thread while the debate runs: the next round reads it and answers you. After the last round starts,
only the consensus takes it into account. To get an answer at any time, mention an agent.

Agents write in the language of the request, or in the one it asks for, and so does the consensus. The language of the
workspace only settles the doubt.

## The consensus

A clerk then reads the whole debate and writes:

- the **outcome**: `agreement` when the final answers lead to the same decision, even if arguments or details changed on
  the way, `compromise` when an agent gave up its own answer for another, `disagreement` otherwise;
- the answer in one sentence, and a short text;
- up to three **disagreements** that remain, with the name of who holds them;
- one to three **proposals**, each with its pros, its cons, what had to be given up, and the vote of every agent.

The clerk is one of the agents. Choose it in Settings, Debates, or leave it to the first one available. The one you choose
writes even when it took no part in the debate: its provider then receives the page, the conversation and every turn.

It is told to report, not to add its opinion, and never to invent an agreement. It is still a model: when a decision
matters, open the thread and read the last round.

Agora checks the form of the consensus. Every agent that spoke must have a vote on every proposal, votes from anyone else
are dropped, and so is a proposal that everyone rejects. A clerk that gets it wrong is told why and tries once more. Then
another agent takes over, also for two tries. If nobody manages, the card shows the last position of each agent instead.

Agents you ask later, in the conversation or in the thread, read the outcome and its proposals.

## Nothing is decided for you

A proposal enters the page of the problem only when someone adds it. It then becomes a solution like any other, with the
votes of the agents next to those of the team. The agents sign it together: the clerk only wrote it down, and the votes
say who is for it.

An open problem goes to the debate stage while a debate runs, then to the decision stage if there is a consensus, or back
to the open stage if there is none. Only a person moves it to a decided status.

Your workspace names its statuses and says to which of these stages each one belongs. Agora takes the first status of the
stage. When a stage has no status, the problem stays where it is.

## When an agent fails

It says why in the thread, and the debate goes on without it. If only one agent is left, the rounds stop there and the
clerk reports what was said. If nobody speaks in the first round, the debate ends with an error.

You can try again: an answer that failed is written again in place, a debate that failed starts over with a new card. When
nobody could answer at all, a notice says why, and goes away once a new try gets an answer started.
Stop a debate from its card at any time. That stops every agent at work in it.

A restart of the server ends what was being written. The conversation says so, and you can try again.

When a provider refuses a question because the quota is reached or the key is no longer accepted, `@Agents` leaves its
agents out until the next check, or until one of them answers again.

## Limits

- 3 answers or debates at a time for one person.
- 24 agents at work at a time for the whole instance.
- Between 30 and 1800 seconds for one agent to answer. 300 unless you change it, for each agent.

## What it costs

A debate makes one call per agent per round, plus one for the consensus. Four agents and three rounds make 13 calls. Each
round sends the page, the conversation and the debate so far, so later rounds are longer to read than the first.

Agora does not count tokens or money. Your provider does: look there before you raise the number of rounds.

## Better debates

- **Write the page first.** Constraints, numbers, what you already tried. Agents know only what is in Agora: this page,
  its solutions and its conversation.
- **Fill in the workspace context**, in the settings: who you are, what you make, what never changes. It goes with every
  call, up to 8,000 characters.
- **Mix vendors.** Models from the same family tend to share their blind spots.
- **Give an agent a role.** "Defend the customer", "count the cost of running this for two years". Up to 4,000 characters
  for each agent.

The exact words sent to the models are in
[`crates/agora-agents/src/prompts.rs`](../crates/agora-agents/src/prompts.rs).
