'use client';

import { ListIcon } from '@phosphor-icons/react';
import { Fragment, type ReactNode, useEffect } from 'react';
import { IconButton } from '@/components/ui/controls';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { MOD } from '@/lib/platform';
import { Link } from '@/lib/router';
import { useShell } from './use-shell';

interface Crumb {
  label: string;
  href?: string;
  icon?: ReactNode;
}

/**
 * Top bar: breadcrumb on the left, actions of the page on the right. The last crumb names the browser tab, unless it is
 * a link: the page is still loading.
 */
export function TopBar({ crumbs, children }: { crumbs: Crumb[]; children?: ReactNode }) {
  const t = useT('shell');
  const { prefs, toggle, setPeek, mobile } = useShell();
  const here = crumbs.at(-1);
  const title = here?.href === undefined && here?.label;
  useEffect(() => {
    if (title) document.title = `${title} · Agora`;
  }, [title]);
  return (
    <header className="sticky top-0 z-20 flex h-11 shrink-0 items-center gap-1 bg-paper px-3">
      <IconButton
        id="open-sidebar"
        label={t('openSidebar')}
        keys={mobile ? undefined : `${MOD}\\`}
        onClick={toggle}
        // Not pointerenter: when the sidebar closes, the button slides under a still mouse and would open it again.
        onPointerMove={(e) => e.pointerType === 'mouse' && !mobile && setPeek(true)}
        // It gives its place up at the pace of the sidebar, so the breadcrumb does not jump.
        inert={!mobile && prefs.open}
        className={cn(
          'transition-[width,margin,opacity] duration-240 ease-out',
          prefs.open && 'md:-mr-1 md:w-0! md:opacity-0',
        )}
      >
        <ListIcon size={16} weight="bold" />
      </IconButton>
      <nav aria-label={t('breadcrumb')} className="flex min-w-0 flex-1 items-center text-sm">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          const inner = (
            <>
              {c.icon && <span className="flex shrink-0 text-soft">{c.icon}</span>}
              <span className="truncate">{c.label}</span>
            </>
          );
          const box = cn(
            'flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 pointer-coarse:h-10',
            !last && 'max-w-56 shrink-0 text-soft max-sm:hidden',
          );
          return (
            <Fragment key={`${i}-${c.href ?? ''}`}>
              {c.href ? (
                <Link
                  href={c.href}
                  aria-current={last ? 'page' : undefined}
                  className={cn(box, 'transition-colors duration-100 hover:bg-hover hover:text-ink')}
                >
                  {inner}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className={box}>
                  {inner}
                </span>
              )}
              {!last && (
                <span aria-hidden className="px-0.5 text-faint max-sm:hidden">
                  /
                </span>
              )}
            </Fragment>
          );
        })}
      </nav>
      {children && <div className="flex shrink-0 items-center gap-1 pointer-coarse:gap-3">{children}</div>}
    </header>
  );
}
