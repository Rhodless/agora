'use client';

import {
  CaretUpDownIcon,
  CircleNotchIcon,
  GearSixIcon,
  MagnifyingGlassIcon,
  NotePencilIcon,
  SignOutIcon,
  TrashIcon,
  UserCircleIcon,
  XIcon,
} from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import {
  useAdmin,
  useAuthor,
  useDeletedQuestions,
  useDeleteQuestion,
  useForgetQuestion,
  useLeave,
  useMe,
  useQuestions,
  useRestoreQuestion,
  useSearch,
} from '@/lib/client/api';
import { useOffline } from '@/lib/client/live';
import { cn } from '@/lib/cn';
import { useDates, useT } from '@/lib/i18n';
import { Link, navigate, usePath } from '@/lib/router';
import { useKept } from '@/lib/storage';
import type { Person, QuestionSummary } from '@/lib/types';
import { Button } from './ui/controls';
import { Avatar, Skeleton } from './ui/display';
import { ConfirmDialog, Dialog, Menu, MenuItem, Tip } from './ui/overlay';

/** On a phone the sidebar is a popover: any button opens it with `popoverTarget={SIDEBAR}`. */
export const SIDEBAR = 'sidebar';
const closeSidebar = () => document.getElementById(SIDEBAR)?.hidePopover();

/** The sidebar, and the screen beside it. The window never scrolls: each part does. */
export function Shell({ children }: { children: ReactNode }) {
  const t = useT('common');
  const offline = useOffline();
  return (
    <div className="flex h-dvh flex-col">
      <p role="status" className={offline ? 'bg-ink px-5 py-1.5 text-center text-white' : 'sr-only'}>
        {offline && t('offline')}
      </p>
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        {children}
      </div>
    </div>
  );
}

const ITEM =
  'flex h-[30px] w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm font-[500] text-soft transition-colors duration-100 hover:bg-hover hover:text-ink pointer-coarse:h-10';

function Sidebar() {
  const t = useT('ask');
  const common = useT('common');
  const path = usePath();
  const person = useMe().data?.person;
  const { data: questions } = useQuestions();
  const [words, setWords] = useKept('search', '');
  const { data: found, isPlaceholderData } = useSearch(words);
  const searching = words.trim() !== '';
  const list = searching ? (found ?? questions) : questions;
  const item = (href: string) => cn(ITEM, path === href && 'bg-active text-ink hover:bg-active');
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a link that is followed from the keyboard is a click too.
    <nav
      id={SIDEBAR}
      popover="auto"
      aria-label={common('allQuestions')}
      onClick={(e) => (e.target as Element).closest('a') && closeSidebar()}
      className="fixed inset-y-0 left-0 m-0 hidden h-dvh max-h-none w-[272px] shrink-0 flex-col border-0 border-r border-line bg-side p-2 text-ink backdrop:bg-[#0f0f0f66] open:flex md:static md:flex md:h-auto md:w-60"
    >
      <Link href="/" className="flex h-9 items-center gap-2 rounded-md px-2 font-[600] hover:bg-hover">
        <img src="/logo.svg" alt="" className="size-5" />
        Agora
      </Link>
      <div className="mt-2 space-y-px">
        <Link href="/" className={item('/')}>
          <NotePencilIcon size={18} weight="fill" className="shrink-0 text-soft" />
          {t('new')}
        </Link>
        <label
          className={cn(ITEM, 'cursor-text focus-within:bg-paper focus-within:ring-1 focus-within:ring-line-strong')}
        >
          <MagnifyingGlassIcon size={18} weight="bold" className="shrink-0 text-soft" />
          <input
            type="text"
            aria-label={t('search')}
            value={words}
            onChange={(e) => setWords(e.target.value)}
            placeholder={t('search')}
            className="min-w-0 flex-1 bg-transparent font-[500] text-ink outline-none placeholder:text-soft"
          />
          {words && (
            <button
              type="button"
              aria-label={t('clear')}
              onClick={() => setWords('')}
              className="flex size-5 shrink-0 items-center justify-center rounded text-soft hover:bg-hover hover:text-ink"
            >
              <XIcon size={12} weight="bold" />
            </button>
          )}
        </label>
      </div>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        {list ? (
          <>
            <Group title={t('toDecide')} questions={list.filter((q) => q.state !== 'decided')} />
            <Group title={t('decidedOnes')} questions={list.filter((q) => q.state === 'decided')} />
          </>
        ) : (
          [1, 2, 3].map((i) => <Skeleton key={i} className="mx-2 my-3 h-3.5 animate-late" />)
        )}
        <p role="status" className="px-2 text-[13px] text-soft wrap-anywhere">
          {searching && !isPlaceholderData && found?.length === 0 && t('nothingFound', { words: words.trim() })}
        </p>
      </div>

      <div className="mt-2 space-y-px border-t border-line pt-2">
        <Bin />
        <Link href="/settings" className={item(path?.startsWith('/settings') ? path : '/settings')}>
          <GearSixIcon size={18} weight="fill" className="shrink-0 text-soft" />
          {common('settings')}
        </Link>
        {person && <You person={person} />}
      </div>
    </nav>
  );
}

