'use client';

import { Page } from '@/components/page';
import { useAgents } from '@/lib/client/api';
import { useT } from '@/lib/i18n';

/** `/settings`: the models, then rounds, language, about you, and the line that connects Claude Code. */
export function Settings() {
  const t = useT('settings');
  const { data: agents = [] } = useAgents();
  return (
    <Page title={t('title')}>
      <h1>{t('takePart', { count: agents.filter((a) => a.available && !a.deleted).length })}</h1>
    </Page>
  );
}
