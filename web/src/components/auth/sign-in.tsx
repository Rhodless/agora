'use client';

import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocale } from 'use-intl';
import { Button, Input } from '@/components/ui/controls';
import { toast } from '@/components/ui/toast';
import { useInstance } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import type { CodeAnswer, CodeRequest, SignIn as SignInRules, User } from '@/lib/types';
import {
  AuthColumn,
  AuthField,
  type AuthSend,
  describe,
  FIELD_TEXT,
  FormError,
  PasswordField,
  TextButton,
  useAuthSend,
} from './parts';
import { CODE_LENGTH, isOutside, readAddress, readCode, safeReturn, stripDomain } from './rules';

/** Seconds before another code can be asked for. */
const RESEND_AFTER = 30;

export function SignIn({ signIn, to }: { signIn: SignInRules; to: string }) {
  const t = useT('auth');
  const locale = useLocale();
  const auth = useAuthSend();
  const name = useInstance().data?.name || 'Agora';
  const [step, setStep] = useState<'address' | 'code' | 'name'>('address');
  const [withPassword, setWithPassword] = useState(!signIn.emailCodes);
  const [email, setEmail] = useState('');
  const [sentAt, setSentAt] = useState(0);
  const [code, setCode] = useState('');
  const [guessed, setGuessed] = useState('');

  const go = (next: typeof step) => {
    auth.clear();
    setStep(next);
  };
  const enter = () => auth.leave(safeReturn(to));

  async function sendCode(address: string) {
    const sent = await auth.send('/auth/code', { email: address, locale } satisfies CodeRequest);
    if ('error' in sent) return false;
    setEmail(address);
    setCode('');
    setSentAt(Date.now());
    setStep('code');
    return true;
  }

  if (step === 'name') {
    return (
      <AuthColumn step="name" title={t('nameTitle')} lead={t('nameLead')} leaving={auth.leaving}>
        <NameStep auth={auth} name={guessed} onDone={enter} />
      </AuthColumn>
    );
  }
  if (step === 'code') {
    return (
      <AuthColumn
        step="code"
        title={t('codeTitle')}
        lead={t.rich('codeSent', { email, b: (c) => <strong className="font-[550] text-ink">{c}</strong> })}
        leaving={auth.leaving}
      >
        <CodeStep
          auth={auth}
          email={email}
          code={code}
          setCode={setCode}
          sentAt={sentAt}
          strange={signIn.join === 'invite' || isOutside(email, signIn.domains)}
          onResend={() => sendCode(email)}
          onSignedIn={(user) => {
            // Nobody has seen this account yet: its owner checks the name the team will read.
            if (user.lastSeenAt !== null) return enter();
            setGuessed(user.name);
            go('name');
          }}
          onChangeAddress={() => go('address')}
          onPassword={() => {
            setWithPassword(true);
            go('address');
          }}
        />
      </AuthColumn>
    );
  }
  return (
    <AuthColumn
      step="address"
      title={t('title', { workspace: name })}
      lead={
        signIn.emailCodes &&
        signIn.join === 'domain' &&
        signIn.domains.length > 0 && <JoinLead domains={signIn.domains} />
      }
      leaving={auth.leaving}
    >
      <AddressStep
        signIn={signIn}
        auth={auth}
        email={email}
        withPassword={withPassword}
        setWithPassword={setWithPassword}
        onCode={sendCode}
        onDone={enter}
      />
    </AuthColumn>
  );
}

/** "@acme.com or @acme.fr", in the reader's language. */
function useDomainList(domains: string[]) {
  return new Intl.ListFormat(useLocale(), { type: 'disjunction' }).format(domains.map((d) => `@${d}`));
}

function JoinLead({ domains }: { domains: string[] }) {
  const t = useT('auth');
  return t('joinLead', { domains: useDomainList(domains) });
}

