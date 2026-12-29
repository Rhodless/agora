'use client';

import { SidebarSimpleIcon } from '@phosphor-icons/react';
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { useT } from '@/lib/i18n';
import { SIDEBAR } from './shell';

/** The column of a page of text. */
export const COLUMN = 'mx-auto w-full max-w-[756px] px-6 max-md:px-4';

/**
 * Every screen, beside the sidebar: a bar, then `children`, which scroll by themselves.
 * `title` names the tab. `heading` is written in the bar, `actions` at its end.
 */
export function Page({
  title,
  heading,
  actions,
  children,
}: {
  title?: string;
  heading?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const t = useT('common');
  const main = useRef<HTMLElement>(null);
  useEffect(() => void (document.title = title ? `${title} - Agora` : 'Agora'), [title]);
  // As a new page would, a new screen takes the focus, and is read out.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) main.current?.focus({ preventScroll: true });
  }, []);
  return (
    <main ref={main} tabIndex={-1} aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col bg-paper">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3 max-md:pl-1">
        <button
          type="button"
          popoverTarget={SIDEBAR}
          aria-label={t('allQuestions')}
          className="flex size-11 shrink-0 items-center justify-center rounded-md text-soft hover:bg-hover md:hidden"
        >
          <SidebarSimpleIcon size={20} weight="fill" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 [&>:last-child:not(:first-child)]:ml-1.5">
          {heading}
        </div>
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      </header>
      {children}
    </main>
  );
}
