'use client';

import { EyeIcon, EyeSlashIcon } from '@phosphor-icons/react';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useState } from 'react';
import { IconButton, Input } from '@/components/ui/controls';
import { ApiError, api } from '@/lib/client/api';
import { cn } from '@/lib/cn';

/** 16 px sur mobile : en dessous, iOS zoome sur le champ. */
export const FIELD_TEXT = 'text-base sm:text-[15px]';

/** Colonne commune aux pages sans session. Calée en haut plutôt que centrée : une erreur qui apparaît ne fait pas sauter la page. */
export const AuthColumn = ({ title, lead, leaving, children }: { title: ReactNode; lead?: ReactNode; leaving?: boolean; children: ReactNode }) => (
  <main className={cn('mx-auto w-full max-w-[380px] px-5 pt-[12vh] pb-12 transition-opacity duration-200 ease-out sm:pt-[18vh]', leaving && 'opacity-0')}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/logo.svg" alt="Agora" width={34} height={32} className="mb-5 h-8 w-auto" />
    <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.01em]">{title}</h1>
    {lead && <p className="mt-1.5 text-[15px] text-soft">{lead}</p>}
    <div className="mt-6">{children}</div>
  </main>
);

export const describe = (...ids: (string | false | null | undefined)[]) => ids.filter(Boolean).join(' ') || undefined;

/** Étiquette, champ, erreur. L'erreur porte l'id `<id>-erreur`, à citer dans `aria-describedby`. */
export const AuthField = ({ id, label, error, children }: { id: string; label: string; error?: string | null; children: ReactNode }) => (
  <div>
    <label htmlFor={id} className="mb-1 block text-[13px] font-[550]">{label}</label>
    {children}
    {error && <p id={`${id}-erreur`} role="alert" className="mt-1 text-[13px] text-red">{error}</p>}
  </div>
);

export function PasswordField({
  id, label, error, invalid, describedBy, children, ...p
}: ComponentProps<'input'> & { id: string; label: string; error?: string | null; invalid?: boolean; describedBy?: string; children?: ReactNode }) {
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const readCaps = (e: KeyboardEvent) => setCaps(e.getModifierState('CapsLock'));
  return (
    <AuthField id={id} label={label} error={error}>
      <div className="relative">
        <Input
          big
          id={id}
          name="password"
          type={shown ? 'text' : 'password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={!!error || invalid || undefined}
          aria-describedby={describe(error && `${id}-erreur`, caps && `${id}-maj`, describedBy)}
          onKeyDown={readCaps}
          onKeyUp={readCaps}
          onBlur={() => setCaps(false)}
          className={cn(FIELD_TEXT, 'pr-11')}
          {...p}
        />
        <IconButton
          label={shown ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
          // Le curseur reste dans le champ quand on affiche ou masque à la souris.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setShown(!shown)}
          className="absolute top-1.5 right-1.5"
        >
          {shown ? <EyeSlashIcon size={18} weight="fill" /> : <EyeIcon size={18} weight="fill" />}
        </IconButton>
      </div>
      {caps && <p id={`${id}-maj`} role="status" className="mt-1 text-[13px] text-soft">Verrouillage majuscules activé.</p>}
      {children}
    </AuthField>
  );
}

export const FormError = ({ children }: { children?: string | null }) =>
  children ? <p id="formulaire-erreur" role="alert" className="text-sm text-red">{children}</p> : null;

/** Envoi commun aux deux formulaires. Au succès : la colonne s'efface, puis navigation complète pour repartir sur un cache vide. */
export function useAuthSend() {
  const [state, setState] = useState<'idle' | 'pending' | 'leaving'>('idle');
  const [error, setError] = useState<ApiError | null>(null);
  return {
    pending: state !== 'idle',
    leaving: state === 'leaving',
    error,
    clear: () => setError(null),
    /** Renvoie l'erreur, ou null si la session est ouverte. */
    send: async (path: string, body: unknown, to: string): Promise<ApiError | null> => {
      setState('pending');
      setError(null);
      try {
        await api(path, { body });
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError('Une erreur est survenue. Réessayez.', 0);
        setState('idle');
        setError(err);
        return err;
      }
      setState('leaving');
      // `replace` : le bouton Retour ne ramène pas à un formulaire déjà utilisé.
      setTimeout(() => location.replace(to), 200);
      return null;
    },
  };
}
