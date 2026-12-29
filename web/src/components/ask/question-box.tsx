'use client';

import { CircleNotchIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import { type FormEvent, type KeyboardEvent, useEffect, useRef } from 'react';
import { useTrouble } from '@/components/settings/trouble';
import { Button, button, HIT } from '@/components/ui/controls';
import { Mark, Skeleton } from '@/components/ui/display';
import { ApiError, looking as isLooking, useAdmin, useAgents, useAsk, useProviders } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useT } from '@/lib/i18n';
import { Link, navigate } from '@/lib/router';
import { useKept } from '@/lib/storage';
import type { Agent } from '@/lib/types';

/** What is being written. `without`: the models left out of this question. */
const EMPTY = { title: '', context: '', without: [] as string[] };

/** The question, what the models should know, who takes part, and the button. `first`: there is no question yet. */
export function QuestionBox({ first }: { first: boolean }) {
  const t = useT('ask');
  const [draft, setDraft] = useKept('ask', EMPTY);
  const title = useRef<HTMLTextAreaElement>(null);
  const context = useRef<HTMLTextAreaElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const ask = useAsk();
  const trouble = useTrouble();
  const admin = useAdmin();
  const { data: providers } = useProviders();
  const { data: agents } = useAgents();
  const able = agents?.filter((a) => a.available) ?? [];
  // Those that are turned off are not named, unless nobody is left.
  const unable = agents?.filter((a) => !a.available && !a.deleted && (a.enabled || !able.length)) ?? [];
  const chosen = able.filter((a) => !draft.without.includes(a.id));
  const loading = !agents || !providers;
  const looking = !loading && isLooking(agents, providers);
  const none = !loading && !looking && !able.length;
  /** The server refused this field. Its codes begin with the name of the field. */
  const wrong = (field: string, error: unknown = ask.error) =>
    (error instanceof ApiError && error.note.code.startsWith(field)) || undefined;
  const write = (change: Partial<typeof EMPTY>) => {
    setDraft({ ...draft, ...change });
    if (ask.error) ask.reset();
  };

  // Ready to type, except on a phone: its keyboard would cover the page.
  useEffect(() => {
    if (matchMedia('(hover: hover)').matches) title.current?.focus({ preventScroll: true });
  }, []);

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!chosen.length || ask.isPending) return;
    // Everyone: the server takes them all, and says in the debate who could not come.
    const agentIds = chosen.length === able.length ? undefined : chosen.map((a) => a.id);
    const sent = ask.mutateAsync(
      { title: draft.title, context: draft.context, agentIds },
      { onSuccess: (q) => navigate(`/q/${q.number}`) },
    );
    // Even when the person has left this screen meanwhile. Refused, the text stays, and the reason is under the box.
    sent.then(
      () => setDraft(EMPTY),
      (e) => (wrong('title', e) ? title : wrong('context', e) ? context : start).current?.focus(),
    );
  };
  const keys = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    if (e.metaKey || e.ctrlKey) e.currentTarget.requestSubmit();
    else if (e.target === title.current) context.current?.focus();
    else return;
    e.preventDefault();
  };
  const fill = () => {
    write({ title: t('exampleQuestion'), context: t('exampleContext') });
    start.current?.focus();
  };

  return (
    <>
      <form
        onSubmit={send}
        onKeyDown={keys}
        className="mt-5 rounded-lg border border-line-strong transition-colors duration-100 has-[textarea:focus]:border-blue"
      >
        <textarea
          ref={title}
          rows={1}
          value={draft.title}
          onChange={(e) => write({ title: e.target.value })}
          aria-label={t('title')}
          aria-invalid={wrong('title')}
          placeholder={t('questionHint')}
          enterKeyHint="next"
          className="field-sizing-content block max-h-[40vh] w-full resize-none px-3.5 pt-3 pb-0.5 text-[17px] leading-[24px] font-[600] outline-none placeholder:text-faint"
        />
        <textarea
          ref={context}
          rows={3}
          value={draft.context}
          onChange={(e) => write({ context: e.target.value })}
          aria-label={t('context')}
          aria-invalid={wrong('context')}
          placeholder={t('contextHint')}
          className="field-sizing-content block max-h-[40vh] min-h-[76px] w-full resize-none px-3.5 pt-1 pb-2 text-[15px] leading-[22px] outline-none placeholder:text-faint pointer-coarse:text-[16px]"
        />
        <div className="flex flex-wrap items-center gap-2 border-t border-line p-1.5 pl-2">
          {loading || able.length > 0 ? (
            <fieldset aria-label={t('models')} className="flex min-w-0 flex-1 flex-wrap gap-1.5 max-md:basis-full">
              {loading && [1, 2, 3].map((i) => <Skeleton key={i} className="mx-2 my-2 h-3.5 w-20 animate-late" />)}
              {able.map((a) => {
                const on = chosen.includes(a);
                const without = on ? [...draft.without, a.id] : draft.without.filter((id) => id !== a.id);
                return <Model key={a.id} agent={a} on={on} onToggle={() => write({ without })} />;
              })}
            </fieldset>
          ) : (
            <p
              role="status"
              className="flex min-h-8 min-w-0 flex-1 animate-fade items-center gap-2 pl-1.5 text-soft max-md:basis-full"
            >
              {looking && <CircleNotchIcon size={15} weight="bold" aria-hidden className="animate-spin text-icon" />}
              {t(looking ? 'looking' : !admin ? 'askAdmin' : unable.length ? 'noModel' : 'toBegin')}
            </p>
          )}
          {none && admin ? (
            <Link href="/settings" className={button('primary', 'max-md:w-full')}>
              {t('setUp')}
            </Link>
          ) : (
            <Button
              ref={start}
              type="submit"
              variant="primary"
              disabled={!chosen.length}
              loading={ask.isPending}
              aria-keyshortcuts="Meta+Enter Control+Enter"
              className="max-md:w-full"
            >
              {chosen.length === 1 ? t('startOne', { name: chosen[0]!.name }) : t('start')}
            </Button>
          )}
        </div>
      </form>
      {/* As high as one line: a remark that comes or goes does not move the page. */}
      <div className="min-h-9 pt-2 text-[13px] text-soft">
        <p role="alert" className="text-red not-empty:mb-1">
          {ask.error?.message}
        </p>
        <p role="status" className="not-empty:mb-1">
          {able.length > 0 && !chosen.length && t('noneChosen')}
          {chosen.length === 1 && t('onlyOne')}
        </p>
        {none && admin && !unable.length && <p>{t('noPlan')}</p>}
        {!loading &&
          unable.map((a) => {
            const provider = providers.find((p) => p.id === a.providerId);
            return (
              <p key={a.id} className="mb-1">
                <strong className="font-semibold text-ink">{t('unable', { name: a.name })}</strong>{' '}
                {a.enabled && provider && provider.state !== 'ok'
                  ? trouble(provider)
                  : a.unavailable && noteText(a.unavailable)}
              </p>
            );
          })}
        {first && !draft.title && !draft.context && (
          <Button variant="quiet" onClick={fill} className="-ml-2 text-blue-ink hover:text-blue-ink">
            {t('example')}
          </Button>
        )}
      </div>
    </>
  );
}

/** A model that can answer: a tag when it takes part, with a cross to leave it out. Else a plus brings it back. */
const Model = ({ agent, on, onToggle }: { agent: Agent; on: boolean; onToggle: () => void }) => (
  <label
    className={cn(
      HIT,
      'group flex h-7 max-w-full animate-fade items-center gap-1.5 rounded-md text-[13px] font-[550] transition-colors duration-100 select-none has-focus-visible:outline-2 has-focus-visible:outline-blue',
      on ? 'bg-hover pr-1.5 pl-2 hover:bg-active' : 'px-2 text-faint hover:bg-hover hover:text-ink',
    )}
  >
    <input type="checkbox" checked={on} onChange={onToggle} className="sr-only" />
    {!on && <PlusIcon size={12} weight="bold" className="shrink-0" />}
    <Mark vendor={agent.vendor} size={15} className={on ? undefined : 'grayscale'} />
    <span className="truncate">{agent.name}</span>
    {on && <XIcon size={11} weight="bold" className="shrink-0 text-icon group-hover:text-ink" />}
  </label>
);
