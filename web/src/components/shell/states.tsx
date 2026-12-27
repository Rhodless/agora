'use client';

import { Component, type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { TopBar } from './topbar';

const LINK = 'inline-flex h-8 items-center rounded-md px-3 text-sm font-[550] transition-colors duration-100';

/** The server cannot be reached. `retry` settles once it has been asked again. */
export function Down({ retry }: { retry: () => unknown }) {
  const t = useT('shell');
  const words = useT('common');
  const [asking, setAsking] = useState(false);
  const again = async () => {
    setAsking(true);
    try {
      await retry();
    } catch {
      // Still away: this screen says it already.
    }
    setAsking(false);
  };
  return (
    <main role="alert" className="flex h-dvh animate-fade items-center justify-center">
      <Empty
        page
        title={t('downTitle')}
        action={
          <Button variant="primary" loading={asking} onClick={() => void again()}>
            {words('retry')}
          </Button>
        }
      >
        {t('downText')}
      </Empty>
    </main>
  );
}

/** No view at this address. */
export function NotFound() {
  const t = useT('shell');
  return (
    <>
      <TopBar crumbs={[{ label: t('notFound') }]} />
      <div className="flex flex-1 items-center justify-center pb-24">
        <Empty
          page
          title={t('notFoundTitle')}
          action={
            <Link href="/" className={`${LINK} bg-blue text-white hover:bg-blue-hover`}>
              {t('seeProblems')}
            </Link>
          }
        >
          {t('notFoundText')}
        </Empty>
      </div>
    </>
  );
}

interface BoundaryProps {
  /** Address of the view: leaving it leaves the error. */
  at: string | null;
  /** Inside the frame the sidebar stays usable. */
  framed?: boolean;
  children: ReactNode;
}

/** Catches what a view could not draw. */
export class Boundary extends Component<BoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError = (error: Error) => ({ error });
  componentDidUpdate(before: BoundaryProps) {
    if (this.state.error && before.at !== this.props.at) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <Broken error={this.state.error} framed={this.props.framed} />;
  }
}

function Broken({ error, framed }: { error: Error; framed?: boolean }) {
  const t = useT('shell');
  const words = useT('common');
  useEffect(() => console.error(error), [error]);
  const body = (
    <div
      role="alert"
      className={framed ? 'flex flex-1 items-center justify-center pb-24' : 'flex h-dvh items-center justify-center'}
    >
      <Empty
        page
        title={words('crashed')}
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            {/* A reload: the faulty data may be cached, or the server was updated and the files of this tab are
                gone. */}
            <Button variant="primary" onClick={() => location.reload()}>
              {words('retry')}
            </Button>
            {framed && (
              <Link href="/" className={`${LINK} hover:bg-hover`}>
                {t('seeProblems')}
              </Link>
            )}
          </div>
        }
      >
        {t('crashText')}
      </Empty>
    </div>
  );
  return framed ? (
    <>
      <TopBar crumbs={[{ label: t('error') }]} />
      {body}
    </>
  ) : (
    body
  );
}
