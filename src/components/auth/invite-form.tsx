'use client';

import { type FormEvent, useRef, useState } from 'react';
import { Button, Input } from '@/components/ui/controls';
import { cn } from '@/lib/cn';
import { PASSWORD_MIN } from '@/lib/types';
import { AuthColumn, AuthField, FIELD_TEXT, FormError, PasswordField, useAuthSend } from './parts';
import { passwordLevel } from './rules';

/**
 * `reset` : le compte est déjà actif, le lien sert seulement à changer le mot de passe.
 * `connected` : nom de la personne dont la session sera remplacée.
 */
export function InviteForm({ token, email, name, reset, connected }: { token: string; email: string; name: string; reset: boolean; connected?: string }) {
  const { send, pending, leaving, error, clear } = useAuthSend();
  const nameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ name?: string; password?: string }>({});
  const { level, text } = passwordLevel(password);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    clear();
    const fullName = reset ? name : nameRef.current!.value.trim();
    // Lu dans le DOM : un mot de passe généré peut y être posé sans passer par React.
    const secret = passwordRef.current!.value;
    setPassword(secret);
    const next = {
      name: fullName ? undefined : 'Indiquez votre nom.',
      password: secret.length >= PASSWORD_MIN ? undefined : `Choisissez un mot de passe d’au moins ${PASSWORD_MIN} caractères.`,
    };
    setErrors(next);
    if (next.name) return nameRef.current!.focus();
    if (next.password) return passwordRef.current!.focus();
    await send(`/auth/invite/${token}`, { name: fullName, password: secret }, '/');
  }

  return (
    <AuthColumn
      title={reset ? 'Choisissez un nouveau mot de passe' : 'Bienvenue sur Agora'}
      lead={reset ? undefined : 'Choisissez un mot de passe pour ouvrir votre compte.'}
      leaving={leaving}
    >
      <form method="post" noValidate onSubmit={submit} className="space-y-4">
        {connected && (
          <p className="rounded-md bg-wash px-3 py-2 text-sm text-soft">
            Vous êtes connecté en tant que {connected}. {reset ? 'Enregistrer ce mot de passe' : 'Créer ce compte'} vous déconnectera.
          </p>
        )}
        <AuthField id="adresse" label="Adresse">
          <Input big id="adresse" name="username" autoComplete="username" readOnly value={email} className={cn(FIELD_TEXT, 'bg-wash text-soft')} />
        </AuthField>
        {!reset && (
          <AuthField id="nom" label="Nom" error={errors.name}>
            <Input
              big
              ref={nameRef}
              id="nom"
              name="name"
              autoComplete="name"
              maxLength={80}
              defaultValue={name}
              aria-invalid={!!errors.name || undefined}
              aria-describedby={errors.name ? 'nom-erreur' : undefined}
              onChange={() => setErrors((x) => ({ ...x, name: undefined }))}
              className={FIELD_TEXT}
            />
          </AuthField>
        )}
        <PasswordField
          ref={passwordRef}
          id="mot-de-passe"
          label={reset ? 'Nouveau mot de passe' : 'Mot de passe'}
          autoComplete="new-password"
          autoFocus
          error={errors.password}
          describedBy="mot-de-passe-niveau"
          onChange={(e) => {
            setPassword(e.target.value);
            clear();
            setErrors((x) => ({ ...x, password: undefined }));
          }}
        >
          <div aria-hidden className="mt-2 flex gap-1">
            {[1, 2, 3].map((n) => (
              <span key={n} className={cn('h-1 flex-1 rounded-full transition-colors duration-150', n <= level ? 'bg-ink' : 'bg-active')} />
            ))}
          </div>
          <p id="mot-de-passe-niveau" role="status" hidden={!!errors.password} className="mt-1.5 text-[13px] text-soft">{text}</p>
        </PasswordField>
        <FormError>{error?.message}</FormError>
        <Button type="submit" variant="primary" size="lg" loading={pending} className="w-full">
          {reset ? 'Enregistrer le mot de passe' : 'Créer mon compte'}
        </Button>
      </form>
    </AuthColumn>
  );
}
