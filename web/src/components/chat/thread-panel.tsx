'use client';

import { ArrowLeftIcon, LinkSimpleIcon, XIcon } from '@phosphor-icons/react';
import { use, useEffect } from 'react';
import { useFormatter } from 'use-intl';
import { copyAndSay, messageHref } from '@/components/shell/links';
import { useTyping } from '@/components/shell/stream';
import { Button, IconButton } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';
import { useDirectory, useMessages, useThread } from '@/lib/client/api';
import { debateReaders, newerRun } from '@/lib/client/messages';
import { useT } from '@/lib/i18n';
import { MessagesSkeleton, ReadOnly } from './bits';
import { Composer } from './composer';
import { MessageItem } from './message-item';
import { Mark, Rows, Scroller } from './message-list';

/** The thread of a message: its root, its replies, and a field to reply. */
export function ThreadPanel({
  problemId,
  rootId,
  overlay,
  focus,
  onFound,
  onLost,
  onThread,
}: {
  problemId: string;
  rootId: string;
  overlay: boolean;
  focus: { id: string } | null;
  onFound?: () => void;
  onLost?: () => void;
  onThread: (id: string | null) => void;
}) {
  const t = useT('chat');
  const common = useT('common');
  const { data, error, isFetching, refetch } = useThread(rootId);
  const { data: conversation } = useMessages(problemId);
  const close = () => onThread(null);
  const { root, replies = [] } = data ?? {};
  useEffect(() => {
    if (focus && root && !isFetching && root.id !== focus.id && !replies.some((r) => r.id === focus.id)) onLost?.();
  });

  return (
    <section aria-label={t('thread')} className="flex h-full min-h-0 flex-col bg-paper">
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-2.5 pointer-coarse:gap-3">
        {overlay && (
          <IconButton label={t('backToConversation')} keys={t('escKey')} onClick={close}>
            <ArrowLeftIcon size={16} weight="bold" />
          </IconButton>
        )}
        <h2 className="min-w-0 flex-1 truncate px-1.5 text-sm font-semibold">
          {root?.kind === 'debate' ? t('debate') : t('thread')}
        </h2>
        <IconButton
          label={t('copyThreadLink')}
          onClick={() => void copyAndSay(location.origin + messageHref(problemId, null, rootId))}
        >
          <LinkSimpleIcon size={16} weight="bold" />
        </IconButton>
        {!overlay && (
          <IconButton label={t('closeThread')} keys={t('escKey')} onClick={close}>
            <XIcon size={14} weight="bold" />
          </IconButton>
        )}
      </header>

      {root ? (
        <Scroller
          messages={replies}
          // A finished debate reads from its consensus; anything else, from the last reply.
          start={root.debate?.status === 'done' ? 'top' : 'bottom'}
          focus={focus}
          onFound={onFound}
          className="pt-4 pb-3"
        >
          {(flash) => (
            <>
              <MessageItem
                m={root}
                compact={false}
                inThread
                flash={flash === root.id}
                settled
                newer={newerRun(root, conversation)}
                entry={!replies.length}
                onThread={onThread}
              />
              {replies.length > 0 && (
                <Mark align="left">
                  <span className="font-[550] text-soft">{t('replies', { count: replies.length })}</span>
                </Mark>
              )}
              <Rows messages={replies} root={root} inThread flash={flash} onThread={onThread} />
            </>
          )}
        </Scroller>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          {error ? (
            <Empty
              title={t('threadFailed')}
              action={
                <div className="flex gap-2">
                  <Button onClick={close}>{common('close')}</Button>
                  <Button variant="primary" loading={isFetching} onClick={() => void refetch()}>
                    {common('retry')}
                  </Button>
                </div>
              }
            >
              {error.message}
            </Empty>
          ) : (
            <MessagesSkeleton rows={4} />
          )}
        </div>
      )}

      {root && !root.deleted && (
        <ChatFooter
          problemId={problemId}
          threadId={rootId}
          placeholder={t('replyPlaceholder')}
          readers={data && debateReaders(data)}
          autoFocus
          onEscape={close}
        />
      )}
      {root?.deleted && (
        <p className="shrink-0 border-t border-line px-4 py-3 text-sm text-soft">{t('threadClosed')}</p>
      )}
    </section>
  );
}

/** The composer, under the "Ada is typing…" line whose room is always kept. */
export function ChatFooter({
  problemId,
  threadId,
  placeholder,
  readers,
  autoFocus,
  onEscape,
}: {
  problemId: string;
  threadId: string | null;
  placeholder: string;
  readers?: ReturnType<typeof debateReaders>;
  autoFocus?: boolean;
  onEscape?: () => void;
}) {
  const t = useT('chat');
  const format = useFormatter();
  const readOnly = use(ReadOnly);
  const ids = useTyping(problemId, threadId);
  const { name } = useDirectory();
  const names = ids.map((id) => name(id).replace(/ .*/, ''));
  const line =
    names.length > 2
      ? t('manyTyping')
      : names.length
        ? t('typing', { count: names.length, names: format.list(names) })
        : '';
  if (readOnly) return null;
  return (
    <div data-composer className="shrink-0 px-4 pb-3">
      <p className="h-5 truncate px-1 text-xs leading-5 text-soft">
        {line && (
          <span key="line" className="animate-fade">
            {line}
          </span>
        )}
      </p>
      {/* On a touch screen, focusing at once would open the keyboard over the thread. */}
      <Composer
        problemId={problemId}
        threadId={threadId}
        placeholder={placeholder}
        readers={readers}
        onEscape={onEscape}
        autoFocus={autoFocus && typeof window !== 'undefined' && matchMedia('(pointer: fine)').matches}
      />
    </div>
  );
}
