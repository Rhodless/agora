'use client';

import { type FormEvent, type KeyboardEvent, useId } from 'react';
import { Markdown } from '@/components/markdown';
import { Button, Field, Textarea } from '@/components/ui/controls';
import { Fold, Mark } from '@/components/ui/display';
import { useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import {
  type Debate,
  type DebateResult,
  type DecisionInput,
  MAX_TEXT,
  type Opt,
  type Question,
  type StandOf,
} from '@/lib/types';
import { STANDS } from './result';

const COLOR = { for: 'text-green', unsure: 'text-soft', against: 'text-red' };

/** What the person could do. `onlyOthers`: without the one they chose. `choose` left out: they can only be read. */
export function Options({
  question: { decisionFrom },
  debate,
  result,
  onlyOthers,
  choose,
}: {
  question: Question;
  debate: Debate;
  result: DebateResult;
  onlyOthers?: boolean;
  choose?: (decision: DecisionInput) => void;
}) {
  const common = useT('common');
  return (
    <ul>
      {result.options.map((option, i) => {
        const chosen = decisionFrom?.debateId === debate.id && decisionFrom.option === i;
        if (chosen && onlyOthers) return null;
        return (
          <Option
            key={option.title}
            option={option}
            lead={chosen ? common('youDecided') : i === 0 ? common('theirAnswer') : undefined}
            onChoose={
              choose && !chosen ? () => choose({ text: '', choice: { debateId: debate.id, option: i } }) : undefined
            }
          />
        );
      })}
    </ul>
  );
}

function Option({ option, lead, onChoose }: { option: Opt; lead?: string; onChoose?: () => void }) {
  const t = useT('answer');
  const title = useId();
  return (
    <li className="grid items-start gap-x-10 gap-y-3 border-t border-line py-5 md:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <h3 id={title} className="heading wrap-anywhere">
          {lead && <span className="text-soft">{lead} </span>}
          {option.title}
        </h3>
        <Markdown text={option.detail} className="mt-1 max-w-[680px]" />
        <Fold
          className="mt-1.5 min-h-8 flex-wrap max-md:min-h-11 gap-x-5 text-[16px]"
          title={
            <>
              <Stands stands={option.stands} />
              <span className="-mr-3 text-soft">{t('reasons')}</span>
            </>
          }
        >
          <Reasons stands={option.stands} />
        </Fold>
      </div>
      {onChoose && (
        <Button variant="primary" aria-describedby={title} onClick={onChoose}>
          {t('chooseThis')}
        </Button>
      )}
    </li>
  );
}

/** "For Claude, GPT. Not sure Muse." It leaves its place to the reasons, which say it again. */
function Stands({ stands }: { stands: StandOf[] }) {
  const t = useT('answer');
  const who = useWho();
  return STANDS.map((stand) => {
    const ids = stands.filter((s) => s.stand === stand).map((s) => s.agentId);
    return (
      ids.length > 0 && (
        <span key={stand} className="flex flex-wrap items-center gap-x-3 [details[open]>summary>&]:hidden">
          <span className={cn('font-[550]', COLOR[stand])}>{t(`stand.${stand}`)}</span>
          {ids.map((id) => (
            <span key={id} className="flex items-center gap-1.5">
              <Mark vendor={who(id).vendor} size={16} />
              {who(id).name}
            </span>
          ))}
        </span>
      )
    );
  });
}

function Reasons({ stands }: { stands: StandOf[] }) {
  const t = useT('answer');
  const who = useWho();
  return (
    <ul className="space-y-2 pt-1.5 text-[16px]">
      {stands.map((s) => (
        <li key={s.agentId} className="grid grid-cols-[auto_1fr] gap-x-4 wrap-anywhere md:grid-cols-[116px_72px_1fr]">
          <span className="flex gap-2 self-start font-[550]">
            <Mark vendor={who(s.agentId).vendor} size={16} className="mt-1" />
            {who(s.agentId).name}
          </span>
          <span className={cn('font-[550]', COLOR[s.stand])}>{t(`stand.${s.stand}`)}</span>
          <span className="max-md:col-span-2">{s.reason}</span>
        </li>
      ))}
    </ul>
  );
}

/** A decision that is none of the options. The text belongs to the page: it stays if the server refuses it. */
export function OwnWords({
  label,
  text,
  onText,
  onDecide,
}: {
  label: string;
  text: string;
  onText: (text: string) => void;
  onDecide: () => void;
}) {
  const t = useT('answer');
  const send = (e: FormEvent) => (e.preventDefault(), text.trim() && onDecide());
  return (
    <form onSubmit={send}>
      <Field label={label}>
        {(control) => (
          <div className="flex items-start gap-2">
            <Textarea
              {...control}
              rows={1}
              maxLength={MAX_TEXT}
              enterKeyHint="send"
              value={text}
              onChange={(e) => onText(e.target.value)}
              onKeyDown={sendOnEnter}
            />
            <Button type="submit" disabled={!text.trim()}>
              {t('decide')}
            </Button>
          </div>
        )}
      </Field>
    </form>
  );
}

/** Enter sends, Shift+Enter starts a new line. An Enter that ends a Japanese word does neither. */
export function sendOnEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
  e.preventDefault();
  e.currentTarget.form?.requestSubmit();
}
