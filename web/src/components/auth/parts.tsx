'use client';

import { EyeIcon, EyeSlashIcon } from '@phosphor-icons/react';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useEffect, useState } from 'react';
import { HIT, IconButton, Input } from '@/components/ui/controls';
import { ApiError, api, useInstance } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { MIN_PASSWORD } from '@/lib/types';
import { passwordLevel } from './rules';

/** 16 px on phones: below that, iOS zooms on the field. */
export const FIELD_TEXT = 'text-base sm:text-[15px]';

/**
 * Column of every page without a session. Set near the top rather than centered: an error that appears does not move
 * the page.
 * A new `step` fades in with its title.
 */
export function AuthColumn({
  title,
  lead,
  leaving,
  step,
  children,
}: {
  title: ReactNode;
  lead?: ReactNode;
  leaving?: boolean;
  step?: string;
  children: ReactNode;
}) {
  const instance = useInstance().data;
  const name = instance?.name.trim() || 'Agora';
  useEffect(() => {
    document.title = typeof title === 'string' ? `${title} · Agora` : 'Agora';
  }, [title]);
  return (
    <main
      className={cn(
        'mx-auto w-full max-w-[380px] px-5 pt-[12vh] pb-12 transition-opacity duration-200 ease-out sm:pt-[18vh]',
        leaving && 'opacity-0',
      )}
    >
      {/* Without an owner, there is no workspace yet: the product stands in for it. */}
      {instance?.setup === 'owner' ? (
        <img src="/logo.svg" alt="" width={32} height={32} className="mb-5 size-8" />
      ) : (
        <span
          aria-hidden
          className="mb-5 flex size-8 items-center justify-center rounded-md bg-ink text-base font-semibold text-white select-none"
        >
          {[...name][0]?.toLocaleUpperCase()}
        </span>
      )}
      <div key={step} className="animate-fade">
        <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.01em] text-balance wrap-anywhere">
          {title}
        </h1>
        {lead && (
          <div id="auth-lead" className="mt-1.5 text-[15px] text-pretty wrap-anywhere text-soft">
            {lead}
          </div>
        )}
        <div className="mt-6">{children}</div>
      </div>
    </main>
  );
}

export const describe = (...ids: (string | false | null | undefined)[]) => ids.filter(Boolean).join(' ') || undefined;

/** Label, field, error. The error has the id `<id>-error`, to name in `aria-describedby`. */
export const AuthField = ({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string | null;
  children: ReactNode;
}) => (
  <div>
    <label htmlFor={id} className="mb-1 block text-[13px] font-[550]">
      {label}
    </label>
    {children}
    {error && (
      <p id={`${id}-error`} role="alert" className="mt-1 text-[13px] text-red">
        {error}
      </p>
    )}
  </div>
);

export function PasswordField({
  id,
  label,
  error,
  invalid,
  describedBy,
  children,
  className,
  ...p
}: ComponentProps<'input'> & {
  id: string;
  label: string;
  error?: string | null;
  invalid?: boolean;
  describedBy?: string;
  children?: ReactNode;
}) {
  const t = useT('auth');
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
          aria-describedby={describe(error && `${id}-error`, caps && `${id}-caps`, describedBy)}
          onKeyDown={readCaps}
          onKeyUp={readCaps}
          onBlur={() => setCaps(false)}
          className={cn(FIELD_TEXT, 'pr-11', className)}
          {...p}
        />
        <IconButton
          label={shown ? t('hidePassword') : t('showPassword')}
          // The caret stays in the field when the mouse shows or hides the password.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setShown(!shown)}
          className="absolute top-1.5 right-1.5"
        >
          {shown ? <EyeSlashIcon size={18} weight="fill" /> : <EyeIcon size={18} weight="fill" />}
        </IconButton>
      </div>
      {caps && (
        <p id={`${id}-caps`} role="status" className="mt-1 text-[13px] text-soft">
          {t('capsLock')}
        </p>
      )}
      {children}
    </AuthField>
  );
}

/** How strong a new password is. Goes inside `PasswordField`, whose `describedBy` names its `id`. */
export function PasswordLevel({ id, password, hidden }: { id: string; password: string; hidden?: boolean }) {
  const t = useT('auth');
  const { level, text } = passwordLevel(password, MIN_PASSWORD);
  return (
    <>
      <div aria-hidden className="mt-2 flex gap-1">
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            className={cn(
              'h-1 flex-1 rounded-full transition-colors duration-150',
              n <= level ? 'bg-ink' : 'bg-active',
            )}
          />
        ))}
      </div>
      <p id={id} role="status" hidden={hidden} className="mt-1.5 text-[13px] text-soft">
        {t(`level.${text}`, { min: MIN_PASSWORD })}
      </p>
    </>
  );
}

export const FormError = ({ children }: { children?: string | null }) =>
  children ? (
    <p id="form-error" role="alert" className="text-sm text-red">
      {children}
    </p>
  ) : null;

/**
 * Quiet action under a form. The focused field keeps the focus on press: its error does not appear and push the button
 * away from the pointer.
 */
export const TextButton = ({ className, ...p }: ComponentProps<'button'>) => (
  <button
    type="button"
    onMouseDown={(e) => e.preventDefault()}
    className={cn(
      HIT,
      '-ml-1.5 rounded-md px-1.5 py-1 text-left text-sm text-soft transition-colors duration-100 hover:bg-hover hover:text-ink disabled:hover:bg-transparent disabled:hover:text-soft',
      className,
    )}
    {...p}
  />
);

/**
 * Sending of every form without a session. `leave` fades the column out, then loads the page anew: the cache starts
 * empty.
 */
export function useAuthSend() {
  const [state, setState] = useState<'idle' | 'pending' | 'leaving'>('idle');
  const [error, setError] = useState<ApiError | null>(null);
  return {
    pending: state !== 'idle',
    leaving: state === 'leaving',
    error,
    clear: () => setError(null),
    send: async <T,>(path: string, body: unknown, method?: 'PATCH'): Promise<{ data: T } | { error: ApiError }> => {
      setState('pending');
      setError(null);
      try {
        const data = await api<T>(path, { body, method });
        setState('idle');
        return { data };
      } catch (e) {
        const error = e instanceof ApiError ? e : new ApiError({ code: 'internal', params: {} }, 0);
        setState('idle');
        setError(error);
        return { error };
      }
    },
    leave: (to: string) => {
      setState('leaving');
      // `replace`: the Back button does not return to a form already used.
      setTimeout(() => location.replace(to), 200);
    },
  };
}
export type AuthSend = ReturnType<typeof useAuthSend>;
