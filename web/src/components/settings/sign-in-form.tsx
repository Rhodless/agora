'use client';

import { XIcon } from '@phosphor-icons/react';
import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from 'react';
import { Button, Field, HIT, Input } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { ConfirmDialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useInstance, useMe, useSaveSignIn, useSignInSettings, useUsers } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { isComposing } from '@/lib/platform';
import { MIN_PASSWORD, type SignIn, type User } from '@/lib/types';
import { Choice, LoadError, PasswordInput } from './parts';
import { domainOf, isEmail, isPublicDomain, readDomains, signInChange } from './rules';

/** Who may open this Agora. For admins. */
export function SignInForm({ onSaved }: { onSaved?: () => void }) {
  const signIn = useSignInSettings();
  const me = useMe();
  const users = useUsers();
  const instance = useInstance();
  const all = [signIn, me, users];
  const error = all.find((q) => q.error && !q.data)?.error;
  if (signIn.data && me.data && users.data)
    return <SignInFields saved={signIn.data} me={me.data} users={users.data} onSaved={onSaved} />;
  if (error)
    return (
      <LoadError
        error={error}
        retry={() => all.forEach((q) => void q.refetch())}
        busy={all.some((q) => q.isFetching)}
      />
    );
  return <SignInSkeleton team={instance.data?.signIn.mode === 'email'} />;
}

type Draft = Partial<Pick<SignIn, 'mode' | 'domains' | 'join'>>;
type Errors = { domains?: string; email?: string; password?: string };

