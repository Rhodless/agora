'use client';

import {
  ChatTeardropTextIcon,
  CopyIcon,
  DotsThreeIcon,
  LinkSimpleIcon,
  PencilSimpleIcon,
  SmileyStickerIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import { DropdownMenu } from 'radix-ui';
import { memo, type ReactNode, use, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFormatter } from 'use-intl';
import { copyAndSay, messageHref } from '@/components/shell/links';
import { HIT, IconButton } from '@/components/ui/controls';
import { ActorAvatar } from '@/components/ui/display';
import { ConfirmDialog, Menu, MenuItem, MenuSeparator, Tip } from '@/components/ui/overlay';
import { useDeleteMessage, useDirectory, useMe, useReact } from '@/lib/client/api';
import { useMedia } from '@/lib/client/use-media';
import { cn } from '@/lib/cn';
import { noteText, useDates, useT } from '@/lib/i18n';
import type { Message } from '@/lib/types';
import { Avatars, Dots, Elapsed, Notice, ReadOnly, Retry, Stop, useSmoothHeight } from './bits';
import { Composer } from './composer';
import { DebateCard } from './debate-card';
import { EmojiPicker } from './emoji-picker';
import { Markdown } from './markdown';
import { plainText } from './serialize';

const QUICK = ['👍', '✅', '👀', '🎉', '❤️', '🤔'];

interface MessageItemProps {
  m: Message;
  /** Follows a message by the same author: no avatar, no name. */
  compact: boolean;
  /** Shown in the thread panel. */
  inThread: boolean;
  flash: boolean;
  /** Debate over, or none: a failed position can be retried on its own. */
  settled: boolean;
  /** Message of a newer run of the same request: nothing is left to retry here. */
  newer?: string;
  /** Keyboard entry point: a single row is in the tab order, the arrows do the rest. */
  entry: boolean;
  onThread: (id: string | null) => void;
}

export const MessageItem = memo(function MessageItem({
  m,
  compact,
  inThread,
  flash,
  settled,
  newer,
  entry,
  onThread,
}: MessageItemProps) {
  const t = useT('chat');
  const dates = useDates();
  const { name } = useDirectory();
  const { data: me } = useMe();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const blur = useRef(0);
  // Touch screen: no hover, actions go through a button that is always visible.
  const coarse = useMedia('(pointer: coarse)');
  const row = useRef<HTMLDivElement>(null);
  const sending = m.id.startsWith('tmp-');
  // Only a message that just arrived fades in: not the history, nor my message when the server confirms it.
  const [fresh] = useState(() => Date.now() - m.createdAt < 2500 && (sending || m.authorId !== me?.id));
  const active = hover || focus;
  // Last gesture was with the mouse: the focus a closed menu gives back to its button must not keep the bar open.
  const mouse = useRef(false);
  // Native listener: for React, entering a menu opened from the row (a portal) would be entering the row.
  useEffect(() => {
    const el = row.current!;
    const onHover = (e: PointerEvent) => setHover(e.type === 'pointerenter' && e.pointerType === 'mouse');
    el.addEventListener('pointerenter', onHover);
    el.addEventListener('pointerleave', onHover);
    return () => {
      el.removeEventListener('pointerenter', onHover);
      el.removeEventListener('pointerleave', onHover);
    };
  }, []);
  const actions = !sending && !m.deleted && !editing && (active || coarse);
  const author = name(m.authorId);
  const time = (
    <time dateTime={new Date(m.createdAt).toISOString()} title={dates.full(m.createdAt)}>
      {/* The margin of a grouped message has no room for AM or PM. */}
      {compact ? dates.time(m.createdAt).replace(/\s?[AP]M$/i, '') : dates.time(m.createdAt)}
    </time>
  );

  return (
    <div
      ref={row}
      role="article"
      aria-label={t('messageBy', { name: author, time: dates.time(m.createdAt) })}
      data-message={m.id}
      tabIndex={entry ? 0 : -1}
      onPointerDown={() => void (mouse.current = true)}
      onKeyDown={() => void (mouse.current = false)}
      onFocus={(e) => {
        window.clearTimeout(blur.current);
        // Focus moved into a menu or a picker (a portal) keeps the bar open; a mere mouse click does not.
        const inside = e.currentTarget.contains(e.target);
        setFocus(!inside || (!mouse.current && e.target.matches(':focus-visible')));
        if (inside) mouse.current = false;
      }}
      onBlur={() => {
        // A menu opened from the keyboard moves focus twice in a row: a forgotten timer would close the bar, and the
        // menu with it.
        window.clearTimeout(blur.current);
        blur.current = window.setTimeout(() => setFocus(false));
      }}
      className={cn(
        'relative flex gap-2.5 bg-paper px-4 outline-offset-[-2px] transition-colors duration-100',
        compact ? 'py-[3px]' : 'pt-2 pb-[3px]',
        active && 'bg-side',
        flash && 'bg-tag-yellow duration-300',
        fresh && 'animate-fade',
      )}
    >
      <div className="w-9 shrink-0">
        {compact ? (
          <span
            className={cn(
              'block pt-[3px] text-right text-[11px] leading-[18px] text-faint tabular-nums',
              !active && 'invisible',
            )}
          >
            {time}
          </span>
        ) : (
          <ActorAvatar kind={m.authorKind} id={m.authorId} size={36} className="mt-0.5" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        {!compact && (
          <div className="flex items-baseline gap-2 leading-[22px] pointer-coarse:pr-8">
            <span className="truncate text-[15px] font-semibold">{author}</span>
            <span className="shrink-0 text-xs text-faint">{time}</span>
          </div>
        )}

        {editing ? (
          <div className="py-1">
            <Composer
              problemId={m.problemId}
              threadId={m.threadId}
              placeholder={t('editPlaceholder')}
              autoFocus
              edit={{ message: m, onDone: () => (setEditing(false), row.current?.focus()) }}
            />
          </div>
        ) : (
          <MessageContent
            m={m}
            inThread={inThread}
            settled={settled}
            newer={newer}
            sending={sending}
            author={author}
            onThread={onThread}
          />
        )}

        {m.reactions.length > 0 && !m.deleted && <Reactions m={m} />}

        {/* The card of a debate has its own button, until it is deleted. */}
        {m.thread && !inThread && (m.kind !== 'debate' || m.deleted) && (
          <button
            type="button"
            onClick={() => onThread(m.id)}
            className="mt-1 mb-0.5 -ml-1 flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-1 py-1 text-[13px] transition-colors duration-100 hover:bg-active pointer-coarse:min-h-10"
          >
            <Avatars actors={m.thread.participants} />
            <span className="shrink-0 font-semibold text-blue-ink">{t('replies', { count: m.thread.count })}</span>
            <span className="text-soft">{t('lastReply', { when: dates.ago(m.thread.lastAt) })}</span>
          </button>
        )}
      </div>

      {actions && (
        <MessageActions
          m={m}
          compact={compact}
          inThread={inThread}
          coarse={coarse}
          onThread={onThread}
          onEdit={() => setEditing(true)}
          onDelete={() => setConfirm(true)}
        />
      )}
      {(active || confirm) && (
        <DeleteDialog
          m={m}
          open={confirm}
          onOpenChange={setConfirm}
          onDeleted={() => inThread && !m.threadId && !m.thread && onThread(null)}
        />
      )}
    </div>
  );
});

/* ---------- Content ---------- */

function MessageContent({
  m,
  inThread,
  settled,
  newer,
  sending,
  author,
  onThread,
}: {
  m: Message;
  inThread: boolean;
  settled: boolean;
  newer?: string;
  sending: boolean;
  author: string;
  onThread: (id: string | null) => void;
}) {
  const t = useT('chat');
  const common = useT('common');
  // A retried answer keeps its date: its wait is counted from the retry.
  const [wait, setWait] = useState({ status: m.status, from: m.createdAt });
  if (m.status !== wait.status)
    setWait({ status: m.status, from: wait.status === 'error' || wait.status === 'stopped' ? Date.now() : wait.from });

  if (m.deleted) return <p className="py-0.5 text-[15px] text-faint">{t('deleted')}</p>;
  if (m.kind === 'debate') return <DebateCard m={m} inThread={inThread} newer={newer} onThread={onThread} />;

  const writing = m.status === 'streaming' && !!m.text;
  const waiting = m.status === 'pending' || (m.status === 'streaming' && !m.text);
  // A position belongs to a debate: the whole debate is stopped, from its card.
  const single = m.kind === 'text';
  return (
    <>
      {waiting && (
        <div className="flex min-h-7 flex-wrap items-center gap-x-3 text-[15px] text-soft">
          <span role="status">
            {t('thinking', { name: author })}
            <Dots />
          </span>
          <Elapsed from={wait.from} />
          {single && <Stop id={m.id} />}
        </div>
      )}
      {!waiting && m.text && (
        <LongText live={writing} off={inThread}>
          <div className={cn('text-[15px] leading-[22px]', sending && 'text-soft', writing && 'writing')}>
            {/* The last paragraph goes inline so that "(edited)" follows the text; after a list or code, it has its
                own line. */}
            <Markdown text={m.text} className={m.editedAt ? 'inline [&>p:last-child]:inline' : undefined} />
            {m.editedAt && <span className="ml-1.5 text-xs text-faint">{t('edited')}</span>}
          </div>
        </LongText>
      )}
      {writing && single && (
        <div className="-ml-2.5">
          <Stop id={m.id} />
        </div>
      )}
      {m.status === 'error' && (
        <Notice
          tone={newer ? 'quiet' : 'error'}
          action={(single || settled) && m.replyTo && !newer && <Retry id={m.id} label={common('retry')} />}
        >
          {m.error ? noteText(m.error) : t('noAnswer', { name: author })}
        </Notice>
      )}
      {m.status === 'stopped' && (
        <Notice tone="quiet" action={single && <Retry id={m.id} label={t('runAgain')} />}>
          {t('answerStopped')}
        </Notice>
      )}
    </>
  );
}

const FOLDED = 320;

/** Height of the last line that fits whole in `FOLDED`: a folded text never cuts its letters in half. */
function lastLine(el: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const { top } = el.getBoundingClientRect();
  const bottoms = [...range.getClientRects()].map((r) => Math.ceil(r.bottom - top)).filter((b) => b <= FOLDED);
  return Math.max(0, ...bottoms) || FOLDED;
}

/**
 * Folds a text longer than 14 lines. An answer one saw being written stays open: folding it before one's eyes would
 * make the page jump.
 */
function LongText({ live, off, children }: { live: boolean; off: boolean; children: ReactNode }) {
  const t = useT('chat');
  const [open, setOpen] = useState(live);
  /** Height once folded, or null when the whole text fits. */
  const [cut, setCut] = useState<number | null>(null);
  const text = useRef<HTMLDivElement>(null);
  const box = useSmoothHeight<HTMLDivElement>(open);
  if (live && !open) setOpen(true);

  useLayoutEffect(() => {
    const el = text.current;
    if (!el || off) return;
    const measure = () => setCut(el.offsetHeight > FOLDED + 60 ? lastLine(el) : null);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [off]);

  if (off) return children;
  const folded = cut !== null && !open;
  const toggle = () => {
    if (open) {
      // When folding, the start of the message comes back on screen instead of leaving the reader further down.
      const row = box.current?.closest('[data-message]');
      const scroller = row?.closest('[data-scroll]');
      if (row && scroller && row.getBoundingClientRect().top < scroller.getBoundingClientRect().top)
        row.scrollIntoView({ block: 'start' });
    }
    setOpen(!open);
  };
  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only hears that the focus came in, to unfold what it holds. */}
      <div
        ref={box}
        className={cn(folded && 'overflow-clip')}
        style={folded ? { height: cut } : undefined}
        onFocus={(e) => folded && e.target.matches(':focus-visible') && setOpen(true)}
      >
        <div ref={text}>{children}</div>
      </div>
      {cut !== null && !live && (
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="-ml-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-blue-ink transition-colors duration-100 hover:bg-active pointer-coarse:min-h-10"
        >
          {open ? t('showLess') : t('showMore')}
        </button>
      )}
    </>
  );
}

/* ---------- Reactions ---------- */

function Reactions({ m }: { m: Message }) {
  const t = useT('chat');
  const format = useFormatter();
  const { data: me } = useMe();
  const { name } = useDirectory();
  const react = useReact();
  const readOnly = use(ReadOnly);
  return (
    <div className="mt-1 mb-0.5 flex flex-wrap items-center gap-1 pointer-coarse:gap-2">
      {m.reactions.map((r) => {
        const mine = !!me && r.userIds.includes(me.id);
        const names = format.list(r.userIds.map((id) => (id === me?.id ? t('you') : name(id))));
        return (
          <Tip key={r.emoji} side="top" label={names}>
            <button
              type="button"
              aria-pressed={mine}
              disabled={readOnly}
              aria-label={t('reaction', { emoji: r.emoji, count: r.userIds.length, names, mine: mine ? 'yes' : 'no' })}
              onClick={() => react.mutate({ message: m, emoji: r.emoji, on: !mine })}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded-full px-2 text-[13px] tabular-nums transition-colors duration-100 pointer-coarse:h-8 pointer-coarse:px-2.5',
                HIT,
                mine
                  ? 'bg-blue-wash font-semibold text-blue-ink shadow-[inset_0_0_0_1px_var(--color-blue)]'
                  : 'bg-hover text-soft enabled:hover:bg-active',
              )}
            >
              <span className="text-sm leading-none">{r.emoji}</span>
              {r.userIds.length}
            </button>
          </Tip>
        );
      })}
      {!readOnly && (
        <EmojiPicker onPick={(emoji) => react.mutate({ message: m, emoji, on: true })}>
          <IconButton label={t('addReaction')} size={24} className="rounded-full pointer-coarse:size-8!">
            <SmileyStickerIcon size={16} weight="fill" />
          </IconButton>
        </EmojiPicker>
      )}
    </div>
  );
}

