'use client';

import { CaretDownIcon } from '@phosphor-icons/react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, Field, Input } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Menu, MenuItem, MenuSeparator } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useDeleteMail, useInstance, useMail, useMe, useSaveMail, useTestMail, useUsers } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import type { MailSettings } from '@/lib/types';
import { LoadError, PasswordInput, ReadOnlyNote, SettingRow } from './parts';
import { domainOf, isEmail, isSender, MAIL_SERVICES, type MailService, serviceByDomain, serviceByHost } from './rules';

/** In the setup, the bar of the page holds the button that sends the form: it names the form and follows its state. */
type Outside = { id: string; onState: (s: { dirty: boolean; saving: boolean }) => void };

/** Outgoing mail server. For admins, but only the owner changes it: sign-in codes go through it. */
export function MailForm({ onSaved, outside }: { onSaved?: () => void; outside?: Outside }) {
  const mail = useMail();
  const me = useMe();
  if (mail.data !== undefined && me.data && !me.data.owner)
    return <Locked saved={mail.data} email={me.data.email ?? ''} />;
  if (mail.data !== undefined && me.data)
    return <MailFields saved={mail.data} email={me.data.email ?? ''} onSaved={onSaved} outside={outside} />;
  if (mail.error) return <LoadError error={mail.error} retry={() => void mail.refetch()} busy={mail.isFetching} />;
  return <MailSkeleton />;
}

function Locked({ saved, email }: { saved: MailSettings | null; email: string }) {
  const t = useT('settings.mail');
  const owner = useUsers().data?.find((u) => u.owner);
  return (
    <>
      <ReadOnlyNote>{t('ownerOnly', { name: owner?.name ?? '…' })}</ReadOnlyNote>
      <SettingRow label={t('host')}>
        <p className="text-sm text-soft wrap-anywhere">{saved ? `${saved.host}:${saved.port}` : t('none')}</p>
      </SettingRow>
      {saved && (
        <SettingRow label={t('from')}>
          <p className="text-sm text-soft wrap-anywhere">{saved.from}</p>
        </SettingRow>
      )}
      {saved && <TestMail email={email} blocked={false} />}
    </>
  );
}

type Values = { host: string; port: string; username: string; from: string; password: string };
type Errors = Partial<Record<keyof Values, string>>;

const fromService = (s: MailService, email: string) => ({
  host: s.host,
  port: String(s.port),
  username: 'username' in s ? s.username : email,
});

/** Without a server yet: the person's own address, and their service when the domain tells it. */
function first(email: string): Values {
  const service = serviceByDomain(domainOf(email));
  return {
    host: '',
    port: '587',
    username: email,
    from: email,
    password: '',
    ...(service && fromService(service, email)),
  };
}