function SignInFields({ saved, me, users, onSaved }: { saved: SignIn; me: User; users: User[]; onSaved?: () => void }) {
  const t = useT('settings.signIn');
  const s = useT('settings');
  const c = useT('common');
  const save = useSaveSignIn();
  // Only what was touched: a change saved elsewhere still shows.
  const [draft, setDraft] = useState<Draft>({});
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  /** Text of the domains field that is not a tag yet. */
  const [typed, setTyped] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [confirm, setConfirm] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const next = { mode: saved.mode, domains: saved.domains, join: saved.join, ...draft };
  const change = signInChange(saved, next);
  const owner = users.find((u) => u.owner) ?? me;
  const team = next.mode === 'email';
  const newcomer = team && !owner.email;
  const others = users.filter((u) => u.id !== owner.id && u.status === 'active');
  const removed = saved.domains.some((d) => !next.domains.includes(d));
  const open = next.domains.find(isPublicDomain);

  const set = (d: Draft) => {
    setDraft((x) => ({ ...x, ...d }));
    setErrors({});
  };
  const cancel = () => {
    setDraft({});
    setErrors({});
    setTyped('');
    setEmail('');
    setPassword('');
  };

  const check = (): Errors => {
    if (!team) return {};
    const e: Errors = {};
    if (typed.trim()) e.domains = t('domainWrong', { domain: typed.trim() });
    else if (open) e.domains = t('domainPublic', { domain: open });
    else if (next.join === 'domain' && !next.domains.length) e.domains = t('domainsMissing');
    if (newcomer) {
      if (!isEmail(email.trim())) e.email = t('emailWrong');
      if (password.length < MIN_PASSWORD) e.password = s('passwordShort', { min: MIN_PASSWORD });
    }
    return e;
  };

  const send = () =>
    save.mutate(
      { ...next, email: newcomer ? email.trim().toLowerCase() : null, password: newcomer ? password : null },
      {
        onSuccess: () => {
          setConfirm(false);
          cancel();
          toast.ok(change === 'on' ? t('turnedOn') : change === 'off' ? t('turnedOff') : s('saved'));
          onSaved?.();
        },
      },
    );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = check();
    setErrors(found);
    if (Object.keys(found).length)
      return requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus());
    if (change === 'off') return setConfirm(true);
    send();
  };

  // Said before saving, in the order people would ask.
  const effects =
    change === 'on'
      ? [newcomer ? t('onYouNew') : t('onYou', { email: owner.email ?? '' }), t('onOthers'), t('onKept')]
      : change === 'off'
        ? [
            t('offOpen', { name: owner.name }),
            others.length > 0 && t('offOthers', { count: others.length }),
            t('offNetwork'),
          ]
        : change === 'edit'
          ? [
              // An empty list means any address, the opposite of a shorter one.
              removed && (next.domains.length ? t('editRemoved') : t('editAnyAddress')),
              next.join !== saved.join && (next.join === 'domain' ? t('editToDomain') : t('editToInvite')),
            ]
          : [];
  const shown = effects.filter((x) => x !== false);

  return (
    <form ref={form} noValidate onSubmit={submit} className="space-y-6">
      <fieldset>
        <legend className="mb-1 text-sm font-[550]">{t('mode')}</legend>
        <Choice
          name="mode"
          checked={!team}
          // Without sign-in, whoever comes in is the owner: nobody else can decide that.
          disabled={saved.mode === 'email' && !me.owner}
          onChange={() => set({ mode: 'none' })}
          label={t('modeNone')}
          hint={saved.mode === 'email' && !me.owner ? t('modeNoneOwner', { name: owner.name }) : t('modeNoneHint')}
        />
        <Choice
          name="mode"
          checked={team}
          onChange={() => set({ mode: 'email' })}
          label={t('modeEmail')}
          hint={t('modeEmailHint')}
        />
      </fieldset>

      {team && (
        <div className="animate-fade space-y-6">
          {newcomer && (
            <div className="space-y-4">
              <p className="text-sm text-soft">{t('ownerLead')}</p>
              <Field label={t('email')} error={errors.email}>
                <Input
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  placeholder={t('emailPlaceholder')}
                  aria-invalid={!!errors.email || undefined}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setErrors({});
                  }}
                  // The owner's domain is almost always the team's.
                  onBlur={() =>
                    isEmail(email.trim()) &&
                    !next.domains.length &&
                    !isPublicDomain(domainOf(email.trim())) &&
                    set({ domains: [domainOf(email.trim())] })
                  }
                  className="@lg:max-w-80"
                />
              </Field>
              <Field
                label={t('password')}
                hint={!errors.password && s('passwordRule', { min: MIN_PASSWORD })}
                error={errors.password}
              >
                <span className="block @lg:max-w-80">
                  <PasswordInput
                    autoComplete="new-password"
                    aria-invalid={!!errors.password || undefined}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setErrors({});
                    }}
                  />
                </span>
              </Field>
            </div>
          )}

          <DomainsField
            text={typed}
            onText={setTyped}
            value={next.domains}
            onChange={(domains) => set({ domains })}
            error={errors.domains}
          />

          <fieldset>
            <legend className="mb-1 text-sm font-[550]">{t('join')}</legend>
            <Choice
              name="join"
              checked={next.join === 'invite'}
              onChange={() => set({ join: 'invite' })}
              label={t('joinInvite')}
              hint={t('joinInviteHint')}
            />
            <Choice
              name="join"
              checked={next.join === 'domain'}
              // An address is proved by a code sent to it: without a mail server, nobody could join this way.
              disabled={!saved.emailCodes && next.join !== 'domain'}
              onChange={() => set({ join: 'domain' })}
              label={t('joinDomain')}
              hint={saved.emailCodes ? t('joinDomainHint') : t('joinDomainNoMail')}
            />
          </fieldset>
        </div>
      )}

      {shown.length > 0 && (
        <div role="status" className="animate-fade rounded-md bg-wash px-3.5 py-3">
          <p className="text-sm font-[550]">{t('effects')}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-soft">
            {shown.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant={change === 'off' ? 'danger' : 'primary'}
          disabled={!change}
          loading={save.isPending && !confirm}
        >
          {change === 'on' ? t('turnOn') : change === 'off' ? t('turnOff') : c('save')}
        </Button>
        {change && (
          <Button variant="ghost" disabled={save.isPending} onClick={cancel}>
            {c('cancel')}
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('offTitle')}
        description={t('offOpen', { name: owner.name })}
        action={t('turnOff')}
        loading={save.isPending}
        onConfirm={send}
      />
    </form>
  );
}

/** Domains as removable tags. Enter, comma, space, paste or leaving the field adds what was typed. */
function DomainsField({
  text,
  onText,
  value,
  onChange,
  error,
}: {
  text: string;
  onText: (t: string) => void;
  value: string[];
  onChange: (d: string[]) => void;
  error?: string;
}) {
  const t = useT('settings.signIn');
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const said = wrong && text ? t('domainWrong', { domain: wrong }) : error;

  const add = (raw: string) => {
    const read = readDomains(raw);
    const fresh = read.domains.filter((d) => !value.includes(d));
    if (fresh.length) onChange([...value, ...fresh]);
    // What is not a domain stays in the field, to be corrected.
    onText(read.wrong.join(' '));
    setWrong(read.wrong[0] ?? null);
  };
  const remove = (d: string) => {
    onChange(value.filter((x) => x !== d));
    input.current?.focus();
  };
  const last = value.at(-1);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isComposing(e)) return;
    if (['Enter', ',', ';', ' '].includes(e.key) && text.trim()) {
      e.preventDefault();
      add(text);
    } else if (e.key === 'Backspace' && !text && last) remove(last);
  };

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-[550]">
        {t('domains')}
      </label>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: for the mouse, the field is reached by itself from the keyboard. */}
      <div
        // A click beside the tags lands in the field.
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          input.current?.focus();
        }}
        className={cn(
          'flex min-h-8 cursor-text flex-wrap items-center gap-1 rounded-md bg-paper p-1 shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-shadow duration-100 focus-within:shadow-[inset_0_0_0_1px_var(--color-blue),0_0_0_3px_#d3e6f9] @lg:max-w-[480px]',
          said && 'not-focus-within:shadow-[inset_0_0_0_1px_var(--color-red)]',
        )}
      >
        {value.map((d) => (
          <span
            key={d}
            className="flex h-6 max-w-full animate-fade items-center rounded bg-tag-gray pl-1.5 text-[13px] text-tag-gray-ink pointer-coarse:h-8"
          >
            <span className="truncate">{d}</span>
            <button
              type="button"
              aria-label={t('domainRemove', { domain: d })}
              onClick={() => remove(d)}
              className={cn(
                HIT,
                'inline-flex h-full w-6 shrink-0 items-center justify-center rounded-r text-tag-gray-ink transition-colors duration-100 hover:bg-line-strong',
              )}
            >
              <XIcon size={12} weight="bold" />
            </button>
          </span>
        ))}
        <input
          ref={input}
          id={id}
          value={text}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          inputMode="url"
          placeholder={value.length ? t('domainAdd') : t('domainPlaceholder')}
          aria-invalid={!!said || undefined}
          aria-describedby={`${id}-note`}
          onChange={(e) => {
            onText(e.target.value);
            setWrong(null);
          }}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text');
            if (text || !/[\s,;]/.test(pasted.trim())) return;
            e.preventDefault();
            add(pasted);
          }}
          onBlur={() => text.trim() && add(text)}
          className="h-6 min-w-32 flex-1 bg-transparent px-1.5 text-sm outline-none placeholder:text-faint pointer-coarse:h-8 pointer-coarse:text-base"
        />
      </div>
      <p
        id={`${id}-note`}
        role={said ? 'alert' : undefined}
        className={cn('mt-1 text-[13px]', said ? 'text-red' : 'text-soft')}
      >
        {said ?? t('domainsHint')}
      </p>
    </div>
  );
}

/** As tall as the form, so that what follows it does not move. */
const SignInSkeleton = ({ team }: { team: boolean }) => (
  <div aria-busy className="space-y-6">
    <ChoicesSkeleton />
    {team && (
      <>
        <div>
          <Skeleton className="mb-2 w-32" />
          <Skeleton className="h-8 w-full pointer-coarse:h-10 @lg:max-w-[480px]" />
          <Skeleton className="mt-2 h-3.5 w-96 max-w-full" />
        </div>
        <ChoicesSkeleton />
      </>
    )}
    <Skeleton className="h-8 w-20" />
  </div>
);
const ChoicesSkeleton = () => (
  <div>
    <Skeleton className="mt-0.5 mb-1.5 w-32" />
    {[0, 1].map((i) => (
      <div key={i} className="flex h-[68px] flex-col justify-center gap-1.5 pl-6 @lg:h-[52px]">
        <Skeleton className="w-44" />
        <Skeleton className="h-3.5 w-80 max-w-full" />
      </div>
    ))}
  </div>
);
