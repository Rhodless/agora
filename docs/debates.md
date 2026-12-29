# Debates

Ask one model a hard question and you get one confident answer. Ask several and have each object to another, and you see
where the answer holds and where it does not. That is all a debate is. It does not make the answer right.

## The rounds

A debate has three rounds. You can choose from two to five in the settings.

1. **First answers.** Every model answers at the same time, without seeing the others. It takes a position in one sentence,
   gives the reason that decides it and the strongest objection to it.
2. **Objections.** Each model gets one rival, so that every answer is attacked once. It quotes the sentence that would do
   the most harm if it were wrong, and says why it breaks. If the answer stands, it says that. With more rounds, the middle
   ones are all objections, and the rivals change.
3. **Final answers.** Each model says what it still defends, what it gives up, and whose objection did it. It is told not to
   move to please anyone.

With two rounds there are no objections: each model reads the others, then gives its final answer. Texts are short on
purpose, 40 to 80 words each.

## Their answer

One of the models then writes the result: the answer in one sentence, why, two to four options with who is for, not sure or
against and the reason, what they still disagree on, and what to check before acting. It is told to report, not to add its
opinion. If it cannot be read, it tries once more, then another model takes over.

Two things are not left to it:

- **What the debate changed** is read from what each model said, first and last.
- **A quote** is kept only if its words are really in what the other model wrote.

The page never says that the models agree when one of them is not for the first option.

## Decide, or run again

Nothing is decided for you. Choose an option or write your own words; you can change your mind.

To go further, add a fact or an objection: the models start again from everything you added so far and everything that was
said, and say what it changes. You can also ask a single model, which answers alone.

## When something goes wrong

- A model that fails says why at its place, and the debate goes on without it. With a single one left, the rounds stop
  there and the result reports what was said. If only one could give a first answer, there is no debate: its answer is kept.
- The last one to answer in a round has two minutes once all the others are done. Then the debate goes on without it, unless
  there would be no debate left.
- Stop a debate at any time. What was said stays.
- If Agora stops during a debate, what was said is kept, and the question says so.

## What it costs

One call per model per round, and one for the result: three models and three rounds make 10 calls, in one to three minutes.
At most three debates run at once, and one per question. A model has ten minutes at most for a turn.

Agora does not count tokens or money. Your vendor does.

## Better debates

- **Give the facts.** Numbers, constraints, what you already tried. The models know nothing but what you write, and what they
  find on the web.
- **Say who you are** in the settings, once: it goes with every question.
- **Mix vendors.**

The exact words sent to the models are in [`prompts.rs`](../crates/agora-agents/src/prompts.rs).
