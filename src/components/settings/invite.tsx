'use client';

import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import { type FormEvent, useRef, useState } from 'react';
import { Button, Field, Input } from '@/components/ui/controls';
import { Dialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useInvite } from '@/lib/client/api';
import { EMAIL_DOMAIN, type Role, type User } from '@/lib/types';

/** « marie.dupont-morel » donne « Marie Dupont Morel ». */
const nameFrom = (local: string) =>
  local
    .split(/[._+-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');

export function InviteDialog({ open, onOpenChange, members }: { open: boolean; onOpenChange: (o: boolean) => void; members: User[] }) {
  const [sent, setSent] = useState<{ user: User; link: string } | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSent(null); // à l'ouverture et non à la fermeture : le lien reste affiché pendant l'animation de sortie
  }
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={sent ? 'Lien d’invitation' : 'Inviter un membre'}
      description={sent ? `${sent.user.name} (${sent.user.email}) pourra choisir son mot de passe.` : 'La personne choisira son mot de passe avec un lien que vous lui transmettrez.'}
    >
      {sent ? (
        <LinkPanel link={sent.link} onClose={() => onOpenChange(false)} />
      ) : (
        <InviteForm members={members} onCancel={() => onOpenChange(false)} onSent={setSent} />
      )}
    </Dialog>
  );
}

function InviteForm({ members, onCancel, onSent }: { members: User[]; onCancel: () => void; onSent: (r: { user: User; link: string }) => void }) {
  const invite = useInvite();
  const [local, setLocal] = useState('');
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const [role, setRole] = useState<Role>('member');
  const [error, setError] = useState<string | null>(null);

  const type = (raw: string) => {
    // Une adresse collée en entier perd son suffixe, déjà affiché à droite du champ.
    const v = raw.trim().toLowerCase().replace(`@${EMAIL_DOMAIN}`, '');
    setLocal(v);
    setError(v.includes('@') ? `Seules les adresses @${EMAIL_DOMAIN} peuvent être invitées.` : null);
    if (!named) setName(nameFrom(v.split('@')[0]));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const email = `${local}@${EMAIL_DOMAIN}`;
    if (local.includes('@')) return;
    if (!/^[a-z0-9._%+-]+$/.test(local)) return setError('Cette adresse contient un caractère interdit.');
    if (members.some((m) => m.email.toLowerCase() === email)) return setError(`${email} a déjà un compte.`);
    invite.mutate({ email, name: name.trim(), role }, { onSuccess: onSent });
  };

  return (
    <form onSubmit={submit} className="space-y-4 pb-1">
      <Field label="Adresse" error={error}>
        <span className="relative block">
          <Input autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="prenom.nom" aria-invalid={!!error || undefined} value={local} onChange={(e) => type(e.target.value)} className="pr-24" />
          <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm text-soft">@{EMAIL_DOMAIN}</span>
        </span>
      </Field>
      <Field label="Nom">
        <Input
          autoComplete="off"
          maxLength={80}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNamed(e.target.value !== '');
          }}
        />
      </Field>
      <fieldset>
        <legend className="mb-1 text-[13px] font-[550]">Rôle</legend>
        {([
          ['member', 'Membre', 'Pose des problèmes, vote, débat avec les agents.'],
          ['admin', 'Administrateur', 'Gère aussi les membres, les agents et les débats.'],
        ] as const).map(([value, label, hint]) => (
          <label key={value} className="-mx-2 flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors duration-100 hover:bg-hover">
            <input type="radio" name="role" checked={role === value} onChange={() => setRole(value)} className="mt-[3px] size-3.5 accent-blue" />
            <span>
              <span className="block text-sm">{label}</span>
              <span className="block text-[13px] text-soft">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant="primary" loading={invite.isPending} disabled={!local || !name.trim() || !!error}>Inviter</Button>
      </div>
    </form>
  );
}

/** Lien créé depuis le menu d'un membre : nouvelle invitation, ou réinitialisation du mot de passe d'un compte actif. */
export function LinkDialog({ open, onOpenChange, user, link }: { open: boolean; onOpenChange: (o: boolean) => void; user: User; link: string }) {
  const invited = user.status === 'invited';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={invited ? 'Lien d’invitation' : 'Lien de nouveau mot de passe'}
      description={
        invited
          ? `Pour ${user.name} (${user.email}). Le lien précédent ne marche plus.`
          : `Pour ${user.name} (${user.email}). Son mot de passe actuel marche jusqu’à ce que le lien soit utilisé.`
      }
    >
      <LinkPanel link={link} onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

function LinkPanel({ link, onClose }: { link: string; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const url = input.current!.value;
    try {
      // Absent hors https et localhost : sur le réseau local, on passe par la sélection du champ.
      if (navigator.clipboard) await navigator.clipboard.writeText(url);
      else {
        input.current!.select();
        if (!document.execCommand('copy')) throw new Error();
      }
      setCopied(true);
      toast.ok('Lien copié');
    } catch {
      input.current!.select();
      toast.error('Le navigateur refuse la copie. Le lien est sélectionné, copiez-le au clavier.');
    }
  };
  return (
    <div className="animate-fade pb-1">
      <Input ref={input} readOnly aria-label="Lien" value={`${location.origin}${link}`} onFocus={(e) => e.target.select()} className="text-[13px]" />
      <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-soft">
        <li>Transmettez-le vous-même : Agora n’envoie aucun e-mail.</li>
        <li>Il est valable 7 jours et ne sert qu’une fois.</li>
        <li>Il ne sera plus affiché. Vous pourrez en créer un nouveau depuis la liste.</li>
      </ul>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Fermer</Button>
        <Button variant="primary" autoFocus onClick={() => void copy()}>
          {copied ? <CheckIcon size={14} weight="bold" /> : <CopyIcon size={14} weight="fill" />}
          {copied ? 'Lien copié' : 'Copier le lien'}
        </Button>
      </div>
    </div>
  );
}
