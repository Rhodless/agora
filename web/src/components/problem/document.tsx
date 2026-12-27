'use client';

import {
  CircleHalfIcon,
  ClockIcon,
  FlagIcon,
  type Icon,
  SmileyIcon,
  TagIcon,
  UserIcon,
  UsersThreeIcon,
} from '@phosphor-icons/react';
import { type ReactNode, type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useFormatter } from 'use-intl';
import {
  IconPicker,
  OwnerPicker,
  PriorityPicker,
  ProblemIcon,
  StatusPicker,
  TagsPicker,
} from '@/components/problems/pickers';
import { Button } from '@/components/ui/controls';
import { ActorAvatar } from '@/components/ui/display';
import { useAgents, useDirectory, useMessages, usePatchProblem } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useDates, useT } from '@/lib/i18n';
import { mentionedAgents } from '@/lib/mentions';
import { isComposing } from '@/lib/platform';
import { Link } from '@/lib/router';
import { ALL_AGENTS, type ProblemDetail, type ProblemPatch, type ProblemSummary } from '@/lib/types';
import { PageEditor, type PageEditorHandle, type SaveState } from './body';
import { Decision } from './decision';
import { COLUMN } from './layout';
import { TextSkeleton } from './skeleton';
import { Solutions } from './solutions';

/**
 * `known` holds the title and the properties, `problem` the texts as well once they are read. The title keeps its
 * place, and what is being typed in it.
 */
export function ProblemDocument({
  known: p,
  problem,
  body,
  asking,
  onAsk,
  onState,
}: {
  known: ProblemSummary;
  problem?: ProblemDetail;
  body: RefObject<PageEditorHandle | null>;
  asking: boolean;
  onAsk: (text: string) => void;
  onState: (s: SaveState) => void;
}) {
  const t = useT('problem');
  const dates = useDates();
  const patch = usePatchProblem();
  const { name } = useDirectory();
  const set = (v: ProblemPatch) => patch.mutate({ id: p.id, ...v });

  return (
    // Archived, every control below is off at once; its links still work and its text can still be selected.
    <fieldset
      role="presentation"
      disabled={!!p.archivedAt}
      className={cn('min-w-0', COLUMN, p.archivedAt && '[&_button]:pointer-events-none')}
    >
      <div className="group/title">
        {p.icon ? (
          <IconPicker value={p.icon} onChange={(icon) => set({ icon })}>
            <button
              type="button"
              aria-label={t('icon.change')}
              className="-ml-3 mb-2 inline-flex rounded-lg p-1.5 transition-colors duration-100 hover:bg-hover"
            >
              <ProblemIcon icon={p.icon} size={60} />
            </button>
          </IconPicker>
        ) : (
          <IconPicker value="" onChange={(icon) => set({ icon })}>
            <Button
              size="sm"
              variant="ghost"
              className="mb-1 -ml-2 px-2 text-soft transition-[opacity,background-color] duration-150 group-focus-within/title:opacity-100 group-hover/title:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)]:opacity-0"
            >
              <SmileyIcon size={16} weight="fill" /> {t('icon.add')}
            </Button>
          </IconPicker>
        )}
        <Title problem={p} onEnter={() => body.current?.focus()} />
      </div>

      <div className="mt-4">
        <Property icon={CircleHalfIcon} label={t('properties.status')}>
          <StatusPicker value={p.status} onChange={(status) => set({ status })} />
        </Property>
        <Property icon={FlagIcon} label={t('properties.priority')}>
          <PriorityPicker value={p.priority} onChange={(priority) => set({ priority })} />
        </Property>
        <Property icon={UserIcon} label={t('properties.owner')}>
          <OwnerPicker value={p.ownerId} onChange={(ownerId) => set({ ownerId })} />
        </Property>
        <Property icon={TagIcon} label={t('properties.tags')}>
          <TagsPicker value={p.tags} onChange={(tags) => set({ tags })} />
        </Property>
        <Property icon={ClockIcon} label={t('properties.createdBy')}>
          <span className="flex min-w-0 items-center gap-1.5 px-1.5">
            <ActorAvatar kind="user" id={p.createdBy} size={18} />
            <span className="truncate">{name(p.createdBy)}</span>
            <time
              dateTime={new Date(p.createdAt).toISOString()}
              title={dates.full(p.createdAt)}
              className="shrink-0 text-soft"
            >
              {dates.ago(p.createdAt)}
            </time>
          </span>
        </Property>
      </div>

      {problem ? (
        <>
          <div className="mt-8">
            <PageEditor key={p.archivedAt} ref={body} problem={problem} onState={onState} />
          </div>
          <Solutions
            problem={problem}
            onAsk={onAsk}
            banner={<DebateBanner problem={problem} asking={asking} onAsk={onAsk} />}
          />
          <Decision problem={problem} />
        </>
      ) : (
        <TextSkeleton solutions={p.solutionCount} />
      )}
    </fieldset>
  );
}

