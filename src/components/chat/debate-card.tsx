'use client';

import { CaretRightIcon, CheckCircleIcon, CheckIcon, MinusIcon, PlusIcon } from '@phosphor-icons/react';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { ActorAvatar, Pill } from '@/components/ui/display';
import { Popover, Tip } from '@/components/ui/overlay';
import { useAdoptSolution, useDirectory, useThread } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { TAG_CLASS, type TagColor, VOTE } from '@/lib/labels';
import type { AgentId, Consensus, Debate, Message, ProposedSolution } from '@/lib/types';
import { Avatars, Dots, Elapsed, Notice, Retry, Stop, useSmoothHeight } from './bits';
import { Markdown } from './markdown';

const OUTCOME: Record<Consensus['outcome'], { label: string; color: TagColor }> = {
  accord: { label: 'Accord', color: 'green' },
  compromis: { label: 'Compromis', color: 'yellow' },
  desaccord: { label: 'Désaccord', color: 'red' },
};

/**
 * Le débat vu de la conversation : son avancement tant qu'il dure, puis le consensus et ses solutions.
 * Les échanges eux-mêmes restent dans le fil.
 */
export function DebateCard({ m, inThread, onThread }: { m: Message; inThread: boolean; onThread: (id: string | null) => void }) {
  const d = m.debate;
  const box = useSmoothHeight<HTMLDivElement>(d?.status);
  const before = useRef(d?.status);
  useEffect(() => {
    // Le consensus arrive : la liste garde le haut de la carte à l'écran au lieu de filer à sa dernière ligne.
    if (d?.status === 'done' && before.current && before.current !== 'done') box.current?.dispatchEvent(new CustomEvent('agora:arrivee', { bubbles: true }));
    before.current = d?.status;
  }, [d?.status, box]);

  if (!d) return <Notice tone="error">Ce débat est introuvable.</Notice>;

  const open = inThread ? undefined : () => onThread(m.id);
  const count = m.thread?.count ?? 0;
  const exchanges = open && (
    <Button size="sm" onClick={open}>{count > 1 ? `Voir les ${count} échanges` : 'Voir les échanges'}</Button>
  );
  const live = d.status === 'running' || d.status === 'synthesizing';

  return (
    <div
      ref={box}
      onClick={
        open &&
        ((e) => {
          const el = e.target as Element;
          // Les boutons gardent leur effet, une sélection de texte reste une sélection, et un clic dans une bulle (portail) n'est pas un clic sur la carte.
          if (!e.currentTarget.contains(el) || el.closest('button, a') || window.getSelection()?.toString()) return;
          open();
        })
      }
      className={cn('mt-1 mb-1 max-w-[720px] rounded-lg bg-paper shadow-[inset_0_0_0_1px_var(--color-line-strong)]', open && 'cursor-pointer')}
    >
      <div key={live ? 'live' : d.status} className="animate-fade p-4">
        {live && (
          <>
            <Progress m={m} d={d} />
            <div className="mt-3 flex flex-wrap gap-2">{exchanges}<Stop id={m.id} /></div>
          </>
        )}
        {d.status === 'done' && d.consensus && (
          <>
            <Result d={d} consensus={d.consensus} />
            {exchanges && <div className="mt-4">{exchanges}</div>}
          </>
        )}
        {(d.status === 'error' || d.status === 'stopped' || (d.status === 'done' && !d.consensus)) && (
          <>
            <div className="flex items-center gap-2.5">
              <Avatars actors={d.agents.map((id) => ({ kind: 'agent', id }))} />
              <span className="text-[15px] font-semibold">{d.status === 'stopped' ? 'Débat arrêté' : 'Le débat n’a pas abouti'}</span>
            </div>
            <div className="mt-2">
              <Notice tone={d.status === 'stopped' ? 'quiet' : 'error'}>
                {d.error ?? (d.status === 'stopped' ? `Arrêté au tour ${d.round} sur ${d.rounds}, avant le consensus.` : 'Aucun consensus n’a été rédigé.')}
              </Notice>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">{exchanges}<Retry id={m.id} label="Relancer" /></div>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- Pendant le débat ---------- */

function Progress({ m, d }: { m: Message; d: Debate }) {
  const { name } = useDirectory();
  // Lire le fil pendant le débat le met en cache : le flux y ajoute ensuite chaque prise de parole.
  const { data } = useThread(m.threadId ?? m.id);
  const positions = data?.replies.filter((r) => r.kind === 'position' && r.createdAt >= m.createdAt) ?? [];
  const synthesis = d.status === 'synthesizing';

  const agents = d.agents.map((id) => {
    const said = positions.filter((p) => p.authorId === id);
    const now = said.findLast((p) => p.round === d.round);
    const busy = now?.status === 'pending' || now?.status === 'streaming';
    // Un agent en échec quitte le débat : il ne reparaît pas aux tours suivants.
    return { id, busy, over: !busy && (!!now || said.at(-1)?.status === 'error'), ok: now?.status === 'done', phrase: phrase(id, now, said.at(-1), d, name) };
  });
  const share = agents.filter((a) => a.over).length / Math.max(1, agents.length);

  return (
    <>
      <div className="flex items-center gap-2.5">
        <Avatars actors={d.agents.map((id) => ({ kind: 'agent', id }))} />
        <p role="status" className="min-w-0 flex-1 text-[15px] leading-5 font-semibold">
          {synthesis ? <>{name(d.synthesizer)} rédige le consensus<Dots /></> : `Tour ${d.round} sur ${d.rounds}`}
        </p>
        <Elapsed from={d.createdAt} />
      </div>
      <div aria-hidden className="mt-3 flex gap-1">
        {Array.from({ length: d.rounds }, (_, i) => (
          <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-active">
            <span
              className="block h-full origin-left rounded-full bg-blue transition-transform duration-[280ms] ease-out"
              style={{ transform: `scaleX(${synthesis || i < d.round - 1 ? 1 : i === d.round - 1 ? Math.max(0.06, share) : 0})` }}
            />
          </span>
        ))}
      </div>
      {!synthesis && (
        <ul className="mt-3 grid gap-1.5 text-sm @min-[520px]:grid-cols-2">
          {agents.map((a) => (
            <li key={a.id} className="flex h-5 min-w-0 items-center gap-2">
              <span className="flex w-4 shrink-0 justify-center">
                {a.ok ? <CheckIcon size={14} weight="bold" className="text-green" /> : <span className={cn('size-1.5 rounded-full', a.busy ? 'animate-pulse bg-blue' : 'bg-line-strong')} />}
              </span>
              <span className={cn('truncate', a.busy ? 'text-ink' : 'text-soft')}>{a.phrase}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Ce que fait un agent, en une phrase. « répond à Claude » n'est écrit que si son texte nomme vraiment Claude. */
function phrase(id: AgentId, now: Message | undefined, last: Message | undefined, d: Debate, name: (id: string) => string) {
  const who = name(id);
  if (!now) return last?.status === 'error' ? `${who} n’a pas répondu` : `${who} attend son tour`;
  if (now.status === 'pending') return d.round > 1 ? `${who} lit les réponses` : `${who} réfléchit`;
  if (now.status === 'error') return `${who} n’a pas répondu`;
  if (now.status === 'stopped') return `${who} a été arrêté`;
  if (now.status === 'done') return `${who} a répondu`;
  const target = d.agents
    .filter((o) => o !== id)
    .map((o) => ({ o, at: now.text.search(new RegExp(`<@${o}>|\\b${name(o)}\\b`)) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)[0];
  return d.round > 1 && target ? `${who} répond à ${name(target.o)}` : `${who} écrit`;
}

/* ---------- Consensus ---------- */

function Result({ d, consensus: c }: { d: Debate; consensus: Consensus }) {
  return (
    <>
      <div className="flex items-center gap-2.5">
        <Pill dot color={OUTCOME[c.outcome].color}>{OUTCOME[c.outcome].label}</Pill>
        <span className="flex-1" />
        <Avatars actors={d.agents.map((id) => ({ kind: 'agent', id }))} />
      </div>
      <h3 className="mt-2.5 text-[17px] leading-snug font-semibold tracking-[-0.01em] [overflow-wrap:anywhere] text-pretty">{c.headline}</h3>
      {c.text && <Markdown text={c.text} className="mt-2 text-[15px] leading-[23px]" />}

      {c.disagreements.length > 0 && (
        <section className="mt-4">
          <h4 className="text-[13px] font-semibold text-soft">Points de désaccord</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-[15px] leading-[22px] marker:text-faint">
            {c.disagreements.map((t, i) => <li key={i}><Markdown text={t} /></li>)}
          </ul>
        </section>
      )}

      {c.solutions.length > 0 && (
        <section className="mt-4">
          <h4 className="text-[13px] font-semibold text-soft">{c.solutions.length > 1 ? 'Solutions proposées' : 'Solution proposée'}</h4>
          <ul className="mt-2 divide-y divide-line border-t border-line">
            {c.solutions.map((s, i) => <Proposal key={i} s={s} index={i} debate={d} />)}
          </ul>
        </section>
      )}
    </>
  );
}

function Proposal({ s, index, debate }: { s: ProposedSolution; index: number; debate: Debate }) {
  const [open, setOpen] = useState(false);
  const box = useSmoothHeight<HTMLDivElement>(open);
  const adopt = useAdoptSolution();
  const adopted = !!s.adoptedId || adopt.isSuccess;
  const points = [s.pros.length && `${s.pros.length} pour`, s.cons.length && `${s.cons.length} contre`].filter(Boolean).join(', ');

  return (
    <li className="py-3.5 last:pb-0">
      <p className="text-[15px] font-semibold [overflow-wrap:anywhere]">{s.title}</p>
      {s.summary && <Markdown text={s.summary} className="mt-1 text-sm" />}
      {s.compromise.trim() && (
        <div className="mt-2 flex gap-2 text-sm">
          <span className="shrink-0 font-semibold">Compromis</span>
          <Markdown text={s.compromise} className="min-w-0 flex-1 text-soft" />
        </div>
      )}

      {points && (
        <div ref={box} className="mt-1.5">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-ml-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] font-[550] text-soft transition-colors duration-100 hover:bg-hover hover:text-ink">
            <CaretRightIcon size={12} weight="bold" className={cn('transition-transform duration-150', open && 'rotate-90')} />
            {points}
          </button>
          {open && (
            <div className="grid animate-fade gap-x-6 gap-y-2 pt-1 pb-1 text-sm @min-[520px]:grid-cols-2">
              <Points label="Pour" items={s.pros} />
              <Points label="Contre" items={s.cons} />
            </div>
          )}
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        {s.votes.length > 0 && (
          <div className="flex min-w-0 flex-1 basis-72 flex-wrap gap-1.5">
            {s.votes.map((v) => <Position key={v.agent} vote={v} />)}
          </div>
        )}
        {adopted ? (
          <span role="status" className="inline-flex h-7 animate-fade items-center gap-1.5 text-[13px] font-[550] text-tag-green-ink">
            <CheckCircleIcon size={16} weight="fill" className="text-green" />
            Ajoutée à la page
          </span>
        ) : (
          <Button size="sm" loading={adopt.isPending} onClick={() => adopt.mutate({ debateId: debate.id, problemId: debate.problemId, index })}>
            <PlusIcon size={14} weight="bold" />
            Ajouter à la page
          </Button>
        )}
      </div>
    </li>
  );
}

const Points = ({ label, items }: { label: 'Pour' | 'Contre'; items: string[] }) => {
  const Glyph = label === 'Pour' ? PlusIcon : MinusIcon;
  if (!items.length) return null;
  return (
    <ul aria-label={label} className="space-y-1">
      {items.map((t, i) => (
        <li key={i} className="flex gap-2">
          <Glyph size={12} weight="bold" className={cn('mt-[5px] shrink-0', label === 'Pour' ? 'text-green' : 'text-red')} />
          <Markdown text={t} className="min-w-0 flex-1" />
        </li>
      ))}
    </ul>
  );
};

/** Position d'un agent. Le commentaire se lit au survol, et s'ouvre au clic ou au toucher. */
function Position({ vote }: { vote: ProposedSolution['votes'][number] }) {
  const { name } = useDirectory();
  const { label, color } = VOTE[vote.value];
  const inside = (
    <>
      <ActorAvatar kind="agent" id={vote.agent} size={18} />
      {label}
    </>
  );
  const look = cn('inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md pr-2 pl-[3px] text-[13px] font-[550] whitespace-nowrap', TAG_CLASS[color]);
  const comment = vote.comment.trim();
  if (!comment) return <span className={look} aria-label={`${name(vote.agent)} : ${label}`}>{inside}</span>;
  return (
    <Popover side="top" className="max-w-80 px-3 py-2 text-sm" trigger={<CommentButton tip={comment} aria-label={`${name(vote.agent)} : ${label}. ${comment}`} className={look}>{inside}</CommentButton>}>
      <p className="font-semibold">{name(vote.agent)}</p>
      <p className="mt-0.5 text-soft">{comment}</p>
    </Popover>
  );
}

const CommentButton = ({ tip, ...p }: ComponentProps<'button'> & { tip: string }) => (
  <Tip side="top" label={tip}><button type="button" {...p} /></Tip>
);