function AddressStep({
  signIn,
  auth,
  email,
  withPassword,
  setWithPassword,
  onCode,
  onDone,
}: {
  signIn: SignInRules;
  auth: AuthSend;
  /** Address given before, when someone comes back to change it. */
  email: string;
  withPassword: boolean;
  setWithPassword: (on: boolean) => void;
  onCode: (email: string) => Promise<boolean>;
  onDone: () => void;
}) {
  const t = useT('auth');
  const { domains, emailCodes } = signIn;
  const listed = useDomainList(domains);
  const example = t('example', { domain: domains[0] ?? 'example.com' });
  const address = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<{ address?: string; password?: string }>({});
  // A full address being typed hides the suffix, or it would read "ana@acme.c@acme.com".
  const [typedAt, setTypedAt] = useState(false);
  const [outside, setOutside] = useState(false);
  const [suffixWidth, setSuffixWidth] = useState(0);
  const [help, setHelp] = useState(false);
  const suffix = domains.length === 1 && !typedAt ? `@${domains[0]}` : null;

  // The fields are not controlled: a password manager can fill them before React is ready, so the DOM has the last
  // word.
  const clean = () => {
    const el = address.current!;
    const name = stripDomain(el.value, domains);
    if (domains.length === 1 && name !== el.value) el.value = name;
    setTypedAt(name.includes('@'));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for what the browser filled before React was there.
  useEffect(clean, []);

  const wrong = (error: 'missing' | 'format') => t(`address.${error}`, { example });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (auth.pending) return;
    auth.clear();
    const read = readAddress(address.current!.value, domains);
    const secret = withPassword ? password.current!.value : '';
    setErrors({
      address: 'error' in read ? wrong(read.error) : undefined,
      password: withPassword && !secret ? t('passwordMissing') : undefined,
    });
    if ('error' in read) return address.current!.focus();
    if (!withPassword) return void (await onCode(read.email));
    if (!secret) return password.current!.focus();
    const sent = await auth.send('/auth/login', { email: read.email, password: secret });
    if ('error' in sent) password.current?.select();
    else onDone();
  }

  function switchMethod() {
    auth.clear();
    setErrors({});
    // Rendered at once: phones only open the keyboard for a field focused during the tap.
    flushSync(() => setWithPassword(!withPassword));
    const next = !withPassword && address.current!.value.trim() ? password : address;
    next.current?.focus();
  }

  const refused = withPassword && auth.error?.status === 401;
  return (
    <>
      {/* method="post": sent before React is ready, the form does not write the password in the address of the
          page. */}
      <form method="post" noValidate onSubmit={submit}>
        <AuthField id="address" label={t('addressLabel')} error={errors.address}>
          <div className="relative">
            <Input
              big
              ref={address}
              id="address"
              name="username"
              type="text"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus={!(email && withPassword)}
              defaultValue={stripDomain(email, domains)}
              placeholder={domains.length === 1 ? undefined : example}
              aria-invalid={!!errors.address || refused || undefined}
              aria-describedby={describe(
                suffix && 'address-domain',
                errors.address && 'address-error',
                outside && 'address-hint',
                refused && 'form-error',
              )}
              onChange={() => {
                clean();
                auth.clear();
                setOutside(false);
                setErrors((x) => ({ ...x, address: undefined }));
              }}
              onBlur={(e) => {
                const read = readAddress(e.target.value, domains);
                if (!('error' in read)) setOutside(read.outside);
                else if (read.error !== 'missing') setErrors((x) => ({ ...x, address: wrong(read.error) }));
              }}
              style={suffix ? { paddingRight: suffixWidth + 20 } : undefined}
              className={FIELD_TEXT}
            />
            {suffix && (
              <span
                ref={(el) => {
                  if (el) setSuffixWidth(el.offsetWidth);
                }}
                id="address-domain"
                className={cn(
                  FIELD_TEXT,
                  'pointer-events-none absolute right-3 bottom-0 flex h-10 max-w-[60%] items-center text-soft select-none',
                )}
              >
                <span className="truncate">{suffix}</span>
              </span>
            )}
          </div>
          {outside && (
            <p id="address-hint" role="status" className="mt-1 text-[13px] text-pretty text-soft">
              {t('address.outside', { domains: listed })}
            </p>
          )}
        </AuthField>
        <AnimatePresence initial={false}>
          {withPassword && (
            // The inner margin leaves room for the focus ring, which the clipping would cut.
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="-mx-1 -mb-1 overflow-clip px-1 pb-1"
            >
              <div className="pt-4">
                <PasswordField
                  ref={password}
                  id="password"
                  label={t('passwordLabel')}
                  autoComplete="current-password"
                  autoFocus={!!email}
                  error={errors.password}
                  invalid={refused}
                  describedBy={refused ? 'form-error' : undefined}
                  onChange={() => {
                    auth.clear();
                    setErrors((x) => ({ ...x, password: undefined }));
                  }}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="mt-4 space-y-4">
          <FormError>{auth.error?.message}</FormError>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={auth.pending}
            // The field keeps the focus: the line it shows when left would push the button away from the pointer.
            onMouseDown={(e) => e.preventDefault()}
            className="w-full"
          >
            {withPassword ? t('signIn') : t('sendCode')}
          </Button>
        </div>
      </form>
      <div className="mt-3">
        {emailCodes ? (
          <TextButton onClick={switchMethod} disabled={auth.pending}>
            {withPassword ? t('useCode') : t('usePassword')}
          </TextButton>
        ) : (
          <>
            <TextButton aria-expanded={help} aria-controls="password-help" onClick={() => setHelp(!help)}>
              {t('forgot')}
            </TextButton>
            <div id="password-help" role="status">
              {help && (
                <p className="mt-1 animate-fade text-sm text-pretty text-soft">
                  {t.rich('forgotHelp', {
                    code: (c) => (
                      <code className="rounded bg-hover px-1 py-0.5 font-mono text-[13px] whitespace-nowrap text-ink">
                        {c}
                      </code>
                    ),
                  })}
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}

function CodeStep({
  auth,
  email,
  code,
  setCode,
  sentAt,
  strange,
  onResend,
  onSignedIn,
  onChangeAddress,
  onPassword,
}: {
  auth: AuthSend;
  email: string;
  code: string;
  setCode: (code: string) => void;
  sentAt: number;
  /** Without an account already, this address cannot join: no code comes, and only this sentence says why. */
  strange: boolean;
  onResend: () => Promise<boolean>;
  onSignedIn: (user: User) => void;
  onChangeAddress: () => void;
  onPassword: () => void;
}) {
  const t = useT('auth');
  const locale = useLocale();
  const field = useRef<HTMLInputElement>(null);
  const [incomplete, setIncomplete] = useState(false);
  const error = incomplete ? t('codeMissing', { count: CODE_LENGTH }) : auth.error?.message;

  async function check(value: string) {
    if (auth.pending) return;
    setIncomplete(value.length < CODE_LENGTH);
    if (value.length < CODE_LENGTH) return field.current!.focus();
    const sent = await auth.send<User>('/auth/code/verify', { email, code: value, locale } satisfies CodeAnswer);
    if ('error' in sent) field.current?.select();
    else onSignedIn(sent.data);
  }

  /** The sixth digit sends the code: pasted or filled by the phone, there is nothing left to press. */
  function take(raw: string) {
    const next = readCode(raw);
    setCode(next);
    setIncomplete(false);
    auth.clear();
    if (next.length === CODE_LENGTH && next !== code) void check(next);
  }

  return (
    <>
      <form
        method="post"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void check(readCode(field.current!.value));
        }}
        className="space-y-4"
      >
        <AuthField id="code" label={t('codeLabel')} error={error}>
          <Input
            big
            ref={field}
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            value={code}
            aria-invalid={!!error || undefined}
            aria-describedby={describe('auth-lead', error && 'code-error')}
            // Digits composed by a Japanese or Chinese keyboard are read once the composition ends.
            onChange={(e) =>
              (e.nativeEvent as InputEvent).isComposing ? setCode(e.target.value) : take(e.target.value)
            }
            onCompositionEnd={(e) => take(e.currentTarget.value)}
            className="h-12 font-mono text-[22px] tracking-[0.3em] tabular-nums pointer-coarse:text-[22px]"
          />
        </AuthField>
        <Button type="submit" variant="primary" size="lg" loading={auth.pending} className="w-full">
          {t('signIn')}
        </Button>
      </form>
      <p className="mt-4 text-sm text-pretty text-soft">{strange ? t('codeHelpInvite') : t('codeHelp')}</p>
      <div className="mt-2 flex flex-col items-start gap-0.5">
        <Resend
          key={sentAt}
          sentAt={sentAt}
          disabled={auth.pending}
          onClick={async () => {
            setIncomplete(false);
            if (!(await onResend())) return;
            toast.ok(t('codeResent'));
            field.current?.focus();
          }}
        />
        <TextButton onClick={onChangeAddress} disabled={auth.pending}>
          {t('changeAddress')}
        </TextButton>
        <TextButton onClick={onPassword} disabled={auth.pending}>
          {t('usePassword')}
        </TextButton>
      </div>
    </>
  );
}

/**
 * Counts down from the last code sent. The seconds are not announced: only the button that appears is worth hearing.
 */
function Resend({ sentAt, disabled, onClick }: { sentAt: number; disabled: boolean; onClick: () => void }) {
  const t = useT('auth');
  const [now, setNow] = useState(Date.now);
  const left = Math.ceil(RESEND_AFTER - (now - sentAt) / 1000);
  const waiting = left > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);
  return (
    <TextButton onClick={onClick} disabled={disabled || waiting} className="tabular-nums">
      {waiting ? t('resendIn', { seconds: left }) : t('resend')}
    </TextButton>
  );
}

/** First visit: the session is open, under a name guessed from the address or typed by an admin. */
function NameStep({ auth, name, onDone }: { auth: AuthSend; name: string; onDone: () => void }) {
  const t = useT('auth');
  const field = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => field.current?.select(), []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (auth.pending) return;
    const chosen = field.current!.value.trim();
    setMissing(!chosen);
    if (!chosen) return field.current!.focus();
    if (chosen !== name && 'error' in (await auth.send('/me', { name: chosen }, 'PATCH')))
      return field.current?.focus();
    onDone();
  }

  return (
    <form method="post" noValidate onSubmit={submit} className="space-y-4">
      <AuthField id="name" label={t('nameLabel')} error={missing ? t('nameMissing') : null}>
        <Input
          big
          ref={field}
          id="name"
          name="name"
          autoComplete="name"
          maxLength={80}
          autoFocus
          defaultValue={name}
          aria-invalid={missing || undefined}
          aria-describedby={describe('auth-lead', missing && 'name-error')}
          onChange={() => {
            setMissing(false);
            auth.clear();
          }}
          className={FIELD_TEXT}
        />
      </AuthField>
      <FormError>{auth.error?.message}</FormError>
      <Button type="submit" variant="primary" size="lg" loading={auth.pending} className="w-full">
        {t('join')}
      </Button>
    </form>
  );
}