/** Who is signed in, and the way out. */
function You({ person: { id, name } }: { person: Person }) {
  const t = useT('common');
  const leave = useLeave();
  return (
    <Menu
      side="top"
      within={SIDEBAR}
      trigger={
        <button type="button" className={cn(ITEM, 'text-ink data-[state=open]:bg-hover')}>
          <Avatar of={{ who: 'person', id, name }} size={20} className="-mx-px" />
          <span className="flex-1 truncate">{name}</span>
          <CaretUpDownIcon size={14} weight="bold" aria-hidden className="shrink-0 text-icon" />
        </button>
      }
    >
      <MenuItem
        icon={<UserCircleIcon size={16} weight="fill" />}
        onSelect={() => (closeSidebar(), navigate('/settings/account'))}
      >
        {t('yourAccount')}
      </MenuItem>
      <MenuItem icon={<SignOutIcon size={16} weight="bold" />} onSelect={() => leave.mutate()}>
        {t('signOut')}
      </MenuItem>
    </Menu>
  );
}

function Group({ title, questions }: { title: string; questions: QuestionSummary[] }) {
  const t = useT('ask');
  const path = usePath();
  const remove = useDeleteQuestion();
  if (!questions.length) return null;
  return (
    <section aria-label={title} tabIndex={-1} className="mb-4">
      <h2 className="px-2 pb-1 text-xs font-[550] text-faint">{title}</h2>
      <ul className="space-y-px">
        {questions.map((q) => {
          const here = path === `/q/${q.number}`;
          return (
            <li key={q.id} className="group/item relative">
              <Tip label={q.title} side="right">
                <Link
                  href={`/q/${q.number}`}
                  aria-current={here ? 'page' : undefined}
                  className={cn(ITEM, 'group-hover/item:pr-8', here && 'bg-active text-ink hover:bg-active')}
                >
                  <span className="flex w-[18px] shrink-0 justify-center">
                    {q.state === 'debating' ? (
                      <CircleNotchIcon size={14} weight="bold" className="animate-spin text-blue" />
                    ) : (
                      <span
                        className={cn('size-2 rounded-full', q.state === 'decided' ? 'bg-green' : 'bg-[#d9a21b]')}
                      />
                    )}
                  </span>
                  <span className="truncate">{q.title}</span>
                </Link>
              </Tip>
              <button
                type="button"
                aria-label={t('delete', { title: q.title })}
                onClick={() => remove.mutate(q)}
                className="absolute top-1/2 right-1 hidden size-6 -translate-y-1/2 items-center justify-center rounded-[5px] text-icon group-hover/item:flex hover:bg-line-strong hover:text-ink focus-visible:flex pointer-coarse:hidden!"
              >
                <TrashIcon size={15} weight="fill" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What was deleted: it can be read, brought back, or erased for good. */
function Bin() {
  const t = useT('ask');
  const { data: questions = [] } = useDeletedQuestions();
  const [open, setOpen] = useState(false);
  const admin = useAdmin();
  return (
    <>
      <button type="button" className={ITEM} onClick={() => (closeSidebar(), setOpen(true))}>
        <TrashIcon size={18} weight="fill" className="shrink-0 text-soft" />
        {t('bin')}
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={t('bin')}>
        {questions.length ? (
          <>
            <ul className="-mx-2">
              {questions.map((q) => (
                <Deleted key={q.id} question={q} admin={admin} onLeave={() => setOpen(false)} />
              ))}
            </ul>
            {!admin && <p className="mt-3 text-[13px] text-soft">{t('eraseAdmins')}</p>}
          </>
        ) : (
          <p className="text-soft">{t('binEmpty')}</p>
        )}
      </Dialog>
    </>
  );
}

function Deleted({ question: q, admin, onLeave }: { question: QuestionSummary; admin: boolean; onLeave: () => void }) {
  const t = useT('ask');
  const { when } = useDates();
  const { who, name } = useAuthor()(q.deletedBy);
  const common = useT('common');
  const [asking, setAsking] = useState(false);
  const restore = useRestoreQuestion();
  const forget = useForgetQuestion();
  return (
    <li tabIndex={-1} className="flex items-center gap-1 rounded-md py-1 pr-1 pl-2 hover:bg-wash max-md:flex-wrap">
      <div className="mr-auto min-w-0 py-1 max-md:w-full">
        <Link href={`/q/${q.number}`} onClick={onLeave} className="line-clamp-2 wrap-anywhere hover:underline">
          {q.title}
        </Link>
        {who !== 'you' && q.deletedAt && (
          <p className="text-[13px] text-soft">{t('deletedBy', { who, name, when: when(q.deletedAt) })}</p>
        )}
      </div>
      <Button variant="quiet" loading={restore.isPending} onClick={() => restore.mutate(q)}>
        {common('restore')}
      </Button>
      {admin && (
        <Button variant="quiet" onClick={() => setAsking(true)}>
          {t('erase')}
        </Button>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('eraseTitle')}
        text={t('eraseText', { title: q.title, who })}
        action={t('erase')}
        loading={forget.isPending}
        onConfirm={() => forget.mutate(q, { onSuccess: () => setAsking(false) })}
      />
    </li>
  );
}
