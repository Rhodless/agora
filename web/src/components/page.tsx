'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import { useOffline } from '@/lib/client/live';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Link, usePath } from '@/lib/router';
import { button } from './ui/controls';

/** The column of a screen. Its text starts at the same place everywhere. */
export const COLUMN = 'mx-auto w-full max-w-[960px] px-6 max-md:px-5';

/**
 * Every screen: the header, then `children` in a column that fills the rest of the page.
 * `title` names the tab. `heading` is written in the middle of the header, `actions` at its end.
 * `fixed`: the page never scrolls, whatever is too long scrolls inside.
 */
export function Page({
  title,
  heading,
  actions,
  fixed,
  children,
}: {
  title?: string;
  heading?: string;
  actions?: ReactNode;
  fixed?: boolean;
  children: ReactNode;
}) {
  const t = useT('common');
  const home = usePath() === '/';
  const offline = useOffline();
  const main = useRef<HTMLElement>(null);
  useEffect(() => void (document.title = title ? `${title} - Agora` : 'Agora'), [title]);
  // As a new page would, a new screen takes the focus, unless one of its fields has asked for it.
  useEffect(() => {
    if (document.activeElement === document.body) main.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className={cn('flex flex-col', fixed ? 'h-dvh' : 'min-h-dvh')}>
      <p role="status" className={offline ? 'bg-ink px-5 py-2 text-center text-[15px] text-white' : 'sr-only'}>
        {offline && t('offline')}
      </p>
      <header className="grid h-15 shrink-0 grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-4 px-5 max-md:grid-cols-[auto_minmax(0,1fr)_auto] max-md:gap-1 max-md:px-2.5">
        {home ? (
          <p className="flex items-center gap-2.5 pl-1 text-[18px] font-[650] max-md:pl-2.5">
            <img src="/logo.svg" alt="" className="size-6" />
            Agora
          </p>
        ) : (
          <Link
            href="/"
            aria-label={t('allQuestions')}
            className={button('quiet', 'justify-self-start gap-2.5 pl-1 max-md:px-2.5')}
          >
            <img src="/logo.svg" alt="" className="size-6" />
            <span className={cn(heading && 'max-md:hidden')}>{t('allQuestions')}</span>
          </Link>
        )}
        <p className="truncate text-[16px] font-[550]">{heading}</p>
        <div className="flex items-center gap-1 justify-self-end">{actions}</div>
      </header>
      <main ref={main} tabIndex={-1} aria-label={title} className="flex min-h-0 flex-1 flex-col outline-none">
        {children}
      </main>
    </div>
  );
}
