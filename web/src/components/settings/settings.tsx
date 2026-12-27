'use client';

import {
  BuildingsIcon,
  ChatsIcon,
  CpuIcon,
  KeyIcon,
  RobotIcon,
  UserCircleIcon,
  UsersIcon,
} from '@phosphor-icons/react';
import { type ComponentType, useEffect, useRef } from 'react';
import { AgentsPanel } from '@/components/models/agents';
import { DebatesPanel } from '@/components/models/debates';
import { ProvidersPanel } from '@/components/models/providers';
import { NotFound } from '@/components/shell/states';
import { TopBar } from '@/components/shell/topbar';
import { McpIcon } from '@/components/ui/display';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Link, useKeptScroll } from '@/lib/router';
import { AccountSettings } from './account';
import { MembersSettings } from './members';
import { SignInSettings } from './sign-in';
import { TokensSettings } from './tokens';
import { WorkspaceSettings } from './workspace';

const GROUPS = [
  {
    id: 'you',
    tabs: [
      { id: 'account', Icon: UserCircleIcon },
      { id: 'mcp', Icon: McpIcon },
    ],
  },
  {
    id: 'workspace',
    tabs: [
      { id: 'workspace', Icon: BuildingsIcon },
      { id: 'members', Icon: UsersIcon },
      { id: 'sign-in', Icon: KeyIcon },
      { id: 'models', Icon: CpuIcon },
      { id: 'agents', Icon: RobotIcon },
      { id: 'debates', Icon: ChatsIcon },
    ],
  },
] as const;
type Tab = (typeof GROUPS)[number]['tabs'][number]['id'];

const PAGES: Record<Tab, ComponentType> = {
  account: AccountSettings,
  mcp: TokensSettings,
  workspace: WorkspaceSettings,
  members: MembersSettings,
  'sign-in': SignInSettings,
  models: ProvidersPanel,
  agents: AgentsPanel,
  debates: DebatesPanel,
};
const isTab = (s: string): s is Tab => Object.hasOwn(PAGES, s);

export function Settings({ section }: { section: string }) {
  const t = useT('settings');
  const nav = useRef<HTMLElement>(null);
  const scroll = useKeptScroll<HTMLDivElement>(`settings:${section}`);
  // On a phone the tabs overflow: the open one must be whole.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `section` is what moves `aria-current`.
  useEffect(
    () => void nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }),
    [section],
  );
  if (!isTab(section)) return <NotFound />;
  const Page = PAGES[section];
  return (
    // Container queries, not screen ones: the useful width depends on the sidebar, open or not.
    <div className="@container flex h-full min-h-0 flex-col">
      <TopBar crumbs={[{ label: t('title'), href: '/settings' }, { label: t(`nav.${section}`) }]} />
      <div className="flex min-h-0 flex-1 flex-col @3xl:flex-row">
        <nav
          ref={nav}
          aria-label={t('title')}
          className="flex shrink-0 overflow-x-auto border-b border-line px-3 py-1.5 @3xl:w-56 @3xl:flex-col @3xl:gap-5 @3xl:overflow-x-hidden @3xl:overflow-y-auto @3xl:border-r @3xl:border-b-0 @3xl:px-2 @3xl:py-4"
        >
          {GROUPS.map((g) => (
            <div
              key={g.id}
              role="group"
              aria-label={t(`groups.${g.id}`)}
              className="flex shrink-0 gap-0.5 not-first:ml-2 not-first:border-l not-first:border-line not-first:pl-2 @3xl:flex-col @3xl:not-first:ml-0 @3xl:not-first:border-l-0 @3xl:not-first:pl-0"
            >
              <p aria-hidden className="hidden px-2 pb-1 text-xs font-[550] text-faint @3xl:block">
                {t(`groups.${g.id}`)}
              </p>
              {g.tabs.map(({ id, Icon }) => {
                const on = id === section;
                return (
                  <Link
                    key={id}
                    href={`/settings/${id}`}
                    aria-current={on ? 'page' : undefined}
                    className={cn(
                      'flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 text-sm whitespace-nowrap transition-colors duration-100 pointer-coarse:h-10 @3xl:h-7 @3xl:px-2',
                      on ? 'bg-active font-[550] text-ink' : 'text-soft hover:bg-hover hover:text-ink',
                    )}
                  >
                    <Icon size={16} weight="fill" className={cn('shrink-0', on ? 'text-ink' : 'text-faint')} />
                    <span className="@3xl:truncate">{t(`nav.${id}`)}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div key={section} ref={scroll} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[860px] px-4 pt-6 pb-24 @3xl:px-10 @3xl:pt-10">
            <div className="@container animate-fade">
              <Page />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
