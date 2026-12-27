'use client';

import {
  ArrowCounterClockwiseIcon,
  CaretDownIcon,
  DotsThreeIcon,
  EnvelopeSimpleIcon,
  LinkSimpleIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlusIcon,
  ProhibitIcon,
  TrashIcon,
  UserCircleIcon,
} from '@phosphor-icons/react';
import { type FormEvent, useState } from 'react';
import { useLocale } from 'use-intl';
import { Button, Field, IconButton, Input } from '@/components/ui/controls';
import { ActorAvatar, Empty, Pill, Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Dialog, Menu, MenuItem, MenuSeparator, Tip } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useDeleteUser, useInstance, useMe, usePatchUser, useUserLink, useUsers } from '@/lib/client/api';
import type { TagColor } from '@/lib/colors';
import { fold } from '@/lib/fold';
import { useDates, useT } from '@/lib/i18n';
import { Link, navigate } from '@/lib/router';
import type { InviteLink, Role, User, UserStatus } from '@/lib/types';
import { InviteDialog, LinkDialog } from './invite';
import { LoadError, PageHead, ReadOnlyNote } from './parts';
import { joinsByDomain } from './rules';

const STATE_COLOR: Record<UserStatus, TagColor> = { active: 'green', invited: 'yellow', disabled: 'gray' };

type Action = 'rename' | 'disable' | 'enable' | 'remove';

