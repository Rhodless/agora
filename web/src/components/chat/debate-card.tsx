'use client';

import { CaretRightIcon, CheckCircleIcon, CheckIcon, MinusIcon, PlusIcon } from '@phosphor-icons/react';
import { type ComponentProps, type ReactNode, use, useEffect, useRef, useState } from 'react';
import { useLocale } from 'use-intl';
import { Button, HIT } from '@/components/ui/controls';
import { ActorAvatar, Pill } from '@/components/ui/display';
import { Popover, Tip } from '@/components/ui/overlay';
import { useAdoptProposal, useDirectory, useThread } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { TAG_CLASS, type TagColor, VOTE_COLOR } from '@/lib/colors';
import { noteText, useT, useWords } from '@/lib/i18n';
import type { AgentVote, Consensus, Debate, Message, Outcome, Proposal as ProposalData } from '@/lib/types';
import { Avatars, Dots, Elapsed, Notice, ReadOnly, Retry, Stop, useSmoothHeight } from './bits';
import { Markdown } from './markdown';
import { nbsp } from './serialize';

const OUTCOME_COLOR: Record<Outcome, TagColor> = { agreement: 'green', compromise: 'yellow', disagreement: 'red' };

const asActors = (ids: string[]) => ids.map((id) => ({ kind: 'agent' as const, id }));

/**
 * The debate seen from the conversation: its progress while it lasts, then the consensus and its solutions.
 * The exchanges themselves stay in the thread.
 */