const Property = ({ icon: I, label, children }: { icon: Icon; label: string; children: ReactNode }) => (
  <div className="flex min-h-8 items-center pointer-coarse:min-h-10">
    <span className="flex w-32 shrink-0 items-center gap-2 pr-2 text-soft sm:w-40">
      <I size={16} weight="fill" className="shrink-0 text-icon" /> <span className="truncate">{label}</span>
    </span>
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

const TITLE = 'col-start-1 row-start-1 min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]';

function Title({ problem: p, onEnter }: { problem: ProblemSummary; onEnter: () => void }) {
  const t = useT('problem');
  const untitled = useT('common')('untitled');
  const patch = usePatchProblem();
  // null: the title shown is the server's.
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<{ value: string; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const focused = useRef(false);
  const value = draft ?? p.title;

  const flush = () => {
    if (!pending.current) return;
    const { value: title, timer } = pending.current;
    clearTimeout(timer);
    pending.current = null;
    patch.mutate(
      { id: p.id, title },
      {
        // While the field has the focus, what is typed wins: the server strips the final space just typed.
        onSuccess: () => !focused.current && setDraft((d) => (d === title ? null : d)),
        // The text stays on screen and is sent again at the next blur.
        onError: () => void (pending.current ??= { value: title }),
      },
    );
  };
  const leave = useEffectEvent(flush);
  useEffect(() => {
    // A reload or a closed tab unmounts nothing: this is the last guaranteed event.
    const onHide = () => document.visibilityState === 'hidden' && leave();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      leave();
    };
  }, []);

  return (
    // The invisible twin gives the field its height, also when the column changes width.
    <h1 className="grid text-[32px] leading-[1.2] font-[700] tracking-[-0.015em] sm:text-[38px]">
      <span aria-hidden className={`invisible ${TITLE}`}>
        {value || untitled}{' '}
      </span>
      <textarea
        rows={1}
        aria-label={t('title')}
        placeholder={untitled}
        maxLength={300}
        autoFocus={!p.title && !p.solutionCount && !p.messageCount}
        value={value}
        onChange={(e) => {
          const v = e.target.value.replace(/\s*\n\s*/g, ' ');
          setDraft(v);
          if (pending.current) clearTimeout(pending.current.timer);
          pending.current = { value: v, timer: setTimeout(flush, 500) };
        }}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          if (pending.current) flush();
          else setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || isComposing(e)) return;
          e.preventDefault();
          flush();
          onEnter();
        }}
        className={`resize-none overflow-hidden bg-transparent placeholder:text-faint ${TITLE}`}
      />
    </h1>
  );
}

/** Agents that `@Agents` would summon now, and the sentence that says why when there are none. */
export function useSummoned() {
  const { data } = useAgents();
  const able = data && mentionedAgents(`<@${ALL_AGENTS}>`, data);
  const why =
    !able || able.length
      ? null
      : data.some((a) => a.enabled && !a.deleted)
        ? ('ask.unavailable' as const)
        : ('ask.off' as const);
  return { able, why };
}

/** Offered as long as nothing was debated or proposed. */
function DebateBanner({
  problem: p,
  asking,
  onAsk,
}: {
  problem: ProblemDetail;
  asking: boolean;
  onAsk: (text: string) => void;
}) {
  const { data: messages } = useMessages(p.id);
  const t = useT('problem');
  const format = useFormatter();
  const { able, why } = useSummoned();
  if (
    !messages ||
    !able ||
    p.solutions.length ||
    messages.some((m) => m.kind === 'debate') ||
    p.status === 'decided' ||
    p.status === 'dropped' ||
    p.archivedAt
  )
    return null;
  const empty = !p.title.trim() && !p.body;
  const names = format.list(able.map((a) => a.name));

  return (
    <div className="flex animate-fade flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-wash px-4 py-3">
      <p className="min-w-52 flex-1 text-soft">
        {why
          ? t.rich(why, {
              link: (c) => (
                <Link href="/settings/agents" className="text-blue-ink underline underline-offset-2">
                  {c}
                </Link>
              ),
            })
          : empty
            ? t('ask.untitled')
            : able.length === 1
              ? t('ask.one', { name: names })
              : t('ask.many', { names })}
      </p>
      <Button loading={asking} disabled={empty || !!why} onClick={() => onAsk(t('ask.problem'))}>
        <UsersThreeIcon size={16} weight="fill" /> {t('ask.action')}
      </Button>
    </div>
  );
}
