import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Button, Field, Input, PasswordInput } from '@/components/ui/controls';
import { Avatar, Pill } from '@/components/ui/display';
import { ConfirmDialog, Dialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { ApiError, useDeleteKey, useLeave, useMe, useNewKey, usePatchMe } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { MIN_PASSWORD, type Person } from '@/lib/types';
import { Command } from './command';
import { About, Language, Section } from './parts';

/** What belongs to whoever is signed in. */
export function Account() {
  const t = useT('settings');
  const common = useT('common');
  const leave = useLeave();
  const [changing, setChanging] = useState(false);
  const { person } = useMe().data!;
  if (!person) return null; // The sign-in page is about to take this place.
  const { id, name, email, admin } = person;
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
        <Avatar of={{ who: 'person', id, name }} size={48} />
        <div className="min-w-0 flex-1 basis-48">
          <h1 className="title wrap-anywhere">{name}</h1>
          <p className="flex flex-wrap items-center gap-x-2 wrap-anywhere text-soft">
            {email}
            {admin && <Pill color="blue">{t('admin')}</Pill>}
          </p>
        </div>
        <Button loading={leave.isPending} onClick={() => leave.mutate()}>
          {common('signOut')}
        </Button>
      </header>
      <Section title={t('name')} text={t('nameText')}>
        <Name saved={name} />
      </Section>
      <Section title={t('password')} text={t('passwordText')}>
        <Button onClick={() => setChanging(true)}>{t('changePassword')}</Button>
        <Dialog open={changing} onOpenChange={setChanging} title={t('changePassword')}>
          <PasswordForm person={person} onDone={() => setChanging(false)} />
        </Dialog>
      </Section>
      <Language />
      <About />
      <Key />
    </>
  );
}

/** Saved when the person leaves the field, or with Enter. */
function Name({ saved }: { saved: string }) {
  const t = useT('settings');
  const patch = usePatchMe();
  const [text, setText] = useState<string | null>(null);
  const save = () => {
    if (patch.isPending) return;
    if (text === null || text.trim() === saved) return setText(null);
    patch.mutate({ name: text }, { onSuccess: () => setText(null) });
  };
  return (
    <div className="max-w-80">
      <Input
        aria-label={t('name')}
        aria-invalid={patch.isError || undefined}
        autoComplete="name"
        value={text ?? saved}
        onChange={(e) => (setText(e.target.value), patch.reset())}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') setText(null), patch.reset();
        }}
      />
      <p role="status" className="h-0 pt-1 text-[13px] text-soft">
        {patch.isSuccess && t('saved')}
        {patch.error && <span className="text-red">{patch.error.message}</span>}
      </p>
    </div>
  );
}

function PasswordForm({ person, onDone }: { person: Person; onDone: () => void }) {
  const t = useT('settings');
  const patch = usePatchMe();
  const form = useRef<HTMLFormElement>(null);
  const { error } = patch;
  const code = error instanceof ApiError ? error.note.code : '';
  const wrong = code === 'wrong_password';
  const change = () => error && patch.reset();
  useEffect(() => {
    if (error) form.current?.querySelector<HTMLInputElement>('[aria-invalid]')?.select();
  }, [error]);
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (patch.isPending) return;
    const typed = new FormData(e.currentTarget);
    const password = { current: String(typed.get('current')), next: String(typed.get('next')) };
    patch.mutate({ password }, { onSuccess: () => (toast(t('passwordChanged')), onDone()) });
  };
  return (
    <form ref={form} noValidate onSubmit={send} className="space-y-4">
      {/* For the password manager: whose password it is. */}
      <input type="email" autoComplete="username" value={person.email} readOnly hidden />
      <Field label={t('currentPassword')} error={wrong ? error?.message : null}>
        {(control) => <PasswordInput {...control} name="current" autoComplete="current-password" onChange={change} />}
      </Field>
      <Field label={t('nextPassword')} error={wrong ? null : error?.message} hint={t('atLeast', { min: MIN_PASSWORD })}>
        {(control) => <PasswordInput {...control} name="next" autoComplete="new-password" onChange={change} />}
      </Field>
      <Button type="submit" variant="primary" loading={patch.isPending} className="max-md:w-full">
        {t('changePassword')}
      </Button>
    </form>
  );
}

/** The key of this person for Claude Code. It is only shown once: the server does not keep it. */
function Key() {
  const t = useT('settings');
  const { hasKey } = useMe().data!;
  const create = useNewKey();
  const forget = useDeleteKey();
  const [asking, setAsking] = useState(false);
  // A new password ends the key, here or on another device: what is still on screen would open nothing.
  const key = hasKey ? create.data?.key : undefined;
  return (
    <Section title={t('connect')} text={t(key ? 'keyOnce' : hasKey ? 'keyThere' : 'keyNone')}>
      {key && (
        <div className="mb-2.5 animate-fade">
          <Command
            text={`claude mcp add --scope user --transport http agora ${location.origin}/api/mcp --header "X-Agora-Key: ${key}"`}
          />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {!key && (
          <Button loading={create.isPending} onClick={() => create.mutate()}>
            {t(hasKey ? 'keyReplace' : 'keyCreate')}
          </Button>
        )}
        {hasKey && <Button onClick={() => setAsking(true)}>{t('keyDelete')}</Button>}
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('keyDeleteTitle')}
        text={t('keyDeleteText')}
        action={t('keyDelete')}
        loading={forget.isPending}
        onConfirm={() => forget.mutate(undefined, { onSuccess: create.reset, onSettled: () => setAsking(false) })}
      />
    </Section>
  );
}
