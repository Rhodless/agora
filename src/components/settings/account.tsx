'use client';

import { EyeIcon, EyeSlashIcon } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { Button, Field, IconButton, Input } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { Dialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { type ApiError, api, keys, useMe, usePatchMe, useUsers } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { TAG_CLASS, TAG_COLORS, type TagColor } from '@/lib/labels';
import { PASSWORD_MIN, type User } from '@/lib/types';
import { AutoField, LoadError, PageHead, Row, SaveMark, useSave } from './parts';

const COLOR_NAME: Record<TagColor, string> = {
  gray: 'Gris', brown: 'Marron', orange: 'Orange', yellow: 'Jaune', green: 'Vert', blue: 'Bleu', purple: 'Violet', pink: 'Rose', red: 'Rouge',
};

export function AccountSettings() {
  const me = useMe();
  const users = useUsers();
  return (
    <>
      <PageHead title="Mon compte">Votre nom et votre pastille sont visibles par toute l’équipe.</PageHead>
      {me.data && !users.isPending ? (
        <Account me={me.data} />
      ) : me.error ? (
        <LoadError error={me.error} retry={() => void me.refetch()} busy={me.isFetching} />
      ) : (
        <AccountSkeleton />
      )}
    </>
  );
}

function useMyField(me: User) {
  const qc = useQueryClient();
  const patch = usePatchMe();
  const { state, run } = useSave();
  const save = (v: { name?: string; color?: string }) => {
    // La pastille lit l'annuaire, le reste lit `me` : les deux changent ensemble.
    const write = (p: Partial<User>) => {
      qc.setQueryData<User>(keys.me, (u) => u && { ...u, ...p });
      qc.setQueryData<User[]>(keys.users, (l) => l?.map((u) => (u.id === me.id ? { ...u, ...p } : u)));
    };
    const before = v.name === undefined ? { color: me.color } : { name: me.name };
    return run(() => write(v), () => write(before), () => patch.mutateAsync(v));
  };
  return { state, save };
}

function Account({ me }: { me: User }) {
  const name = useMyField(me);
  const color = useMyField(me);
  const [password, setPassword] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const signOut = async () => {
    setLeaving(true);
    try {
      await api('/auth/logout', { body: {} });
      // Chargement complet : le cache de la session disparaît avec elle.
      location.href = '/connexion';
    } catch (e) {
      setLeaving(false);
      toast.error((e as Error).message);
    }
  };

  return (
    <>
      <Row label="Nom" hint="Celui que vos collègues voient et mentionnent." mark={<SaveMark state={name.state} />}>
        <AutoField aria-label="Nom" autoComplete="name" required maxLength={80} value={me.name} onSave={(v) => name.save({ name: v })} className="@lg:w-64" />
      </Row>

      <Row label="Pastille" hint="Votre initiale sur la couleur de votre choix." mark={<SaveMark state={color.state} />}>
        <div className="flex items-center gap-4">
          <ActorAvatar kind="user" id={me.id} size={40} className="transition-colors duration-150" />
          <div role="radiogroup" aria-label="Couleur de la pastille" className="flex flex-wrap gap-1.5">
            {TAG_COLORS.map((c) => (
              <label key={c} title={COLOR_NAME[c]} className="relative cursor-pointer">
                <input type="radio" name="color" aria-label={COLOR_NAME[c]} checked={me.color === c} onChange={() => void color.save({ color: c })} className="peer sr-only" />
                <span
                  className={cn(
                    TAG_CLASS[c],
                    'block size-6 rounded-md shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-shadow duration-100 hover:shadow-[inset_0_0_0_1px_var(--color-faint)] peer-checked:shadow-[0_0_0_2px_var(--color-paper),0_0_0_4px_var(--color-blue)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-blue',
                  )}
                />
              </label>
            ))}
          </div>
        </div>
      </Row>

      <Row label="Adresse" hint="Elle sert à vous connecter et ne se modifie pas.">
        <p className="text-sm break-all">{me.email}</p>
      </Row>

      <Row label="Rôle" hint={me.role === 'admin' ? 'Vous gérez les membres, les agents et les débats.' : 'Seul un administrateur peut changer votre rôle.'}>
        <p className="text-sm">{me.role === 'admin' ? 'Administrateur' : 'Membre'}</p>
      </Row>

      <Row label="Mot de passe" hint="Le changer vous déconnecte de vos autres appareils.">
        <Button onClick={() => setPassword(true)}>Changer le mot de passe</Button>
      </Row>

      <Row label="Session" hint="Vous restez connecté 30 jours sur cet appareil.">
        <Button loading={leaving} onClick={() => void signOut()}>Se déconnecter</Button>
      </Row>

      <PasswordDialog open={password} onOpenChange={setPassword} email={me.email} />
    </>
  );
}

function PasswordDialog({ open, onOpenChange, email }: { open: boolean; onOpenChange: (o: boolean) => void; email: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Changer le mot de passe" className="max-w-[400px]">
      {/* Monté avec la fenêtre : rien de ce qui a été saisi ne reste en mémoire une fois fermée. */}
      <PasswordForm email={email} onDone={() => onOpenChange(false)} />
    </Dialog>
  );
}

function PasswordForm({ email, onDone }: { email: string; onDone: () => void }) {
  const currentRef = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [visible, setVisible] = useState(false);
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  // Hors de `usePatchMe`, qui dit toute erreur en toast : un mot de passe refusé se corrige dans son champ.
  const change = useMutation({
    mutationFn: () => api('/me', { method: 'PATCH', body: { password: { current, next } } }),
    onSuccess: () => {
      toast.ok('Mot de passe changé');
      onDone();
    },
    onError: (e: ApiError) => {
      if (e.status !== 400) return toast.error(e.message);
      setErrors({ current: e.message });
      currentRef.current?.focus();
      currentRef.current?.select();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (next.length < PASSWORD_MIN) return setErrors({ next: `Choisissez au moins ${PASSWORD_MIN} caractères.` });
    if (next === current) return setErrors({ next: 'Choisissez un mot de passe différent de l’actuel.' });
    change.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4 pb-1">
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      <Field label="Mot de passe actuel" error={errors.current}>
        <Input
          ref={currentRef}
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          aria-invalid={!!errors.current || undefined}
          value={current}
          onChange={(e) => {
            setCurrent(e.target.value);
            setErrors({});
          }}
        />
      </Field>
      <Field label="Nouveau mot de passe" hint={`Au moins ${PASSWORD_MIN} caractères.`} error={errors.next}>
        <span className="relative block">
          <Input
            type={visible ? 'text' : 'password'}
            autoComplete="new-password"
            required
            aria-invalid={!!errors.next || undefined}
            value={next}
            onChange={(e) => {
              setNext(e.target.value);
              setErrors({});
            }}
            className="pr-9"
          />
          <IconButton label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'} size={24} className="absolute top-1 right-1" onClick={() => setVisible(!visible)}>
            {visible ? <EyeSlashIcon size={16} weight="fill" /> : <EyeIcon size={16} weight="fill" />}
          </IconButton>
        </span>
      </Field>
      <div className="flex justify-end gap-2 pt-1">
        <Button onClick={onDone}>Annuler</Button>
        <Button type="submit" variant="primary" loading={change.isPending} disabled={!current || !next}>Changer le mot de passe</Button>
      </div>
    </form>
  );
}

const AccountSkeleton = () => (
  <div aria-busy>
    {['w-64 h-8', 'w-72 h-10', 'w-44', 'w-28', 'w-48 h-8', 'w-32 h-8'].map((c, i) => (
      <div key={i} className="flex flex-col gap-2 border-b border-line py-4 last:border-b-0 @lg:min-h-[75px] @lg:flex-row @lg:items-center @lg:justify-between">
        <div className="space-y-2">
          <Skeleton className="w-24" />
          <Skeleton className="h-3.5 w-60" />
        </div>
        <Skeleton className={cn('max-w-full', c)} />
      </div>
    ))}
  </div>
);
