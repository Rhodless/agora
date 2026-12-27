'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Button, Input } from '@/components/ui/controls';
import { cn } from '@/lib/cn';
import { ADMIN_EMAIL, EMAIL_DOMAIN } from '@/lib/types';
import { AuthColumn, AuthField, describe, FIELD_TEXT, FormError, PasswordField, useAuthSend } from './parts';
import { readAddress, stripDomain } from './rules';

export function LoginForm({ to }: { to: string }) {
  const { send, pending, leaving, error, clear } = useAuthSend();
  const address = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<{ address?: string; password?: string }>({});
  // Une adresse entière en cours de frappe masque le suffixe, sinon on lirait « hugo@exa@example.com ».
  const [typedAt, setTypedAt] = useState(false);
  const [help, setHelp] = useState(false);

  // Champs non contrôlés : un gestionnaire de mots de passe peut les remplir avant que React soit prêt, la valeur du DOM fait foi.
  const clean = () => {
    const el = address.current!;
    const local = stripDomain(el.value);
    if (local !== el.value) el.value = local;
    setTypedAt(local.includes('@'));
  };
  useEffect(clean, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    clear();
    const read = readAddress(address.current!.value);
    const secret = password.current!.value;
    const next = { address: 'error' in read ? read.error : undefined, password: secret ? undefined : 'Indiquez votre mot de passe.' };
    setErrors(next);
    if ('error' in read) return address.current!.focus();
    if (!secret) return password.current!.focus();
    const failed = await send('/auth/login', { email: read.email, password: secret }, to);
    if (failed) password.current?.select();
  }

  const refused = error?.status === 401;
  return (
    <AuthColumn title="Connectez-vous à Agora" leaving={leaving}>
      {/* method="post" : envoyé avant l'hydratation, le formulaire ne met pas le mot de passe dans l'adresse de la page. */}
      <form method="post" noValidate onSubmit={submit} className="space-y-4">
        <AuthField id="adresse" label="Adresse" error={errors.address}>
          <div className="relative">
            <Input
              big
              ref={address}
              id="adresse"
              name="username"
              type="text"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              aria-invalid={!!errors.address || refused || undefined}
              aria-describedby={describe(!typedAt && 'adresse-domaine', errors.address && 'adresse-erreur', refused && 'formulaire-erreur')}
              onChange={() => {
                clean();
                clear();
                setErrors((x) => ({ ...x, address: undefined }));
              }}
              onBlur={(e) => {
                const read = readAddress(e.target.value);
                if (e.target.value.trim() && 'error' in read) setErrors((x) => ({ ...x, address: read.error }));
              }}
              className={cn(FIELD_TEXT, !typedAt && 'pr-24')}
            />
            {!typedAt && (
              <span id="adresse-domaine" className={cn(FIELD_TEXT, 'pointer-events-none absolute inset-y-0 right-3 flex items-center text-soft select-none')}>
                @{EMAIL_DOMAIN}
              </span>
            )}
          </div>
        </AuthField>
        <PasswordField
          ref={password}
          id="mot-de-passe"
          label="Mot de passe"
          autoComplete="current-password"
          error={errors.password}
          invalid={refused}
          describedBy={refused ? 'formulaire-erreur' : undefined}
          onChange={() => {
            clear();
            setErrors((x) => ({ ...x, password: undefined }));
          }}
        />
        <FormError>{error?.message}</FormError>
        <Button type="submit" variant="primary" size="lg" loading={pending} className="w-full">Se connecter</Button>
      </form>
      <button
        type="button"
        aria-expanded={help}
        aria-controls="aide-mot-de-passe"
        onClick={() => setHelp(!help)}
        className="mt-3 -ml-1.5 rounded-md px-1.5 py-1 text-sm text-soft transition-colors duration-100 hover:bg-hover hover:text-ink"
      >
        Mot de passe oublié ?
      </button>
      <div id="aide-mot-de-passe" role="status">
        {help && (
          <p className="mt-1 animate-fade text-sm text-soft">
            Demandez un nouveau lien à un administrateur ; pour {ADMIN_EMAIL}, lancez{' '}
            <code className="rounded bg-hover px-1 py-0.5 font-mono text-[13px] whitespace-nowrap text-ink">bun run admin-link</code> sur la machine qui héberge Agora.
          </p>
        )}
      </div>
    </AuthColumn>
  );
}
