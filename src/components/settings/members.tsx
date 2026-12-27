'use client';

import {
  ArrowCounterClockwiseIcon, CaretDownIcon, DotsThreeIcon, LinkSimpleIcon, MagnifyingGlassIcon, PencilSimpleIcon, PlusIcon, ProhibitIcon, TrashIcon, UserCircleIcon,
} from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { Button, Field, IconButton, Input } from '@/components/ui/controls';
import { ActorAvatar, Pill, Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Dialog, Menu, MenuItem, MenuSeparator, Tip } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useDeleteUser, useMe, usePatchUser, useUserLink, useUsers } from '@/lib/client/api';
import { fold } from '@/lib/fold';
import { formatAgo, type TagColor } from '@/lib/labels';
import { ADMIN_EMAIL, type Role, type User, type UserStatus } from '@/lib/types';
import { InviteDialog, LinkDialog } from './invite';
import { LoadError, PageHead, ReadOnlyNote } from './parts';

const ROLE: Record<Role, string> = { admin: 'Administrateur', member: 'Membre' };
const STATE: Record<UserStatus, { label: string; color: TagColor }> = {
  active: { label: 'Actif', color: 'green' },
  invited: { label: 'Invité', color: 'yellow' },
  disabled: { label: 'Désactivé', color: 'gray' },
};

type Action = 'rename' | 'disable' | 'enable' | 'remove';