export function DebateCard({
  m,
  inThread,
  newer,
  onThread,
}: {
  m: Message;
  inThread: boolean;
  newer?: string;
  onThread: (id: string | null) => void;
}) {
  const t = useT('chat');
  const d = m.debate;
  const box = useSmoothHeight<HTMLDivElement>(d?.status);
  const before = useRef(d?.status);
  useEffect(() => {
    // The consensus arrives: the list keeps the top of the card on screen instead of running to its last line.
    if (d?.status === 'done' && before.current && before.current !== 'done')
      box.current?.dispatchEvent(new CustomEvent('agora:arrived', { bubbles: true }));
    before.current = d?.status;
  }, [d?.status, box]);

  if (!d) return <Notice tone="error">{t('debateMissing')}</Notice>;

  const open = inThread ? undefined : () => onThread(m.id);
  const count = m.thread?.count ?? 0;
  const live = d.status === 'running' || d.status === 'synthesizing';
  // While it lasts, the count would include the answers not written yet.
  const exchanges = open && (
    <Button size="sm" onClick={open}>
      {live ? t('followDebate') : t('readExchanges', { count })}
    </Button>
  );
  // At the top of its own thread, the consensus was just read in the conversation: the exchanges come first.
  const brief = inThread && !m.threadId;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the mouse, the card has its own button.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the same.
    <div
      ref={box}
      onClick={
        open &&
        ((e) => {
          const el = e.target as Element;
          // Buttons keep their effect, a text selection stays one, and a click in a popover (a portal) is not a click
          // on the card.
          if (!e.currentTarget.contains(el) || el.closest('button, a') || window.getSelection()?.toString()) return;
          open();
        })
      }
      className={cn(
        'mt-1 mb-1 max-w-[720px] rounded-lg bg-paper shadow-[inset_0_0_0_1px_var(--color-line-strong)]',
        open && 'cursor-pointer',
      )}
    >
      <div key={live ? 'live' : d.status} className="animate-fade p-4 @max-[360px]:p-3">
        {live && (
          <>
            <Progress m={m} d={d} />
            <LeftOut d={d} />
            {/* Alone, a button without a frame lines up by its icon. */}
            <div className={cn('mt-3 flex flex-wrap gap-2', !exchanges && '-ml-2.5')}>
              {exchanges}
              <Stop id={m.id} />
            </div>
          </>
        )}
        {d.status === 'done' && d.consensus && (
          <>
            <Result d={d} consensus={d.consensus} brief={brief} />
            {!brief && <LeftOut d={d} />}
            {exchanges && <div className="mt-4">{exchanges}</div>}
          </>
        )}
        {(d.status === 'error' || d.status === 'stopped' || (d.status === 'done' && !d.consensus)) && (
          <>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
              <Avatars actors={asActors(d.agentIds)} />
              <span className="text-[15px] font-semibold">
                {d.status === 'stopped' ? t('debateStopped') : t('debateFailed')}
              </span>
            </div>
            <div className="mt-2">
              <Notice tone={d.status === 'stopped' ? 'quiet' : 'error'}>
                {d.error
                  ? noteText(d.error)
                  : d.status === 'stopped'
                    ? t('stoppedAt', { round: d.round, rounds: d.rounds })
                    : t('noConsensus')}
              </Notice>
            </div>
            <LeftOut d={d} />
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              {exchanges}
              {newer ? (
                <span className="flex flex-wrap gap-x-1.5 text-sm text-soft">
                  {t('ranAgain')}
                  {/* In a thread, the new card is right below. */}
                  {!m.threadId && (
                    <button
                      type="button"
                      onClick={() => onThread(newer)}
                      className={cn('rounded-sm font-[550] text-blue-ink hover:underline', HIT)}
                    >
                      {t('seeNewDebate')}
                    </button>
                  )}
                </span>
              ) : (
                <Retry id={m.id} label={t('runAgain')} />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Agents that `@Agents` left out, and why: one quiet line, whatever their number. */
function LeftOut({ d }: { d: Debate }) {
  const t = useT('chat');
  const { name } = useDirectory();
  const [open, setOpen] = useState(false);
  const box = useSmoothHeight<HTMLDivElement>(open);
  if (!d.skipped.length) return null;
  const lines = d.skipped.map((s) => (
    <p key={s.agentId}>{t('leftOut', { name: name(s.agentId), reason: noteText(s.reason) })}</p>
  ));
  if (lines.length === 1) return <div className="mt-3 text-[13px] text-soft">{lines}</div>;
  return (
    <div ref={box} className="mt-2 text-[13px] text-soft">
      <Toggle open={open} onClick={() => setOpen(!open)}>
        {t('leftOutCount', { count: lines.length })}
      </Toggle>
      {open && <div className="animate-fade space-y-1 pt-0.5">{lines}</div>}
    </div>
  );
}

/* ---------- While it lasts ---------- */

function Progress({ m, d }: { m: Message; d: Debate }) {
  const t = useT('chat');
  const { name } = useDirectory();
  // Reading the thread during the debate puts it in the cache: the stream then adds each position to it.
  const { data } = useThread(m.threadId ?? m.id);
  const positions = data?.replies.filter((r) => r.kind === 'position' && r.createdAt >= m.createdAt) ?? [];
  const synthesis = d.status === 'synthesizing';

  const agents = d.agentIds.map((id) => {
    const said = positions.filter((p) => p.authorId === id);
    const now = said.findLast((p) => p.round === d.round);
    const busy = now?.status === 'pending' || now?.status === 'streaming';
    // An agent that fails leaves the debate: it does not come back in the next rounds.
    return {
      id,
      busy,
      over: !busy && (!!now || said.at(-1)?.status === 'error'),
      ok: now?.status === 'done',
      phrase: phrase(id, now, said.at(-1)),
    };
  });

  /**
   * What an agent is doing, in one sentence. "Is answering Claude" is only written when its text really names Claude.
   */
  function phrase(id: string, now: Message | undefined, last: Message | undefined) {
    const who = { name: name(id) };
    if (!now) return last?.status === 'error' ? t('agent.silent', who) : t('agent.waiting', who);
    if (now.status === 'pending') return d.round > 1 ? t('agent.reading', who) : t('agent.thinking', who);
    if (now.status === 'error') return t('agent.silent', who);
    if (now.status === 'stopped') return t('agent.stopped', who);
    if (now.status === 'done') return t('agent.answered', who);
    const other =
      d.round > 1 &&
      firstNamed(
        now.text,
        id,
        d.agentIds.map((o) => ({ id: o, name: name(o) })),
      );
    return other ? t('agent.answering', { ...who, other: name(other) }) : t('agent.writing', who);
  }

  const share = agents.filter((a) => a.over).length / Math.max(1, agents.length);

  return (
    <>
      {/* Narrow card: the sentence takes its own line instead of being cut between the marks and the time. */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <Avatars actors={asActors(d.agentIds)} />
        <p
          role="status"
          className="order-last basis-full text-[15px] leading-5 font-semibold @min-[520px]:order-none @min-[520px]:min-w-0 @min-[520px]:flex-1"
        >
          {synthesis ? (
            <>
              {d.synthesizer ? t('agentWritesConsensus', { name: name(d.synthesizer) }) : t('writingConsensus')}
              <Dots />
            </>
          ) : (
            t('round.progress', { round: d.round, rounds: d.rounds })
          )}
        </p>
        <Elapsed from={d.createdAt} className="ml-auto" />
      </div>
      <div aria-hidden className="mt-3 flex gap-1">
        {Array.from({ length: d.rounds }, (_, i) => (
          <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-active">
            <span
              className="block h-full origin-left rounded-full bg-blue transition-transform duration-[280ms] ease-out"
              style={{
                transform: `scaleX(${synthesis || i < d.round - 1 ? 1 : i === d.round - 1 ? Math.max(0.06, share) : 0})`,
              }}
            />
          </span>
        ))}
      </div>
      {!synthesis && (
        <ul className="mt-3 grid gap-1.5 text-sm @min-[520px]:grid-cols-2">
          {agents.map((a) => (
            <li key={a.id} className="flex h-5 min-w-0 items-center gap-2">
              <span className="flex w-4 shrink-0 justify-center">
                {a.ok ? (
                  <CheckIcon size={14} weight="bold" className="text-green" />
                ) : (
                  <span className={cn('size-1.5 rounded-full', a.busy ? 'animate-pulse bg-blue' : 'bg-line-strong')} />
                )}
              </span>
              <span title={a.phrase} className={cn('truncate', a.busy ? 'text-ink' : 'text-soft')}>
                {a.phrase}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * The first other agent a text names, by mention or by name. Longest names are tried first: "Claude Opus" is not
 * "Claude".
 * Only Latin letters and digits bound a name: Japanese writes the next word right after it.
 */
function firstNamed(text: string, self: string, agents: { id: string; name: string }[]): string | undefined {
  const names = agents.filter((a) => a.name).sort((a, b) => b.name.length - a.name.length);
  const any = names.map((a) => a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  for (const [found, id] of text.matchAll(
    new RegExp(`<@([\\w-]+)>|(?<![\\p{Script=Latin}\\p{N}])(?:${any})(?![\\p{Script=Latin}\\p{N}])`, 'gu'),
  )) {
    const agent = agents.find((a) => (id ? a.id === id : a.name === found));
    if (agent && agent.id !== self) return agent.id;
  }
}

/* ---------- Consensus ---------- */

/** `brief`: the answer alone, the rest on demand. */
function Result({ d, consensus: c, brief }: { d: Debate; consensus: Consensus; brief: boolean }) {
  const t = useT('chat');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const box = useSmoothHeight<HTMLDivElement>(open);
  // Finished, with an error: no agent could write the consensus. The text is then the last position of each one, and
  // there is no outcome.
  const failure = d.error && noteText(d.error);
  const details = (
    <>
      {c.text && <Markdown text={c.text} className="mt-2 text-[15px] leading-[23px]" />}
      {c.disagreements.length > 0 && <Disagreements items={c.disagreements} />}
      {c.proposals.length > 0 && (
        <section className="mt-4">
          <h4 className="text-[13px] font-semibold text-soft">{t('proposals', { count: c.proposals.length })}</h4>
          <ul className="mt-2 divide-y divide-line border-t border-line">
            {c.proposals.map((s, i) => (
              <Proposal key={i} s={s} index={i} debate={d} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        {!failure && (
          <Pill dot color={OUTCOME_COLOR[c.outcome]} className="mr-auto">
            {t(`outcome.${c.outcome}`)}
          </Pill>
        )}
        <Avatars actors={asActors(d.agentIds)} />
      </div>
      <h3 className="mt-2.5 text-[17px] leading-snug font-semibold tracking-[-0.01em] [overflow-wrap:anywhere] text-pretty">
        {nbsp(failure || c.headline, locale)}
      </h3>
      {brief ? (
        <div ref={box} className="mt-1.5 -mb-1.5">
          <Toggle open={open} onClick={() => setOpen(!open)}>
            {open ? t('showLess') : t('showDetails')}
          </Toggle>
          {open && (
            <div className="animate-fade">
              {details}
              <LeftOut d={d} />
            </div>
          )}
        </div>
      ) : (
        details
      )}
    </>
  );
}

const FEW = 3;

function Disagreements({ items }: { items: string[] }) {
  const t = useT('chat');
  const [all, setAll] = useState(false);
  const box = useSmoothHeight<HTMLElement>(all);
  return (
    <section ref={box} className="mt-4">
      <h4 className="text-[13px] font-semibold text-soft">{t('disagreements')}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-[15px] leading-[22px] marker:text-faint">
        {(all ? items : items.slice(0, FEW)).map((item, i) => (
          <li key={i} className={cn(i >= FEW && 'animate-fade')}>
            <Markdown text={item} />
          </li>
        ))}
      </ul>
      {items.length > FEW && (
        <Toggle open={all} onClick={() => setAll(!all)}>
          {all ? t('showLess') : t('allDisagreements', { count: items.length })}
        </Toggle>
      )}
    </section>
  );
}

const Toggle = ({ open, onClick, children }: { open: boolean; onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    aria-expanded={open}
    onClick={onClick}
    className="-ml-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] font-[550] text-soft transition-colors duration-100 hover:bg-hover hover:text-ink pointer-coarse:h-10"
  >
    <CaretRightIcon size={12} weight="bold" className={cn('transition-transform duration-150', open && 'rotate-90')} />
    {children}
  </button>
);

/** A solution reads at a glance: its title and who supports it. The rest opens on demand. */
function Proposal({ s, index, debate }: { s: ProposalData; index: number; debate: Debate }) {
  const t = useT('chat');
  const { agent } = useDirectory();
  const [open, setOpen] = useState(false);
  const box = useSmoothHeight<HTMLDivElement>(open);
  const adopt = useAdoptProposal();
  const readOnly = use(ReadOnly);
  // Marks say who votes only when each voter has its own. A custom server has none: names are then written, on every
  // vote.
  const vendors = s.votes.map((v) => agent(v.agentId)?.vendor);
  const named = vendors.includes('custom') || new Set(vendors).size < vendors.length;

  return (
    <li className="py-3.5 last:pb-0">
      <p className="text-[15px] font-semibold [overflow-wrap:anywhere]">{s.title}</p>
      {(s.summary || s.compromise.trim() || s.pros.length + s.cons.length > 0) && (
        <div ref={box} className="mt-0.5">
          <Toggle open={open} onClick={() => setOpen(!open)}>
            {open ? t('showLess') : t('showDetails')}
          </Toggle>
          {open && (
            <div className="animate-fade space-y-2 pt-1 pb-1 text-sm">
              {s.summary && <Markdown text={s.summary} />}
              {s.compromise.trim() && (
                <div className="flex gap-2">
                  <span className="shrink-0 font-semibold">{t('compromise')}</span>
                  <Markdown text={s.compromise} className="min-w-0 flex-1 text-soft" />
                </div>
              )}
              <div className="grid gap-x-6 gap-y-2 @min-[520px]:grid-cols-2">
                <ProposalPoints pro label={t('pros')} items={s.pros} />
                <ProposalPoints label={t('cons')} items={s.cons} />
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        {s.votes.length > 0 && (
          <div className="flex min-w-0 flex-1 basis-72 flex-wrap gap-1.5 pointer-coarse:gap-2">
            {s.votes.map((v) => (
              <Position key={v.agentId} vote={v} named={named} />
            ))}
          </div>
        )}
        {/* Only the server knows whether the solution is still on the page: once deleted, it can be added again. */}
        {s.adoptedId ? (
          <span
            role="status"
            className="inline-flex h-7 animate-fade items-center gap-1.5 text-[13px] font-[550] text-tag-green-ink"
          >
            <CheckCircleIcon size={16} weight="fill" className="text-green" />
            {t('addedToPage')}
          </span>
        ) : (
          !readOnly && (
            <Button
              size="sm"
              loading={adopt.isPending}
              onClick={() => adopt.mutate({ debateId: debate.id, problemId: debate.problemId, index })}
            >
              <PlusIcon size={14} weight="bold" />
              {t('addToPage')}
            </Button>
          )
        )}
      </div>
    </li>
  );
}

const ProposalPoints = ({ pro, label, items }: { pro?: boolean; label: string; items: string[] }) => {
  const Glyph = pro ? PlusIcon : MinusIcon;
  if (!items.length) return null;
  return (
    <ul aria-label={label} className="space-y-1">
      {items.map((item, i) => (
        <li key={i} className="flex gap-2">
          <Glyph size={12} weight="bold" className={cn('mt-[5px] shrink-0', pro ? 'text-green' : 'text-red')} />
          <Markdown text={item} className="min-w-0 flex-1" />
        </li>
      ))}
    </ul>
  );
};

/** An agent's vote. The comment shows on hover, and opens on click or touch. */
function Position({ vote, named }: { vote: AgentVote; named: boolean }) {
  const t = useT('chat');
  const labels = useWords();
  const { name } = useDirectory();
  const who = name(vote.agentId);
  const label = labels.vote(vote.value);
  const inside = (
    <>
      <ActorAvatar kind="agent" id={vote.agentId} size={18} />
      {named && <span className="max-w-40 min-w-0 truncate font-[450]">{who}</span>}
      {label}
    </>
  );
  const look = cn(
    'inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 rounded-md pr-2 pl-[3px] text-[13px] font-[550] whitespace-nowrap pointer-coarse:h-8',
    TAG_CLASS[VOTE_COLOR[vote.value]],
  );
  const comment = vote.comment.trim();
  if (!comment)
    return (
      <span role="img" className={look} aria-label={t('agentVote', { name: who, vote: label })}>
        {inside}
      </span>
    );
  return (
    <Popover
      side="top"
      className="max-w-80 px-3 py-2 text-sm"
      trigger={
        <CommentButton
          tip={comment}
          aria-label={t('agentVoteComment', { name: who, vote: label, comment })}
          className={cn(look, HIT)}
        >
          {inside}
        </CommentButton>
      }
    >
      <p className="font-semibold">{who}</p>
      <p className="mt-0.5 text-soft">{comment}</p>
    </Popover>
  );
}

const CommentButton = ({ tip, ...p }: ComponentProps<'button'> & { tip: string }) => (
  <Tip side="top" label={tip}>
    <button type="button" {...p} />
  </Tip>
);