export function MembersSettings() {
  const t = useT('settings.members');
  const s = useT('settings');
  const locale = useLocale();
  const me = useMe();
  const users = useUsers();
  const signIn = useInstance().data?.signIn;
  const admin = me.data?.role === 'admin';
  const [inviting, setInviting] = useState(false);
  const [q, setQ] = useState('');
  // `open` is apart from the target so that the text stays in place while the dialog closes.
  const [target, setTarget] = useState<{ action: Action; user: User } | null>(null);
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<{ user: User; sent: InviteLink } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const patch = usePatchUser();
  const remove = useDeleteUser();

  const list = users.data ?? [];
  const shown = list.filter((u) => fold(`${u.name} ${u.email ?? ''}`).includes(fold(q.trim())));
  const is = (a: Action) => open && target?.action === a;
  const name = target?.user.name ?? '';
  const act = (action: Action, user: User) => {
    setTarget({ action, user });
    setOpen(true);
  };
  const done = (text: string) => () => {
    setOpen(false);
    toast.ok(text);
  };
  const ready = users.data && me.data;
  const error = users.error ?? me.error;

  // Without accounts there is nobody to list: what opens this page is a choice made elsewhere.
  if (signIn?.mode === 'none')
    return (
      <>
        <PageHead title={t('title')} />
        <div className="border-y border-line">
          <Empty
            title={t('aloneTitle')}
            action={
              <Button variant="primary" onClick={() => navigate('/settings/sign-in')}>
                {t('aloneAction')}
              </Button>
            }
          >
            {t('aloneText')}
          </Empty>
        </div>
      </>
    );

  const domains = signIn?.domains.length
    ? new Intl.ListFormat(locale, { type: 'disjunction' }).format(signIn.domains)
    : null;
  return (
    <>
      <PageHead
        title={t('title')}
        action={
          admin && (
            <Button variant="primary" onClick={() => setInviting(true)}>
              <PlusIcon size={14} weight="bold" />
              {t('invite')}
            </Button>
          )
        }
      >
        {signIn && domains && (joinsByDomain(signIn) ? t('leadDomain', { domains }) : t('leadInvite', { domains }))}
        {signIn && !domains && t('leadAny')}{' '}
        {admin && (
          <Link href="/settings/sign-in" className="rounded font-[550] text-blue-ink hover:underline">
            {t('changeWho')}
          </Link>
        )}
      </PageHead>
      {me.data && !admin && <ReadOnlyNote>{t('readOnly')}</ReadOnlyNote>}

      {list.length > 8 && (
        <div className="relative mb-3 @md:max-w-72">
          <MagnifyingGlassIcon
            size={14}
            weight="bold"
            className="pointer-events-none absolute top-[9px] left-2.5 pointer-coarse:top-[13px] text-faint"
          />
          <Input
            type="search"
            aria-label={t('search')}
            placeholder={t('search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="pl-8"
          />
        </div>
      )}

      {!ready && error ? (
        <LoadError
          error={error}
          retry={() => void Promise.all([users.refetch(), me.refetch()])}
          busy={users.isFetching || me.isFetching}
        />
      ) : ready && q.trim() && !shown.length ? (
        // Without the table: with no row to hold them, its columns would slide.
        <p className="py-8 text-center text-sm text-soft">
          {t('noMatch', { q: q.trim() })}{' '}
          <button type="button" className="rounded font-[550] text-blue-ink hover:underline" onClick={() => setQ('')}>
            {t('clearSearch')}
          </button>
        </p>
      ) : (
        // `tabIndex`: takes the focus when the row that opened a dialog is gone.
        <table tabIndex={-1} className="w-full text-left text-sm outline-none" aria-busy={!ready}>
          <thead>
            <tr className="border-b border-line text-[13px] text-soft [&>th]:py-2 [&>th]:pr-3 [&>th]:font-[400] [&>th]:whitespace-nowrap">
              <th>{s('name')}</th>
              <th className="hidden @2xl:table-cell">{s('email')}</th>
              <th>{s('role')}</th>
              <th className="hidden @md:table-cell">{t('state')}</th>
              <th className="hidden @2xl:table-cell">{t('lastSeen')}</th>
              {admin && (
                <th className="w-7 pr-0!">
                  <span className="sr-only">{t('actions')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {ready
              ? shown.map((u) => (
                  <MemberRow
                    key={u.id}
                    user={u}
                    me={me.data!}
                    onAction={(a) => act(a, u)}
                    mailed={!!signIn?.emailCodes}
                    onLink={(sent) => {
                      setLink({ user: u, sent });
                      setLinkOpen(true);
                    }}
                  />
                ))
              : [0, 1, 2, 3].map((i) => <MemberSkeleton key={i} />)}
          </tbody>
        </table>
      )}

      {signIn && <InviteDialog open={inviting} onOpenChange={setInviting} members={list} signIn={signIn} />}
      {link && <LinkDialog open={linkOpen} onOpenChange={setLinkOpen} user={link.user} sent={link.sent} />}

      <Dialog open={is('rename')} onOpenChange={setOpen} title={t('renameTitle', { name })} className="max-w-[400px]">
        {target && <RenameForm user={target.user} onCancel={() => setOpen(false)} onDone={done(t('renamed'))} />}
      </Dialog>
      <ConfirmDialog
        open={is('disable')}
        onOpenChange={setOpen}
        title={t('disableTitle', { name })}
        description={t('disableText')}
        action={t('disable')}
        loading={patch.isPending}
        onConfirm={() =>
          target && patch.mutate({ id: target.user.id, status: 'disabled' }, { onSuccess: done(t('disabled')) })
        }
      />
      <ConfirmDialog
        open={is('enable')}
        onOpenChange={setOpen}
        title={t('enableTitle', { name })}
        description={t('enableText')}
        action={t('enable')}
        danger={false}
        loading={patch.isPending}
        onConfirm={() =>
          target && patch.mutate({ id: target.user.id, status: 'active' }, { onSuccess: done(t('enabled')) })
        }
      />
      <ConfirmDialog
        open={is('remove')}
        onOpenChange={setOpen}
        title={t('removeTitle', { name })}
        description={t('removeText')}
        action={t('remove')}
        loading={remove.isPending}
        onConfirm={() => target && remove.mutate(target.user.id, { onSuccess: done(t('removed')) })}
      />
    </>
  );
}

interface RowProps {
  user: User;
  me: User;
  /** Links leave by email; otherwise they are shown to be passed on. */
  mailed: boolean;
  onAction: (a: Action) => void;
  onLink: (sent: InviteLink) => void;
}

function MemberRow(p: RowProps) {
  const { user, me } = p;
  const t = useT('settings.members');
  const { ago } = useDates();
  return (
    <tr className="border-b border-line [&>td]:py-2 [&>td]:pr-3">
      <td className="w-full max-w-0 @2xl:w-auto @2xl:max-w-48">
        <div className="flex items-center gap-2.5">
          <ActorAvatar kind="user" id={user.id} size={28} />
          <div className="min-w-0">
            <p className="truncate font-[550]">
              {user.id === me.id
                ? t.rich('you', { name: user.name, soft: (x) => <span className="font-[400] text-soft">{x}</span> })
                : user.name}
            </p>
            <p className="truncate text-[13px] text-soft @2xl:hidden">{user.email}</p>
            {user.status !== 'active' && (
              <p className="text-[13px] text-soft @md:hidden">{t(`states.${user.status}`)}</p>
            )}
          </div>
        </div>
      </td>
      <td className="hidden max-w-56 truncate text-soft @2xl:table-cell">{user.email}</td>
      <td className="whitespace-nowrap">
        <RoleCell user={user} me={me} />
      </td>
      <td className="hidden @md:table-cell">
        <Pill dot color={STATE_COLOR[user.status]}>
          {t(`states.${user.status}`)}
        </Pill>
      </td>
      <td className="hidden whitespace-nowrap text-soft @2xl:table-cell">
        {user.lastSeenAt ? ago(user.lastSeenAt) : t('never')}
      </td>
      {me.role === 'admin' && (
        <td className="w-7 pr-0!">
          <MemberMenu {...p} />
        </td>
      )}
    </tr>
  );
}

function RoleCell({ user, me }: { user: User; me: User }) {
  const t = useT('settings.members');
  const c = useT('common');
  const patch = usePatchUser();
  const role = c(`role.${user.role}`);
  if (me.role !== 'admin') return <span className="text-soft">{role}</span>;
  const self = user.id === me.id;
  const locked = user.owner
    ? self
      ? t('ownerSelf')
      : t('ownerOnly', { name: user.name })
    : self
      ? t('roleSelf')
      : null;
  if (locked)
    return (
      <Tip label={locked}>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard has to reach its explanation. */}
        <span tabIndex={0} className="rounded text-soft">
          {role}
        </span>
      </Tip>
    );
  const set = (next: Role) => {
    if (next !== user.role)
      patch.mutate(
        { id: user.id, role: next },
        { onSuccess: () => toast.ok(t(next === 'admin' ? 'nowAdmin' : 'nowMember', { name: user.name })) },
      );
  };
  return (
    <Menu
      trigger={
        <Button
          variant="ghost"
          size="sm"
          loading={patch.isPending}
          aria-label={t('roleOf', { name: user.name, role })}
          className="-ml-2 px-2 text-sm font-[400]"
        >
          {role}
          <CaretDownIcon size={12} weight="bold" className="text-icon" />
        </Button>
      }
    >
      {(['admin', 'member'] as const).map((r) => (
        <MenuItem key={r} checked={user.role === r} onSelect={() => set(r)}>
          {c(`role.${r}`)}
        </MenuItem>
      ))}
    </Menu>
  );
}

function MemberMenu({ user, me, mailed, onAction, onLink }: RowProps) {
  const t = useT('settings.members');
  const link = useUserLink();
  const self = user.id === me.id;
  // Nobody else edits the owner: no menu, the role says why.
  if (user.owner && !self) return null;
  const kind = user.status === 'invited' ? 'invite' : 'reset';
  const send = () =>
    link.mutate(user.id, {
      onSuccess: (r) => (r.emailed ? toast.ok(t('linkEmailed', { email: user.email ?? user.name })) : onLink(r)),
    });
  return (
    <Menu
      align="end"
      trigger={
        <IconButton
          label={t('actionsFor', { name: user.name })}
          aria-busy={link.isPending || undefined}
          className="aria-busy:text-line-strong"
        >
          <DotsThreeIcon size={18} weight="bold" />
        </IconButton>
      }
    >
      {self ? (
        <MenuItem icon={<UserCircleIcon size={16} weight="fill" />} onSelect={() => navigate('/settings/account')}>
          {t('openAccount')}
        </MenuItem>
      ) : (
        <>
          <MenuItem icon={<PencilSimpleIcon size={16} weight="fill" />} onSelect={() => onAction('rename')}>
            {t('rename')}
          </MenuItem>
          {user.status !== 'disabled' && (
            // The row waits, not the menu's button: disabled, it would not take the focus back and the link dialog
            // would not know where to return it.
            <MenuItem
              disabled={link.isPending}
              icon={
                mailed ? <EnvelopeSimpleIcon size={16} weight="fill" /> : <LinkSimpleIcon size={16} weight="bold" />
              }
              onSelect={send}
            >
              {t(`${kind}${mailed ? 'Mail' : 'Link'}`)}
            </MenuItem>
          )}
          <MenuSeparator />
          {user.status === 'active' && (
            <MenuItem danger icon={<ProhibitIcon size={16} weight="bold" />} onSelect={() => onAction('disable')}>
              {t('disable')}
            </MenuItem>
          )}
          {user.status === 'disabled' && (
            <MenuItem icon={<ArrowCounterClockwiseIcon size={16} weight="bold" />} onSelect={() => onAction('enable')}>
              {t('enable')}
            </MenuItem>
          )}
          {user.status === 'invited' && (
            <MenuItem danger icon={<TrashIcon size={16} weight="fill" />} onSelect={() => onAction('remove')}>
              {t('remove')}
            </MenuItem>
          )}
        </>
      )}
    </Menu>
  );
}

function RenameForm({ user, onCancel, onDone }: { user: User; onCancel: () => void; onDone: () => void }) {
  const t = useT('settings.members');
  const s = useT('settings');
  const c = useT('common');
  const patch = usePatchUser();
  const [name, setName] = useState(user.name);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    patch.mutate({ id: user.id, name: name.trim() }, { onSuccess: onDone });
  };
  return (
    <form onSubmit={submit} className="space-y-4 pb-1">
      <Field label={s('name')}>
        <Input
          autoFocus
          maxLength={80}
          value={name}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{c('cancel')}</Button>
        <Button
          type="submit"
          variant="primary"
          loading={patch.isPending}
          disabled={!name.trim() || name.trim() === user.name}
        >
          {t('rename')}
        </Button>
      </div>
    </form>
  );
}

const MemberSkeleton = () => (
  <tr className="border-b border-line [&>td]:py-2 [&>td]:pr-3">
    <td className="w-full @2xl:w-auto">
      <div className="flex items-center gap-2.5">
        <Skeleton className="size-7 shrink-0" />
        <div className="space-y-2">
          <Skeleton className="w-32" />
          <Skeleton className="w-40 @2xl:hidden" />
        </div>
      </div>
    </td>
    <td className="hidden @2xl:table-cell">
      <Skeleton className="w-40" />
    </td>
    <td>
      <Skeleton className="w-24" />
    </td>
    <td className="hidden @md:table-cell">
      <Skeleton className="h-5 w-16 rounded-full" />
    </td>
    <td className="hidden @2xl:table-cell">
      <Skeleton className="w-20" />
    </td>
  </tr>
);
