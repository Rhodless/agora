'use client';

import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import { type FormEvent, useRef, useState } from 'react';
import { useLocale } from 'use-intl';
import { Button, Field, Input } from '@/components/ui/controls';
import { Dialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useCopy } from '@/components/ui/use-copy';
import { useInvite } from '@/lib/client/api';
import { noteText, useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import type { Invited, InviteLink, Role, SignIn, User } from '@/lib/types';
import { Choice } from './parts';
import { type AddressError, nameFrom, readAddress } from './rules';

export function InviteDialog({
  open,
  onOpenChange,
  members,
  signIn,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  members: User[];
  signIn: SignIn;
}) {
  const t = useT('settings.invite');
  const [sent, setSent] = useState<Invited | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSent(null); // on opening, not on closing: the link stays on screen while the dialog leaves
  }
  const done = (r: Invited) => {
    if (!r.emailed) return setSent(r);
    toast.ok(t('emailed', { email: r.user.email ?? r.user.name }));
    onOpenChange(false);
  };
  const who = sent && { name: sent.user.name, email: sent.user.email ?? '' };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={sent ? t('linkTitle') : t('title')}
      description={who ? t('linkFor', who) : signIn.emailCodes ? t('leadEmail') : t('leadLink')}
    >
      {sent ? (
        <LinkPanel sent={sent} onClose={() => onOpenChange(false)} />
      ) : (
        <NewMemberForm members={members} domains={signIn.domains} onCancel={() => onOpenChange(false)} onSent={done} />
      )}
    </Dialog>
  );
}

function NewMemberForm({
  members,
  domains,
  onCancel,
  onSent,
}: {
  members: User[];
  domains: string[];
  onCancel: () => void;
  onSent: (r: Invited) => void;
}) {
  const t = useT('settings.invite');
  const s = useT('settings');
  const c = useT('common');
  const locale = useLocale();
  const invite = useInvite();
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const [role, setRole] = useState<Role>('member');
  const [error, setError] = useState<string | null>(null);
  const [suffixWidth, setSuffixWidth] = useState(0);
  const suffix = domains.length === 1 ? `@${domains[0]}` : null;

  // Another domain being typed hides it, or the line would read as two domains.
  const tail = !address.includes('@') && suffix;

  const say = (e: AddressError) =>
    e === 'outside'
      ? t('outside', { domains: new Intl.ListFormat(locale, { type: 'disjunction' }).format(domains) })
      : e === 'empty'
        ? t('noAddress')
        : t('wrongAddress');
  const type = (raw: string) => {
    // A full address loses its suffix, already shown in the field.
    const v = raw.trim().toLowerCase();
    const short = suffix && v.endsWith(suffix) ? v.slice(0, -suffix.length) : v;
    setAddress(short);
    setError(null);
    if (!named) setName(nameFrom(short.replace(/@.*/, '')));
  };
  // Judged once the person leaves the field: a half-typed address is not a mistake.
  const check = () => {
    const read = readAddress(address, domains);
    if ('error' in read) return void (address && setError(say(read.error)));
    if (members.some((m) => m.email?.toLowerCase() === read.email))
      return void setError(t('taken', { email: read.email }));
    return read.email;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const email = check();
    if (email) invite.mutate({ email, name: name.trim(), role }, { onSuccess: onSent });
  };

  return (
    <form onSubmit={submit} className="space-y-4 pb-1">
      <Field label={t('email')} error={error}>
        <span className="relative block">
          <Input
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            inputMode="email"
            placeholder={suffix ? t('localPlaceholder') : `${t('localPlaceholder')}@${domains[0] ?? 'example.com'}`}
            aria-invalid={!!error || undefined}
            value={address}
            onChange={(e) => type(e.target.value)}
            onBlur={check}
            style={tail ? { paddingRight: suffixWidth + 18 } : undefined}
          />
          {tail && (
            <span
              ref={(el) => {
                if (el) setSuffixWidth(el.offsetWidth);
              }}
              title={tail}
              className="pointer-events-none absolute inset-y-0 right-2.5 flex max-w-[60%] items-center text-sm text-soft select-none pointer-coarse:text-base"
            >
              <span className="truncate">{tail}</span>
            </span>
          )}
        </span>
      </Field>
      <Field label={s('name')}>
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
        <legend className="mb-1 text-[13px] font-[550]">{s('role')}</legend>
        {(['member', 'admin'] as const).map((r) => (
          <Choice
            key={r}
            name="role"
            checked={role === r}
            onChange={() => setRole(r)}
            label={c(`role.${r}`)}
            hint={t(`${r}Hint`)}
          />
        ))}
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{c('cancel')}</Button>
        <Button
          type="submit"
          variant="primary"
          loading={invite.isPending}
          disabled={!address || !name.trim() || !!error}
        >
          {t('invite')}
        </Button>
      </div>
    </form>
  );
}

/** Link made from a member's menu: a new invitation, or a password reset for an active account. */
export function LinkDialog({
  open,
  onOpenChange,
  user,
  sent,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  user: User;
  sent: InviteLink;
}) {
  const t = useT('settings.invite');
  const who = { name: user.name, email: user.email ?? '' };
  const invited = user.status === 'invited';
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={invited ? t('linkTitle') : t('resetTitle')}
      description={invited ? t('linkAgain', who) : t('resetFor', who)}
    >
      <LinkPanel sent={sent} onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

function LinkPanel({ sent, onClose }: { sent: InviteLink; onClose: () => void }) {
  const t = useT('settings.invite');
  const c = useT('common');
  const input = useRef<HTMLInputElement>(null);
  const { copied, copy } = useCopy(input);
  return (
    <div className="animate-fade pb-1">
      {/* Every email will fail the same way until the mail server is corrected. */}
      {sent.emailError && (
        <p className="mb-3 text-sm wrap-anywhere">
          {noteText(sent.emailError)}{' '}
          <Link href="/settings/sign-in" className="rounded font-[550] text-blue-ink hover:underline">
            {t('mailSettings')}
          </Link>
        </p>
      )}
      {/* The server may answer with a path or with a whole address. */}
      <Input
        ref={input}
        readOnly
        aria-label={t('link')}
        value={new URL(sent.link, location.origin).href}
        onFocus={(e) => e.target.select()}
        className="text-[13px]"
      />
      <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-soft">
        <li>{t('linkPass')}</li>
        <li>{t('linkLife')}</li>
        <li>{t('linkOnce')}</li>
      </ul>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>{c('close')}</Button>
        <Button variant="primary" autoFocus onClick={async () => (await copy()) && toast.ok(t('linkCopied'))}>
          {copied ? <CheckIcon size={14} weight="bold" /> : <CopyIcon size={14} weight="fill" />}
          {t('copyLink')}
        </Button>
      </div>
    </div>
  );
}
