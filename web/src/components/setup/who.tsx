'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useLocale } from 'use-intl';
import { AuthField, describe, FIELD_TEXT, PasswordField, PasswordLevel } from '@/components/auth/parts';
import { Choice } from '@/components/settings/parts';
import { isEmail, readDomains } from '@/components/settings/rules';
import { Input } from '@/components/ui/controls';
import { toast } from '@/components/ui/toast';
import { ApiError, api, keys } from '@/lib/client/api';
import { noteText, useT } from '@/lib/i18n';
import { type Instance, type JoinPolicy, MIN_PASSWORD, type SetupOwner, type SignInMode, type User } from '@/lib/types';
import { Aside, StepPage, useAnswer } from './page';
import { companyOf } from './steps';

type Bad = { field: 'name' | 'email' | 'password' | 'workspace' | 'domains'; text: string } | null;

/** Creates the owner. Until then, nothing has been saved. */
export function WhoStep({
  mode,
  onMode,
  token,
  exposed,
  openAllowed,
  done,
  refused,
}: {
  mode: SignInMode;
  onMode: (m: SignInMode) => void;
  token: string | null;
  /** The instance can be reached from the network. */
  exposed: boolean;
  /** The server accepts to run without accounts. */
  openAllowed: boolean;
  done: (team: boolean) => void;
  refused: () => void;
}) {
  const t = useT('setup.who');
  const qc = useQueryClient();
  const locale = useLocale();
  // No toast for a refusal: most of them belong next to a field.
  const create = useMutation({ mutationFn: (v: SetupOwner) => api<User>('/setup/owner', { body: v }) });
  const team = mode === 'email';
  const [name, setName] = useAnswer('name', '');
  const [email, setEmail] = useAnswer('email', '');
  // `null`: still following the address.
  const [workspace, setWorkspace] = useAnswer<string | null>('workspace', null);
  const [domains, setDomains] = useAnswer<string | null>('domains', null);
  const [join, setJoin] = useAnswer<JoinPolicy>('join', 'invite');
  const [password, setPassword] = useState('');
  const [bad, setBad] = useState<Bad>(null);
  const fields = useRef<HTMLDivElement>(null);
  /** Takes the last failure off the screen: the next try makes it untrue. */
  const clear = useRef(() => {});
  const company = companyOf(email);

  const refuse = (field: NonNullable<Bad>['field'], text: string) => {
    setBad({ field, text });
    fields.current?.querySelector<HTMLElement>(`#setup-${field}`)?.focus();
  };
  const error = (field: NonNullable<Bad>['field']) => (bad?.field === field ? bad.text : null);
  /** What every text field shares. */
  const field = (id: NonNullable<Bad>['field'], set: (v: string) => void, hint = false) => ({
    big: true,
    id: `setup-${id}`,
    'aria-invalid': !!error(id) || undefined,
    'aria-describedby': describe(error(id) ? `setup-${id}-error` : hint && `setup-${id}-hint`),
    className: FIELD_TEXT,
    onChange: (e: { target: { value: string } }) => {
      set(e.target.value);
      if (bad?.field === id) setBad(null);
    },
  });

  async function submit(): Promise<void> {
    // Read from the page: a password manager can fill a field without telling React.
    const secret = fields.current?.querySelector<HTMLInputElement>('#setup-password')?.value ?? '';
    const who = name.trim();
    const address = email.trim().toLowerCase();
    const listed = readDomains(domains ?? company.domain);
    if (!who) return refuse('name', t('nameMissing'));
    if (team) {
      if (!isEmail(address)) return refuse('email', address ? t('emailWrong') : t('emailMissing'));
      if (secret.length < MIN_PASSWORD) return refuse('password', t('passwordShort', { min: MIN_PASSWORD }));
      const [wrong] = listed.wrong;
      if (wrong) return refuse('domains', t('domainWrong', { domain: wrong }));
      if (join === 'domain' && !listed.domains.length) return refuse('domains', t('domainMissing'));
    }
    setBad(null);
    clear.current();
    try {
      const me = await create.mutateAsync({
        token,
        locale,
        // Someone alone is not asked for it. The settings can change it.
        workspaceName: (team && (workspace ?? company.workspace).trim()) || 'Agora',
        mode,
        domains: team ? listed.domains : [],
        join: team ? join : null,
        name: who,
        email: team ? address : null,
        password: team ? secret : null,
      });
      qc.setQueryData(keys.me, me);
    } catch (e) {
      const code = e instanceof ApiError ? e.note.code : '';
      if (code === 'setup_token_refused') return refused();
      // Claimed from another window in the meantime: the address of the instance now leads elsewhere.
      if (code === 'already_set_up') void qc.invalidateQueries({ queryKey: keys.instance });
      const where = code.startsWith('domain_')
        ? 'domains'
        : code.startsWith('email_')
          ? 'email'
          : code.startsWith('password_')
            ? 'password'
            : code.startsWith('name_')
              ? 'name'
              : null;
      const text = e instanceof ApiError ? e.message : noteText({ code: 'internal', params: {} });
      if (where) refuse(where, text);
      else clear.current = toast.error(text);
      return;
    }
    // Written at once: the next step must not wait for the instance to be read again.
    qc.setQueryData<Instance>(
      keys.instance,
      (i) =>
        i && {
          ...i,
          locale,
          setup: 'configure',
          needsSetupToken: false,
          signIn: { ...i.signIn, mode, domains: team ? listed.domains : [], join },
        },
    );
    void qc.invalidateQueries({ queryKey: keys.instance });
    void qc.invalidateQueries({ queryKey: keys.settings });
    done(team);
  }

  return (
    <StepPage
      form
      title={t('title')}
      next={{ label: team ? t('createTeam') : undefined, run: () => void submit(), loading: create.isPending }}
    >
      <fieldset>
        <legend className="sr-only">{t('title')}</legend>
        <Choice
          name="mode"
          checked={!team}
          disabled={!openAllowed}
          onChange={() => (onMode('none'), setBad(null))}
          label={t('solo')}
          hint={t(openAllowed ? 'soloHint' : 'soloRefused')}
        />
        <Choice
          name="mode"
          checked={team}
          onChange={() => (onMode('email'), setBad(null))}
          label={t('team')}
          hint={t('teamHint')}
        />
      </fieldset>
      {exposed && !team && <Aside className="mt-3">{t('soloExposed')}</Aside>}

      <div ref={fields} className="mt-6 space-y-4">
        <AuthField id="setup-name" label={team ? t('name') : t('firstName')} error={error('name')}>
          <Input
            {...field('name', setName)}
            autoFocus
            autoComplete={team ? 'name' : 'given-name'}
            maxLength={80}
            value={name}
          />
        </AuthField>
        {team && (
          <div className="animate-fade space-y-4">
            <AuthField id="setup-email" label={t('email')} error={error('email')}>
              <Input
                {...field('email', setEmail)}
                type="email"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
              />
            </AuthField>
            <PasswordField
              id="setup-password"
              label={t('password')}
              autoComplete="new-password"
              error={error('password')}
              describedBy="setup-password-level"
              onChange={(e) => {
                setPassword(e.target.value);
                if (bad?.field === 'password') setBad(null);
              }}
            >
              <PasswordLevel id="setup-password-level" password={password} hidden={!!error('password')} />
            </PasswordField>
            <AuthField id="setup-workspace" label={t('workspace')}>
              <Input
                {...field('workspace', setWorkspace)}
                autoComplete="organization"
                maxLength={80}
                placeholder="Agora"
                value={workspace ?? company.workspace}
              />
            </AuthField>
            <AuthField id="setup-domains" label={t('domains')} error={error('domains')}>
              <Input
                {...field('domains', setDomains, true)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t('domainsExample')}
                value={domains ?? company.domain}
              />
              {!error('domains') && (
                <p id="setup-domains-hint" className="mt-1 text-[13px] text-pretty text-soft">
                  {t('domainsHint')}
                </p>
              )}
            </AuthField>
            <fieldset>
              <legend className="mb-1 text-[13px] font-[550]">{t('join')}</legend>
              <Choice
                name="join"
                checked={join === 'invite'}
                onChange={() => setJoin('invite')}
                label={t('invite')}
                hint={t('inviteHint')}
              />
              <Choice
                name="join"
                checked={join === 'domain'}
                onChange={() => setJoin('domain')}
                label={t('domain')}
                hint={t('domainHint')}
              />
            </fieldset>
          </div>
        )}
      </div>
    </StepPage>
  );
}