/* ---------- Actions ---------- */

interface MessageActionsProps {
  m: Message;
  compact: boolean;
  inThread: boolean;
  coarse: boolean;
  onThread: (id: string | null) => void;
  onEdit: () => void;
  onDelete: () => void;
}

function MessageActions({ m, compact, inThread, coarse, onThread, onEdit, onDelete }: MessageActionsProps) {
  const t = useT('chat');
  const common = useT('common');
  const { data: me } = useMe();
  const { name } = useDirectory();
  const react = useReact();
  const readOnly = use(ReadOnly);
  const mine = m.authorKind === 'user' && m.authorId === me?.id;
  const d = m.debate;
  const text = d?.consensus ? `${d.error ? noteText(d.error) : d.consensus.headline}\n\n${d.consensus.text}` : m.text;

  const copyMessage = () => void copyAndSay(plainText(text, name), t('textCopied'));
  const reply = !inThread && !readOnly && (() => onThread(m.id));
  const canDelete = !readOnly && (m.authorKind !== 'user' || mine || me?.role === 'admin');

  const menu = (
    <Menu
      align="end"
      trigger={
        <IconButton label={t('moreActions')} size={coarse ? 40 : 28} side="top">
          <DotsThreeIcon size={18} weight="bold" />
        </IconButton>
      }
    >
      {coarse && (
        <>
          {!readOnly && (
            <>
              <div className="flex justify-between gap-1 p-1">
                {QUICK.map((emoji) => (
                  <DropdownMenu.Item
                    key={emoji}
                    aria-label={t('reactWith', { emoji })}
                    onSelect={() => react.mutate({ message: m, emoji, on: true })}
                    className="flex size-10 items-center justify-center rounded-md text-xl outline-none data-[highlighted]:bg-hover"
                  >
                    {emoji}
                  </DropdownMenu.Item>
                ))}
              </div>
              <MenuSeparator />
            </>
          )}
          {reply && (
            <MenuItem icon={<ChatTeardropTextIcon size={16} weight="fill" />} onSelect={reply}>
              {t('replyInThread')}
            </MenuItem>
          )}
          {text && (
            <MenuItem icon={<CopyIcon size={16} weight="fill" />} onSelect={copyMessage}>
              {t('copyText')}
            </MenuItem>
          )}
        </>
      )}
      <MenuItem
        icon={<LinkSimpleIcon size={16} weight="bold" />}
        onSelect={() => void copyAndSay(location.origin + messageHref(m.problemId, m.id, m.threadId))}
      >
        {t('copyLink')}
      </MenuItem>
      {mine && !readOnly && m.kind === 'text' && (
        <MenuItem icon={<PencilSimpleIcon size={16} weight="fill" />} onSelect={onEdit}>
          {t('edit')}
        </MenuItem>
      )}
      {canDelete && (
        <>
          <MenuSeparator />
          <MenuItem danger icon={<TrashIcon size={16} weight="fill" />} onSelect={onDelete}>
            {common('delete')}
          </MenuItem>
        </>
      )}
    </Menu>
  );

  // On the line of the name, the text below keeps the whole width.
  if (coarse)
    return <div className={compact ? '-mt-[9px] -mr-3 -mb-1 -ml-1 shrink-0' : 'absolute top-0 right-1'}>{menu}</div>;
  return (
    // `sticky`: a message that touches the top of the list keeps its bar in view, until its first lines are gone.
    <div className="pointer-events-none absolute -top-4 right-4 z-10 h-16">
      <div
        role="toolbar"
        aria-label={t('messageActions')}
        className="pointer-events-auto sticky top-1 flex animate-fade gap-0.5 rounded-lg bg-paper p-0.5 shadow-[0_0_0_1px_var(--color-line-strong)]"
      >
        {!readOnly && (
          <EmojiPicker onPick={(emoji) => react.mutate({ message: m, emoji, on: true })}>
            <IconButton label={t('react')} side="top">
              <SmileyStickerIcon size={18} weight="fill" />
            </IconButton>
          </EmojiPicker>
        )}
        {reply && (
          <IconButton label={t('replyInThread')} side="top" onClick={reply}>
            <ChatTeardropTextIcon size={18} weight="fill" />
          </IconButton>
        )}
        {text && (
          <IconButton label={t('copyText')} side="top" onClick={copyMessage}>
            <CopyIcon size={18} weight="fill" />
          </IconButton>
        )}
        {menu}
      </div>
    </div>
  );
}

function DeleteDialog({
  m,
  open,
  onOpenChange,
  onDeleted,
}: {
  m: Message;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDeleted: () => void;
}) {
  const t = useT('chat');
  const common = useT('common');
  const remove = useDeleteMessage();
  const running =
    m.status === 'pending' ||
    m.status === 'streaming' ||
    m.debate?.status === 'running' ||
    m.debate?.status === 'synthesizing';
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={m.kind === 'debate' ? t('deleteDebate') : t('deleteMessage')}
      description={
        <>
          {running && `${t('deleteStops')} `}
          {m.thread ? t('deleteKeepsThread', { count: m.thread.count }) : t('deleteForGood')}
        </>
      }
      action={common('delete')}
      loading={remove.isPending}
      onConfirm={() => remove.mutate(m.id, { onSuccess: () => (onOpenChange(false), onDeleted()) })}
    />
  );
}
