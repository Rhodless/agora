import { DotsThreeIcon, KeyIcon, ShieldCheckIcon, ShieldSlashIcon, UserMinusIcon } from '@phosphor-icons/react';
import { AnimatePresence } from 'motion/react';
import { useState } from 'react';
import { Button, IconButton } from '@/components/ui/controls';
import { Avatar, Pill, Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Dialog, Menu, MenuItem } from '@/components/ui/overlay';
import { Row } from '@/components/ui/row';
import { useAdmin, useMe, useNewLink, usePatchPerson, usePeople, useRemovePerson } from '@/lib/client/api';
import { useDates, useT } from '@/lib/i18n';
import type { Person } from '@/lib/types';
import { Command } from './command';
import { Section } from './parts';

/** Everyone who can come in. An admin lets others in, and out. */
export function People() {
  const t = useT('settings');
  const admin = useAdmin();
  const { data } = usePeople();
  const people = data?.filter((p) => !p.removed);
  return (
    <section tabIndex={-1} aria-labelledby="people">
      <h1 id="people" className="title text-balance">
        {people ? t('access', { count: people.length }) : <Skeleton className="my-1 h-7 w-64" />}
      </h1>
      <p className="mt-1.5 text-pretty text-soft">{t(admin ? 'accessText' : 'accessAdmins')}</p>
      {/* Removing someone ends the link: it does not stay on screen. */}
      {admin && <Invite key={data && data.length - people!.length} />}
      <ul className="mt-6 border-b border-line">
        {people ? (
          <AnimatePresence initial={false}>
            {people.map((p) => (
              <PersonRow key={p.id} person={p} admin={admin} />
            ))}
          </AnimatePresence>
        ) : (
          [1, 2, 3].map((i) => (
            <li key={i} aria-busy className="flex animate-late items-center gap-3 border-t border-line py-2.5">
              <Skeleton className="size-8 shrink-0" />
              <div className="space-y-1.5">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-3 w-44" />
              </div>
            </li>
          ))
        )}
      </ul>
    </section>
  );
}

/** One link for everyone. It is only shown here and now: the server does not keep it. */
function Invite() {
  const t = useT('settings');
  const { date } = useDates();
  const link = useNewLink();
  return (
    <Section
      title={t('invite')}
      text={link.data ? t('inviteDone', { date: date(link.data.expiresAt) }) : t('inviteText')}
    >
      {link.data ? (
        <div className="animate-fade">
          <Command text={location.origin + link.data.path} />
        </div>
      ) : (
        <Button variant="primary" loading={link.isPending} onClick={() => link.mutate()}>
          {t('inviteCreate')}
        </Button>
      )}
    </Section>
  );
}

function PersonRow({ person: p, admin }: { person: Person; admin: boolean }) {
  const t = useT('settings');
  const { when } = useDates();
  const self = useMe().data?.person?.id === p.id;
  return (
    <Row>
      <div className="flex items-center gap-3 border-t border-line py-2.5">
        <Avatar of={{ who: 'person', id: p.id, name: p.name }} size={32} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <span className="truncate font-[600]">{p.name}</span>
            {self && <span className="shrink-0 text-soft">{t('self')}</span>}
            {p.admin && <Pill color="blue">{t('admin')}</Pill>}
          </p>
          <p className="truncate text-[13px] text-soft">{p.email}</p>
          {p.seenAt && <p className="text-[13px] text-soft md:hidden">{t('seen', { when: when(p.seenAt) })}</p>}
        </div>
        {p.seenAt && (
          <p className="shrink-0 text-[13px] text-soft max-md:hidden">{t('seen', { when: when(p.seenAt) })}</p>
        )}
        {/* As wide as the button: the dates stay in line. */}
        {admin && <div className="flex w-7 shrink-0">{!self && <Actions person={p} />}</div>}
      </div>
    </Row>
  );
}

/** Not for oneself: there is always an admin, and one's own password is changed in one's account. */
function Actions({ person: p }: { person: Person }) {
  const t = useT('settings');
  const link = useNewLink(p);
  const patch = usePatchPerson();
  const remove = useRemovePerson();
  const [removing, setRemoving] = useState(false);
  const [sending, setSending] = useState(false);
  return (
    <>
      <Menu
        align="end"
        trigger={
          <IconButton label={t('actions', { name: p.name })}>
            <DotsThreeIcon size={18} weight="bold" />
          </IconButton>
        }
      >
        <MenuItem
          icon={<KeyIcon size={16} weight="fill" />}
          onSelect={() => link.mutate(undefined, { onSuccess: () => setSending(true) })}
        >
          {t('newPassword')}
        </MenuItem>
        <MenuItem
          icon={p.admin ? <ShieldSlashIcon size={16} weight="fill" /> : <ShieldCheckIcon size={16} weight="fill" />}
          onSelect={() => patch.mutate({ id: p.id, admin: !p.admin })}
        >
          {t(p.admin ? 'unmakeAdmin' : 'makeAdmin')}
        </MenuItem>
        <MenuItem danger icon={<UserMinusIcon size={16} weight="fill" />} onSelect={() => setRemoving(true)}>
          {t('remove')}
        </MenuItem>
      </Menu>
      <Dialog open={sending} onOpenChange={setSending} title={t('newPasswordTitle', { name: p.name })}>
        <p className="mb-3 text-pretty text-soft">{t('newPasswordText')}</p>
        {link.data && <Command text={location.origin + link.data.path} />}
      </Dialog>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('removeTitle', { name: p.name })}
        text={t('removePersonText')}
        action={t('remove')}
        loading={remove.isPending}
        onConfirm={() => remove.mutate(p.id, { onSettled: () => setRemoving(false) })}
      />
    </>
  );
}