export function MembersSettings() {
  const me = useMe();
  const users = useUsers();
  const admin = me.data?.role === 'admin';
  const [inviting, setInviting] = useState(false);
  const [q, setQ] = useState('');
  // `open` est séparé de la cible pour que le texte reste en place pendant l'animation de fermeture.
  const [target, setTarget] = useState<{ action: Action; user: User } | null>(null);
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<{ user: User; link: string } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const patch = usePatchUser();
  const remove = useDeleteUser();

  const list = users.data ?? [];
  const shown = list.filter((u) => fold(`${u.name} ${u.email}`).includes(fold(q.trim())));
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

  return (
    <>
      <PageHead
        title="Membres"
        action={admin && <Button variant="primary" onClick={() => setInviting(true)}><PlusIcon size={14} weight="bold" />Inviter</Button>}
      >
        Seules les adresses @example.com peuvent entrer, sur invitation d’un administrateur.
      </PageHead>
      {me.data && !admin && <ReadOnlyNote>Vous consultez l’annuaire. Seul un administrateur peut inviter ou modifier un membre.</ReadOnlyNote>}

      {list.length > 8 && (
        <div className="relative mb-3 @md:max-w-72">
          <MagnifyingGlassIcon size={14} weight="bold" className="pointer-events-none absolute top-[9px] left-2.5 pointer-coarse:top-[13px] text-faint" />
          <Input type="search" aria-label="Rechercher un membre" placeholder="Rechercher un membre" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
        </div>
      )}

      {!ready && error ? (
        <LoadError error={error} retry={() => void Promise.all([users.refetch(), me.refetch()])} busy={users.isFetching || me.isFetching} />
      ) : (
        <table className="w-full text-left text-sm" aria-busy={!ready}>
          <thead>
            <tr className="border-b border-line text-[13px] text-soft [&>th]:py-2 [&>th]:pr-3 [&>th]:font-[400] [&>th]:whitespace-nowrap">
              <th>Nom</th>
              <th className="hidden @2xl:table-cell">Adresse</th>
              <th>Rôle</th>
              <th className="hidden @md:table-cell">État</th>
              <th className="hidden @2xl:table-cell">Dernière activité</th>
              {admin && <th className="w-7 pr-0!"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {ready
              ? shown.map((u) => (
                  <MemberRow key={u.id} user={u} me={me.data!} onAction={(a) => act(a, u)} onLink={(l) => { setLink({ user: u, link: l }); setLinkOpen(true); }} />
                ))
              : [0, 1, 2, 3].map((i) => <SkeletonRow key={i} />)}
          </tbody>
        </table>
      )}
      {ready && q.trim() && !shown.length && (
        <p className="py-8 text-center text-sm text-soft">
          Aucun membre ne correspond à « {q.trim()} ». <button type="button" className="rounded font-[550] text-blue-ink hover:underline" onClick={() => setQ('')}>Effacer la recherche</button>
        </p>
      )}

      <InviteDialog open={inviting} onOpenChange={setInviting} members={list} />
      {link && <LinkDialog open={linkOpen} onOpenChange={setLinkOpen} user={link.user} link={link.link} />}

      <Dialog open={is('rename')} onOpenChange={setOpen} title={`Renommer ${name}`} className="max-w-[400px]">
        {target && <RenameForm user={target.user} onCancel={() => setOpen(false)} onDone={done('Membre renommé')} />}
      </Dialog>
      <ConfirmDialog
        open={is('disable')}
        onOpenChange={setOpen}
        title={`Désactiver ${name} ?`}
        description="Ce compte est déconnecté partout et ne peut plus entrer. Ses messages et ses votes restent."
        action="Désactiver"
        loading={patch.isPending}
        onConfirm={() => target && patch.mutate({ id: target.user.id, status: 'disabled' }, { onSuccess: done('Compte désactivé') })}
      />
      <ConfirmDialog
        open={is('enable')}
        onOpenChange={setOpen}
        title={`Réactiver ${name} ?`}
        description="Ce compte pourra se connecter à nouveau avec son mot de passe habituel."
        action="Réactiver"
        danger={false}
        loading={patch.isPending}
        onConfirm={() => target && patch.mutate({ id: target.user.id, status: 'active' }, { onSuccess: done('Compte réactivé') })}
      />
      <ConfirmDialog
        open={is('remove')}
        onOpenChange={setOpen}
        title={`Supprimer l’invitation de ${name} ?`}
        description="Son lien ne marchera plus. Vous pourrez inviter cette adresse à nouveau."
        action="Supprimer l’invitation"
        loading={remove.isPending}
        onConfirm={() => target && remove.mutate(target.user.id, { onSuccess: done('Invitation supprimée') })}
      />
    </>
  );
}

function MemberRow({ user, me, onAction, onLink }: { user: User; me: User; onAction: (a: Action) => void; onLink: (link: string) => void }) {
  const state = STATE[user.status];
  return (
    <tr className="border-b border-line [&>td]:py-2 [&>td]:pr-3">
      <td className="w-full max-w-0 @2xl:w-auto @2xl:max-w-48">
        <div className="flex items-center gap-2.5">
          <ActorAvatar kind="user" id={user.id} size={28} />
          <div className="min-w-0">
            <p className="truncate font-[550]">
              {user.name}
              {user.id === me.id && <span className="font-[400] text-soft"> (vous)</span>}
            </p>
            <p className="truncate text-[13px] text-soft @2xl:hidden">{user.email}</p>
            {user.status !== 'active' && <p className="text-[13px] text-soft @md:hidden">{state.label}</p>}
          </div>
        </div>
      </td>
      <td className="hidden max-w-56 truncate text-soft @2xl:table-cell">{user.email}</td>
      <td className="whitespace-nowrap"><RoleCell user={user} me={me} /></td>
      <td className="hidden @md:table-cell"><Pill dot color={state.color}>{state.label}</Pill></td>
      <td className="hidden whitespace-nowrap text-soft @2xl:table-cell">{user.lastSeenAt ? formatAgo(user.lastSeenAt) : 'Jamais'}</td>
      {me.role === 'admin' && <td className="w-7 pr-0!"><MemberMenu user={user} me={me} onAction={onAction} onLink={onLink} /></td>}
    </tr>
  );
}

function RoleCell({ user, me }: { user: User; me: User }) {
  const patch = usePatchUser();
  if (me.role !== 'admin') return <span className="text-soft">{ROLE[user.role]}</span>;
  const self = user.id === me.id;
  const locked =
    user.email === ADMIN_EMAIL
      ? self ? 'Ce compte reste toujours administrateur.' : `Seul ${ADMIN_EMAIL} peut modifier ce compte.`
      : self ? 'Un autre administrateur peut changer votre rôle.' : null;
  if (locked) return <Tip label={locked}><span tabIndex={0} className="rounded text-soft">{ROLE[user.role]}</span></Tip>;
  const set = (role: Role) => {
    if (role !== user.role) patch.mutate({ id: user.id, role }, { onSuccess: () => toast.ok(`${user.name} est maintenant ${ROLE[role].toLowerCase()}`) });
  };
  return (
    <Menu
      trigger={
        <Button variant="ghost" size="sm" loading={patch.isPending} aria-label={`Rôle de ${user.name} : ${ROLE[user.role]}`} className="-ml-2 px-2 text-sm font-[400]">
          {ROLE[user.role]}
          <CaretDownIcon size={12} weight="bold" className="text-faint" />
        </Button>
      }
    >
      <MenuItem checked={user.role === 'admin'} onSelect={() => set('admin')}>Administrateur</MenuItem>
      <MenuItem checked={user.role === 'member'} onSelect={() => set('member')}>Membre</MenuItem>
    </Menu>
  );
}

function MemberMenu({ user, me, onAction, onLink }: { user: User; me: User; onAction: (a: Action) => void; onLink: (link: string) => void }) {
  const router = useRouter();
  const link = useUserLink();
  const self = user.id === me.id;
  // Le compte principal ne se modifie que par lui-même : pas de menu, le rôle en donne la raison.
  if (user.email === ADMIN_EMAIL && !self) return null;
  return (
    <Menu
      align="end"
      trigger={<IconButton label={`Actions pour ${user.name}`} aria-busy={link.isPending || undefined} className="aria-busy:text-line-strong"><DotsThreeIcon size={18} weight="bold" /></IconButton>}
    >
      {self ? (
        <MenuItem icon={<UserCircleIcon size={16} weight="fill" />} onSelect={() => router.push('/reglages')}>Ouvrir mon compte</MenuItem>
      ) : (
        <>
          <MenuItem icon={<PencilSimpleIcon size={16} weight="fill" />} onSelect={() => onAction('rename')}>Renommer</MenuItem>
          {user.status !== 'disabled' && (
            // C'est la ligne qui attend, pas le bouton du menu : désactivé, il ne reprendrait pas le focus et la fenêtre du lien ne saurait où le rendre.
            <MenuItem disabled={link.isPending} icon={<LinkSimpleIcon size={16} weight="bold" />} onSelect={() => link.mutate(user.id, { onSuccess: (r) => onLink(r.link) })}>
              {user.status === 'invited' ? 'Nouveau lien d’invitation' : 'Lien de nouveau mot de passe'}
            </MenuItem>
          )}
          <MenuSeparator />
          {user.status === 'active' && <MenuItem danger icon={<ProhibitIcon size={16} weight="bold" />} onSelect={() => onAction('disable')}>Désactiver</MenuItem>}
          {user.status === 'disabled' && <MenuItem icon={<ArrowCounterClockwiseIcon size={16} weight="bold" />} onSelect={() => onAction('enable')}>Réactiver</MenuItem>}
          {user.status === 'invited' && <MenuItem danger icon={<TrashIcon size={16} weight="fill" />} onSelect={() => onAction('remove')}>Supprimer l’invitation</MenuItem>}
        </>
      )}
    </Menu>
  );
}

function RenameForm({ user, onCancel, onDone }: { user: User; onCancel: () => void; onDone: () => void }) {
  const patch = usePatchUser();
  const [name, setName] = useState(user.name);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    patch.mutate({ id: user.id, name: name.trim() }, { onSuccess: onDone });
  };
  return (
    <form onSubmit={submit} className="space-y-4 pb-1">
      <Field label="Nom">
        <Input autoFocus maxLength={80} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant="primary" loading={patch.isPending} disabled={!name.trim() || name.trim() === user.name}>Renommer</Button>
      </div>
    </form>
  );
}

const SkeletonRow = () => (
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
    <td className="hidden @2xl:table-cell"><Skeleton className="w-40" /></td>
    <td><Skeleton className="w-24" /></td>
    <td className="hidden @md:table-cell"><Skeleton className="h-5 w-16 rounded-full" /></td>
    <td className="hidden @2xl:table-cell"><Skeleton className="w-20" /></td>
  </tr>
);