function MailFields({
  saved,
  email,
  onSaved,
  outside,
}: {
  saved: MailSettings | null;
  email: string;
  onSaved?: () => void;
  outside?: Outside;
}) {
  const t = useT('settings.mail');
  const s = useT('settings');
  const c = useT('common');
  const save = useSaveMail();
  const remove = useDeleteMail();
  const join = useInstance().data?.signIn.join;
  const locked = useUsers().data?.filter((u) => u.status === 'active' && !u.hasPassword).length ?? 0;
  const [draft, setDraft] = useState<Partial<Values>>({});
  const [errors, setErrors] = useState<Errors>({});
  const [removing, setRemoving] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const start: Values = saved ? { ...saved, port: String(saved.port), password: '' } : first(email);
  const v = { ...start, ...draft };
  const dirty = (Object.keys(draft) as (keyof Values)[]).some((k) => draft[k] !== start[k]);
  const onState = outside?.onState;
  useEffect(() => onState?.({ dirty, saving: save.isPending }), [onState, dirty, save.isPending]);
  const service = serviceByHost(v.host);
  // The saved password is never sent to another server: it has to be typed again.
  const keepsPassword =
    !!saved?.hasPassword &&
    saved.host === v.host.trim() &&
    saved.port === Number(v.port) &&
    saved.username === v.username.trim();

  const set = (d: Partial<Values>) => {
    setDraft((x) => ({ ...x, ...d }));
    setErrors({});
  };
  const bind = (key: keyof Values) => ({
    value: v[key],
    'aria-invalid': !!errors[key] || undefined,
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }),
  });

  const check = (): Errors => {
    const e: Errors = {};
    const port = Number(v.port);
    if (!/^[^\s/@]+$/.test(v.host.trim())) e.host = t('hostWrong');
    if (!Number.isInteger(port) || port < 1 || port > 65535) e.port = t('portWrong');
    if (!isSender(v.from.trim())) e.from = t('fromWrong');
    if (v.username.trim() && !v.password && !keepsPassword)
      e.password = saved?.hasPassword ? t('passwordAgain') : t('passwordMissing');
    return e;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = check();
    setErrors(found);
    if (Object.keys(found).length)
      return requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus());
    save.mutate(
      {
        host: v.host.trim(),
        port: Number(v.port),
        username: v.username.trim(),
        from: v.from.trim(),
        password: v.password || null,
      },
      {
        onSuccess: () => {
          setDraft({});
          // In the setup, the button that moves on says it, and a toast would cover the test that has just appeared.
          if (!outside) toast.ok(s('saved'));
          onSaved?.();
        },
      },
    );
  };

  return (
    <>
      {/* `tabIndex`: takes the focus when the button that removed the server is gone. */}
      <form ref={form} id={outside?.id} tabIndex={-1} noValidate onSubmit={submit} className="space-y-4 outline-none">
        <Group
          label={t('service')}
          hint={service ? t(`notes.${service.note}`, { service: service.name }) : t('serviceHint')}
        >
          <Menu
            trigger={
              <Button
                aria-label={t('serviceCurrent', { service: service?.name ?? t('otherService') })}
                className="font-[400]"
              >
                {service?.name ?? t('otherService')}
                <CaretDownIcon size={12} weight="bold" className="text-icon" />
              </Button>
            }
          >
            {MAIL_SERVICES.map((x) => (
              <MenuItem
                key={x.id}
                checked={x.id === service?.id}
                onSelect={() => x.id !== service?.id && set(fromService(x, email))}
              >
                {x.name}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem checked={!service} onSelect={() => service && set({ host: '' })}>
              {t('otherService')}
            </MenuItem>
          </Menu>
        </Group>

        <div className="grid gap-4 @lg:grid-cols-[1fr_7rem]">
          <Field label={t('host')} error={errors.host}>
            <Input
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              inputMode="url"
              placeholder="smtp.example.com"
              {...bind('host')}
            />
          </Field>
          <Field label={t('port')} error={errors.port}>
            <Input autoComplete="off" inputMode="numeric" maxLength={5} className="tabular-nums" {...bind('port')} />
          </Field>
        </div>
        <p className="-mt-3! text-[13px] text-soft @lg:text-right">{t('portHint')}</p>
        <div className="grid gap-4 @lg:grid-cols-2">
          <Field label={t('username')} hint={t('usernameHint')} error={errors.username}>
            <Input autoComplete="off" autoCapitalize="none" spellCheck={false} {...bind('username')} />
          </Field>
          <Field label={t('password')} hint={keepsPassword && t('passwordKept')} error={errors.password}>
            {/* Not the person's own password: their password manager must not fill it in. */}
            <PasswordInput autoComplete="new-password" {...bind('password')} />
          </Field>
        </div>
        <Field label={t('from')} hint={t('fromHint')} error={errors.from}>
          <Input
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Agora <agora@example.com>"
            className="@lg:max-w-[calc(50%-0.5rem)]"
            {...bind('from')}
          />
        </Field>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {!outside && (
            <Button type="submit" variant="primary" disabled={!dirty && !!saved} loading={save.isPending}>
              {c('save')}
            </Button>
          )}
          {!outside && dirty && (
            <Button
              variant="ghost"
              disabled={save.isPending}
              onClick={() => {
                setDraft({});
                setErrors({});
              }}
            >
              {c('cancel')}
            </Button>
          )}
          {saved && !dirty && (
            <Button variant="ghost" onClick={() => setRemoving(true)} className="text-red">
              {t('remove')}
            </Button>
          )}
        </div>
      </form>

      {saved && <TestMail key={email} email={email} blocked={dirty} />}

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('removeTitle')}
        description={
          <>
            {join === 'domain' ? t('removeTextDomain') : t('removeText')}
            {locked > 0 && (
              <span className="mt-2 block font-[550] text-ink">{t('removeLocked', { count: locked })}</span>
            )}
          </>
        }
        action={t('remove')}
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              setRemoving(false);
              setDraft({});
              toast.ok(t('removed'));
            },
          })
        }
      />
    </>
  );
}

/** Uses the saved server, so it waits for the changes to be saved. */
function TestMail({ email, blocked }: { email: string; blocked: boolean }) {
  const t = useT('settings.mail');
  const test = useTestMail();
  const [to, setTo] = useState(email);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const address = to.trim();
    test.mutate({ to: address }, { onSuccess: () => toast.ok(t('testSent', { email: address })) });
  };
  return (
    <form onSubmit={submit} className="mt-8 animate-fade">
      <Field label={t('test')} hint={blocked ? t('testBlocked') : t('testHint')}>
        <span className="flex flex-wrap gap-2">
          <Input
            type="email"
            autoCapitalize="none"
            spellCheck={false}
            aria-label={t('testTo')}
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              test.reset();
            }}
            className="min-w-0 flex-1 basis-48 @lg:max-w-80"
          />
          <Button
            type="submit"
            loading={test.isPending}
            disabled={blocked || !isEmail(to.trim())}
            className="pointer-coarse:h-10"
          >
            {t('testSend')}
          </Button>
        </span>
      </Field>
      {/* Said here and not in a toast, which would leave: the answer of the mail server is needed to correct the
          fields. */}
      {test.error && (
        <p role="alert" className="mt-1 text-[13px] text-red wrap-anywhere">
          {test.error.message}
        </p>
      )}
    </form>
  );
}

const Group = ({ label, hint, children }: { label: string; hint: ReactNode; children: ReactNode }) => (
  <div>
    <p className="mb-1 text-[13px] font-[550]">{label}</p>
    {children}
    <p aria-live="polite" className="mt-1 max-w-[60ch] text-[13px] text-pretty text-soft">
      {hint}
    </p>
  </div>
);

const MailSkeleton = () => (
  <div aria-busy className="space-y-4">
    {['h-8 w-36', 'h-8 w-full', 'h-8 w-full', 'h-8 w-80'].map((c, i) => (
      <div key={i} className="space-y-1.5">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className={`${c} max-w-full`} />
      </div>
    ))}
  </div>
);
