'use client';

import { ChatsIcon, PlugsConnectedIcon, RobotIcon, UserCircleIcon, UsersIcon } from '@phosphor-icons/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useRef } from 'react';
import { TopBar } from '@/components/shell/topbar';
import { cn } from '@/lib/cn';

const TABS = [
  { href: '/reglages', label: 'Mon compte', Icon: UserCircleIcon },
  { href: '/reglages/connexions', label: 'Connexions', Icon: PlugsConnectedIcon },
  { href: '/reglages/membres', label: 'Membres', Icon: UsersIcon },
  { href: '/reglages/agents', label: 'Agents', Icon: RobotIcon },
  { href: '/reglages/debats', label: 'Débats', Icon: ChatsIcon },
];

export function SettingsFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const current = TABS.find((t) => t.href === path) ?? TABS[0];
  const nav = useRef<HTMLElement>(null);
  // Sur mobile, les onglets débordent : celui qui est ouvert doit être entier.
  useEffect(() => void nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }), [path]);
  return (
    // Requêtes de conteneur et non d'écran : la largeur utile dépend de la barre latérale, ouverte ou non.
    <div className="@container flex h-full min-h-0 flex-col">
      <TopBar crumbs={[{ label: 'Réglages', href: '/reglages' }, { label: current.label }]} />
      <div className="flex min-h-0 flex-1 flex-col @3xl:flex-row">
        <nav ref={nav} aria-label="Réglages" className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-line px-3 py-1.5 @3xl:w-52 @3xl:flex-col @3xl:overflow-visible @3xl:border-r @3xl:border-b-0 @3xl:px-2 @3xl:py-4">
          {TABS.map(({ href, label, Icon }) => {
            const on = href === current.href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 text-sm whitespace-nowrap transition-colors duration-100 @3xl:h-7 @3xl:px-2',
                  on ? 'bg-active font-[550] text-ink' : 'text-soft hover:bg-hover hover:text-ink',
                )}
              >
                <Icon size={16} weight="fill" className={on ? 'text-ink' : 'text-faint'} />
                {label}
              </Link>
            );
          })}
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[860px] px-4 pt-6 pb-24 @3xl:px-10 @3xl:pt-9">
            <div className="@container">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
