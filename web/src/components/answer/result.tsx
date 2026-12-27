'use client';

import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Markdown } from '@/components/markdown';
import { Mark } from '@/components/ui/display';
import { useNames, useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import type { Debate, DebateResult, Disagreement, StandOf } from '@/lib/types';

// What the models answer. Everything here is only read.

export const STANDS = ['for', 'unsure', 'against'] as const;

/** The marks of some models, before a sentence that names them. */
function Marks({ ids }: { ids: string[] }) {
  const who = useWho();
  return (
    <span className="mr-2.5 inline-flex gap-1.5 align-[-4px]">
      {ids.map((id) => (
        <Mark key={id} vendor={who(id).vendor} />
      ))}
    </span>
  );
}

/**
 * The page in one sentence: their answer, or the decision, in the same place and the same type.
 * `second`: it comes under the decision.
 */
export function Headline({ lead, second, children }: { lead?: string; second?: boolean; children?: string }) {
  const Tag = second ? 'h2' : 'h1';
  return (
    <Tag
      id={second ? undefined : 'top'}
      tabIndex={-1}
      className={cn(
        'mt-2 scroll-mt-60 animate-rise whitespace-pre-line text-pretty wrap-anywhere outline-none max-md:mt-3',
        // A decision in the person's own words can be a whole text.
        (children?.length ?? 0) > 280 ? 'text-[20px] leading-[1.45] font-[550]' : 'title',
      )}
    >
      {lead && <span className="text-soft">{lead} </span>}
      {children}
    </Tag>
  );
}

/** "GPT and Muse are for it. Claude is against it." */
export function Support({ stands }: { stands: StandOf[] }) {
  const t = useT('answer');
  const names = useNames();
  const said = STANDS.flatMap((stand) => {
    const ids = stands.filter((s) => s.stand === stand).map((s) => s.agentId);
    return ids.length ? t(`supporters.${stand}`, { names: names(ids), count: ids.length }) : [];
  });
  return (
    <>
      <Marks ids={stands.map((s) => s.agentId)} />
      {said.join(' ')}
    </>
  );
}

/** How far they agree, then why they say so. The first option is their answer: they agree when they are all for it. */
export function Agreement({ result }: { result: DebateResult }) {
  const t = useT('answer');
  const names = useNames();
  const stands = result.options[0]?.stands ?? [];
  const ids = stands.map((s) => s.agentId);
  return (
    <>
      <p className="mt-3">
        {stands.every((s) => s.stand === 'for') ? (
          <>
            <Marks ids={ids} />
            {t('agree', { names: names(ids), count: result.disagreements.length })}
          </>
        ) : (
          <Support stands={stands} />
        )}
      </p>
      <ThreeLines>
        <Markdown text={result.why} />
      </ThreeLines>
    </>
  );
}

function ThreeLines({ children }: { children: ReactNode }) {
  const t = useT('answer');
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = new ResizeObserver(() => setCut(el.scrollHeight > el.clientHeight + 2));
    measure.observe(el);
    return () => measure.disconnect();
  }, []);
  return (
    <div className="mt-1.5 text-soft">
      <div ref={box} className={open ? undefined : 'line-clamp-3'}>
        {children}
      </div>
      {cut && !open && (
        <button
          type="button"
          className="py-1 font-[500] max-md:py-2.5 text-blue-ink hover:underline"
          onClick={() => setOpen(true)}
        >
          {t('readMore')}
        </button>
      )}
    </div>
  );
}

/** What a single model would never have given: what each one gave up, why, and who had objected. */
export function GaveUp({ debate }: { debate: Debate }) {
  const t = useT('answer');
  const common = useT('common');
  const who = useWho();
  const names = useNames();
  const last = debate.turns.filter((x) => x.kind === 'last_word' && x.status === 'done');
  const moved = last.filter((x) => x.dropped.length);
  const kept = last.filter((x) => !x.dropped.length);
  const count = moved.reduce((n, x) => n + x.dropped.length, 0);
  const failed = debate.turns.filter((x) => x.status === 'error');
  let drawn = 0;
  return (
    <section className="mt-7">
      {last.length > 0 && (
        <h2 className="heading">
          {moved.length === 1
            ? t('oneGaveUp', { name: names(moved.map((x) => x.agentId)), count })
            : t('gaveUp', { count })}
        </h2>
      )}
      <ul className="mt-1.5">
        {moved.map((turn) => (
          <li
            key={turn.id}
            className="grid border-line py-2 text-[16px] not-first:border-t md:grid-cols-[112px_1fr] md:gap-x-4 max-md:py-3"
          >
            <p className="flex gap-2.5 self-start font-[550]">
              <Mark vendor={who(turn.agentId).vendor} className="mt-0.5" />
              <span className="min-w-0 wrap-anywhere">{who(turn.agentId).name}</span>
            </p>
            <ul>
              {turn.dropped.map((d) => (
                <li
                  key={d.what}
                  className="grid gap-x-6 wrap-anywhere not-first:mt-1 md:grid-cols-[5fr_6fr] max-md:mt-1.5"
                >
                  <p>
                    <s className="animate-draw" style={{ animationDelay: `${240 + 90 * drawn++}ms` }}>
                      {d.what}
                    </s>
                  </p>
                  <p>
                    {d.because}{' '}
                    <span className="text-soft">
                      {d.movedBy ? common('movedBy', { name: who(d.movedBy).name }) : t('byItself')}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-soft">
        {[
          moved.length > 0 &&
            kept.length > 0 &&
            t('kept', { names: names(kept.map((x) => x.agentId)), count: kept.length }),
          ...failed.map((x) => t(x.round === 1 ? 'cannotAnswer' : 'cannotGoOn', { name: who(x.agentId).name })),
          ...debate.skipped.map((x) => t('leftOut', { name: who(x.agentId).name })),
        ]
          .filter(Boolean)
          .join(' ')}
      </p>
    </section>
  );
}

export function Checks({ checks }: { checks: string[] }) {
  const t = useT('answer');
  if (!checks.length) return null;
  return (
    <section className="mt-10">
      <h2 className="heading">{t('before', { count: checks.length })}</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 wrap-anywhere marker:text-icon">
        {checks.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </section>
  );
}

export function Disagreements({ disagreements }: { disagreements: Disagreement[] }) {
  const names = useNames();
  return (
    <ul className="space-y-6 pt-1 pb-6 wrap-anywhere">
      {disagreements.map((d) => (
        <li key={d.about}>
          <h3 className="font-semibold">{d.about}</h3>
          {d.sides.map((side) => (
            <div key={side.view} className="mt-2 grid gap-x-4 md:grid-cols-[minmax(0,220px)_1fr]">
              <p className="font-[550]">
                <Marks ids={side.agentIds} />
                {names(side.agentIds)}
              </p>
              <p>{side.view}</p>
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}
