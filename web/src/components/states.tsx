'use client';

import { Component, type ReactNode, useEffect } from 'react';
import { isRefusal } from '@/lib/client/api';
import { noteText, useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { Page } from './page';
import { Button, button } from './ui/controls';
import { Empty } from './ui/display';

/** The server has not answered yet, or refuses this address. It is asked again on its own, and by hand. */
export function Down({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useT('common');
  return (
    <main role="alert" className="flex h-dvh flex-col">
      <Empty
        title={t('downTitle')}
        action={
          <Button variant="primary" onClick={retry}>
            {t('retry')}
          </Button>
        }
      >
        {isRefusal(error) ? noteText(error.note) : t('downText')}
      </Empty>
    </main>
  );
}

export function NotFound() {
  const t = useT('common');
  return (
    <Page title={t('notFoundTitle')}>
      <Empty
        title={t('notFoundTitle')}
        action={
          <Link href="/" className={button('primary')}>
            {t('allQuestions')}
          </Link>
        }
      >
        {t('notFoundText')}
      </Empty>
    </Page>
  );
}

/** What was asked for could not be read, or drawn. `text` says why. */
export function Failed({ text, retry }: { text: string; retry: () => void }) {
  const t = useT('common');
  return (
    <div role="alert" className="flex flex-1 flex-col">
      <Empty title={t('crashTitle')} action={<Button onClick={retry}>{t('retry')}</Button>}>
        {text}
      </Empty>
    </div>
  );
}

/** Catches what a screen could not draw. Give it the address as a `key`: leaving the screen leaves the error. */
export class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError = (error: Error) => ({ error });
  render() {
    return this.state.error ? <Broken error={this.state.error} /> : this.props.children;
  }
}

function Broken({ error }: { error: Error }) {
  const t = useT('common');
  useEffect(() => console.error(error), [error]);
  return (
    <Page title={t('crashTitle')}>
      {/* A reload: the server may have been updated since this tab was opened. */}
      <Failed text={t('crashText')} retry={() => location.reload()} />
    </Page>
  );
}
