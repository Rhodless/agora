'use client';

import { useLocale } from 'use-intl';
import { useInstance, useMe } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import type { SignIn } from '@/lib/types';
import { MailForm } from './mail-form';
import { PageHead, ReadOnlyNote, SettingRow } from './parts';
import { joinsByDomain } from './rules';
import { SignInForm } from './sign-in-form';

export function SignInSettings() {
  const t = useT('settings.signIn');
  const me = useMe();
  const signIn = useInstance().data?.signIn;
  if (!me.data || !signIn) return null; // Both are loaded before any page of the app opens.
  const admin = me.data.role === 'admin';
  return (
    <>
      <PageHead title={t('title')}>{t('lead')}</PageHead>
      {admin ? (
        <>
          <SignInForm />
          {signIn.mode === 'email' && (
            <section className="mt-10 animate-fade border-t border-line pt-7">
              <h2 className="text-[15px] font-semibold">{t('mailTitle')}</h2>
              <p className="mt-1 mb-5 max-w-[60ch] text-sm text-soft">{t('mailLead')}</p>
              <MailForm />
            </section>
          )}
        </>
      ) : (
        <>
          <ReadOnlyNote />
          <Summary signIn={signIn} />
        </>
      )}
    </>
  );
}

function Summary({ signIn }: { signIn: SignIn }) {
  const t = useT('settings.signIn');
  const locale = useLocale();
  const open = joinsByDomain(signIn);
  const domains = new Intl.ListFormat(locale).format(signIn.domains);
  return (
    <>
      <SettingRow label={t('domains')}>
        <p className="text-sm text-soft wrap-anywhere">{domains || t('domainsAny')}</p>
      </SettingRow>
      <SettingRow label={t('join')} hint={open ? t('joinDomainHint') : t('joinInviteHint')}>
        <p className="text-sm text-soft">{open ? t('joinDomain') : t('joinInvite')}</p>
      </SettingRow>
      <SettingRow label={t('proof')}>
        <p className="text-sm text-soft">{signIn.emailCodes ? t('proofCode') : t('proofPassword')}</p>
      </SettingRow>
    </>
  );
}
