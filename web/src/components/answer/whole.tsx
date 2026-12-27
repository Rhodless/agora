'use client';

import { useState, useSyncExternalStore } from 'react';
import { Markdown } from '@/components/markdown';
import { Button, button } from '@/components/ui/controls';
import { Mark } from '@/components/ui/display';
import { useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { headline } from '@/lib/debate';
import { noteText, useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import type { Debate, Move, Question, Turn } from '@/lib/types';
import { column } from './column';

const KINDS: Move[] = ['first', 'attack', 'last_word', 'answer'];

/**
 * Everything that was said, as a table: one column for each model, or one model at a time when they do not fit.
 * Nobody said a word: why, one line each.
 */
export function Whole({ question, debate }: { question: Question; debate: Debate }) {
  const t = useT('answer');
  const round = useT('common');
  const who = useWho();
  const ids = debate.agentIds;
  const narrow = useNarrow(ids.length * 200) && ids.length > 1;
  const [chosen, setChosen] = useState(ids[0]);
  const [full, setFull] = useState(false);
  const place = question.debates.indexOf(debate) + 1;
  const columns = narrow ? ids.filter((id) => id === chosen) : ids;
  if (!debate.turns.some((x) => x.text))
    return (
      <ul className="space-y-3 pt-1 pb-6">
        {debate.turns.map((x) => (
          <li key={x.id} className="flex gap-3">
            <Mark vendor={who(x.agentId).vendor} className="mt-0.5" />
            <Said turn={x} full={false} />
          </li>
        ))}
      </ul>
    );
  return (
    // Four columns and more take the width of the window.
    <div className={cn('pt-1 pb-8', columns.length > 3 && 'mx-[calc(50%-min(600px,50vw-24px))]')}>
      <div className="-mx-3 flex flex-wrap">
        <Button variant="quiet" onClick={() => setFull(!full)}>
          {full ? t('hideTexts') : t('openTexts')}
        </Button>
        <Link href={`/q/${question.number}?watch=${place}`} className={button('quiet')}>
          {t('watch')}
        </Link>
      </div>
      {narrow && (
        <fieldset className="mt-3 flex flex-wrap gap-2">
          <legend className="sr-only">{t('whichModel')}</legend>
          {ids.map((id) => (
            <label
              key={id}
              className="flex min-h-11 items-center gap-2 rounded-[9px] border border-line-strong px-3 text-[16px] has-checked:border-ink has-checked:bg-wash has-checked:font-[550] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue"
            >
              <input
                type="radio"
                name={debate.id}
                className="sr-only"
                checked={id === chosen}
                onChange={() => setChosen(id)}
              />
              <Mark vendor={who(id).vendor} size={18} />
              {who(id).name}
            </label>
          ))}
        </fieldset>
      )}
      <table className="mt-4 w-full table-fixed text-left text-[16px] wrap-anywhere">
        <thead className={narrow ? 'sr-only' : undefined}>
          <tr>
            {columns.map((id) => (
              <th key={id} scope="col" className="pr-7 pb-3 align-bottom text-[18px] font-semibold last:pr-0">
                <Mark vendor={who(id).vendor} className="mr-2.5 inline align-[-3px]" />
                {who(id).name}
              </th>
            ))}
          </tr>
        </thead>
        {KINDS.filter((kind) => debate.turns.some((x) => x.kind === kind)).map((kind) => (
          <tbody key={kind}>
            <tr>
              <th
                scope="rowgroup"
                colSpan={columns.length}
                className="border-t border-line pt-4 pb-2 font-[500] text-soft"
              >
                {round(`round.${kind}`)}
              </th>
            </tr>
            <tr>
              {columns.map((id) => (
                <td key={id} className="space-y-5 pr-7 pb-7 align-top last:pr-0">
                  <Cell debate={debate} kind={kind} agentId={id} full={full} />
                </td>
              ))}
            </tr>
          </tbody>
        ))}
      </table>
      {debate.skipped.map(({ agentId, reason }) => (
        <p key={agentId} className="text-[16px] text-soft">
          {t('leftOut', { name: who(agentId).name })} {noteText(reason)}
        </p>
      ))}
    </div>
  );
}

function Cell({ debate, kind, agentId, full }: { debate: Debate; kind: Move; agentId: string; full: boolean }) {
  const t = useT('answer');
  const { name } = useWho()(agentId);
  const turns = column(debate.turns, kind, agentId);
  if (turns.length)
    return turns.map((x) =>
      x.agentId === agentId ? <Said key={x.id} turn={x} full={full} /> : <Objection key={x.id} turn={x} full={full} />,
    );
  const failed = debate.turns.some((x) => x.agentId === agentId && x.status === 'error');
  return <p className="text-soft">{failed ? t('cannotGoOn', { name }) : t('noObjection', { name })}</p>;
}

/** What a model says for itself, or why it says nothing. */
function Said({ turn, full }: { turn: Turn; full: boolean }) {
  const t = useT('answer');
  const who = useWho();
  const { name } = who(turn.agentId);
  if (turn.status === 'error')
    return (
      <div>
        <p className="text-soft">
          {t(turn.round === 1 ? 'cannotAnswer' : 'cannotGoOn', { name })} {turn.error && noteText(turn.error)}
        </p>
        {full && <Text turn={turn} />}
      </div>
    );
  if (!headline(turn)) return <p className="text-soft">{t('silent', { name })}</p>;
  if (turn.kind === 'attack') return <Objection turn={turn} full={full} />;
  return (
    <div>
      <p className={turn.kind === 'first' ? undefined : 'font-semibold'}>{headline(turn)}</p>
      {turn.dropped.map((d) => (
        <p key={d.what} className="mt-2">
          <s>{d.what}</s> {full && d.because}{' '}
          <span className="text-soft">{d.movedBy ? t('movedBy', { name: who(d.movedBy).name }) : t('byItself')}</span>
        </p>
      ))}
      {full && <Text turn={turn} />}
    </div>
  );
}

function Objection({ turn, full }: { turn: Turn; full: boolean }) {
  const t = useT('answer');
  const { name, vendor } = useWho()(turn.agentId);
  return (
    <div>
      <p className="font-[550]">
        <Mark vendor={vendor} size={16} className="mr-2 inline align-[-2px]" />
        {turn.against ? t('objects', { name }) : t('objectsToOthers', { name })}
      </p>
      {turn.against?.quote && (
        <p className="mt-1">
          <mark>{t('quote', { text: turn.against.quote })}</mark>
        </p>
      )}
      <p className="mt-1">{headline(turn)}</p>
      {full && <Text turn={turn} />}
    </div>
  );
}

const Text = ({ turn }: { turn: Turn }) => <Markdown text={turn.text} className="mt-3 text-soft" />;

/** Whether the window has less than this width, in pixels. */
function useNarrow(width: number) {
  const media = `(width < ${width}px)`;
  return useSyncExternalStore(
    (changed) => {
      const query = matchMedia(media);
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => matchMedia(media).matches,
  );
}
