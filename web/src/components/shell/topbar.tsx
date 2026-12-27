'use client';

import { ListIcon } from '@phosphor-icons/react';
import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { IconButton } from '@/components/ui/controls';
import { cn } from '@/lib/cn';
import { useShell } from './use-shell';

export interface Crumb {
  label: string;
  href?: string;
  icon?: ReactNode;
}

/** Barre du haut : fil d'Ariane à gauche, actions de la page à droite. */
export function TopBar({ crumbs, children }: { crumbs: Crumb[]; children?: ReactNode }) {
  const { prefs, toggle, setPeek, mobile } = useShell();
  return (
    <header className="sticky top-0 z-20 flex h-11 shrink-0 items-center gap-1 bg-paper px-3">
      <IconButton
        id="ouvrir-barre"
        label="Ouvrir la barre latérale"
        keys={mobile ? undefined : '⌘\\'}
        onClick={toggle}
        // Pas pointerenter : quand la barre se ferme, le bouton glisse sous une souris immobile et la rouvrirait.
        onPointerMove={(e) => e.pointerType === 'mouse' && !mobile && setPeek(true)}
        // Il cède sa place au même rythme que la barre, pour que le fil d'Ariane ne saute pas.
        inert={!mobile && prefs.open}
        className={cn('transition-[width,margin,opacity] duration-240 ease-out', prefs.open && 'md:-mr-1 md:w-0! md:opacity-0')}
      >
        <ListIcon size={16} weight="bold" />
      </IconButton>
      <nav aria-label="Fil d’Ariane" className="flex min-w-0 flex-1 items-center text-sm">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          const inner = (
            <>
              {c.icon && <span className="flex shrink-0 text-soft">{c.icon}</span>}
              <span className="truncate">{c.label}</span>
            </>
          );
          const box = cn('flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 pointer-coarse:h-10', !last && 'max-w-56 shrink-0 text-soft max-sm:hidden');
          return (
            <Fragment key={`${i}-${c.href ?? ''}`}>
              {c.href ? (
                <Link href={c.href} aria-current={last ? 'page' : undefined} className={cn(box, 'transition-colors duration-100 hover:bg-hover hover:text-ink')}>
                  {inner}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className={box}>
                  {inner}
                </span>
              )}
              {!last && <span aria-hidden className="px-0.5 text-faint max-sm:hidden">/</span>}
            </Fragment>
          );
        })}
      </nav>
      {children && <div className="flex shrink-0 items-center gap-1 pointer-coarse:gap-3">{children}</div>}
    </header>
  );
}
