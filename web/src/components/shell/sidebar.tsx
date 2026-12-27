'use client';

import {
  ArchiveIcon,
  ArrowClockwiseIcon,
  CaretDoubleLeftIcon,
  CaretDownIcon,
  CaretRightIcon,
  DotsThreeIcon,
  GearSixIcon,
  LinkIcon,
  ListChecksIcon,
  MagnifyingGlassIcon,
  NotePencilIcon,
  PlusIcon,
  SignOutIcon,
  StarIcon,
  TranslateIcon,
  TrayIcon,
} from '@phosphor-icons/react';
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { ProblemIcon } from '@/components/problems/pickers';
import { IconButton, Kbd, Spinner } from '@/components/ui/controls';
import { ActorAvatar, Flag, Skeleton } from '@/components/ui/display';
import { Menu, MenuItem, MenuSeparator, SubMenu } from '@/components/ui/overlay';
import {
  signOut,
  useAgents,
  useFavorite,
  useInstance,
  useLabelData,
  useMe,
  useNotifications,
  usePatchMe,
  useProblems,
} from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { useLabels } from '@/lib/labels';
import { MOD } from '@/lib/platform';
import { Link, navigate, usePath } from '@/lib/router';
import { LOCALES, type Locale, type ProblemSummary } from '@/lib/types';
import { ArchiveDialog } from './archive-dialog';
import { copyAndSay } from './links';
import { openPalette } from './palette';
import { clampWidth, isCurrent, SIDE_MAX, SIDE_MIN } from './prefs';
import { useNewProblem } from './use-new-problem';
import { useShell } from './use-shell';

const MAX_ROWS = 12;
/** Marks shown in the footer: the count beside them says the rest. */
const MAX_MARKS = 4;

export const Logo = () => <img src="/logo.svg" alt="" width={20} height={20} className="size-5 shrink-0" />;

export function Sidebar() {
  const t = useT('shell');
  const { prefs, mobile, drawer, setDrawer, peek, setPeek } = useShell();
  const panel = useRef<HTMLElement>(null);
  // The floating shape outlives the hover: the sidebar keeps its outline while it slides off the screen.
  const [floating, setFloating] = useState(false);
  const shown = mobile ? drawer : prefs.open || peek;
  const float = !prefs.open && (peek || floating);
  if (float !== floating) setFloating(float);

  useEffect(() => {
    if (!peek) return;
    const onMove = (e: PointerEvent) => {
      const el = panel.current;
      // A menu opened from the sidebar holds it, even with the pointer on the menu.
      if (!el || el.querySelector('[aria-haspopup=menu][aria-expanded=true]')) return;
      if (e.clientX > el.getBoundingClientRect().width + 16) setPeek(false);
    };
    document.addEventListener('pointermove', onMove);
    return () => document.removeEventListener('pointermove', onMove);
  }, [peek, setPeek]);

  useEffect(() => {
    if (mobile && drawer) panel.current?.focus();
  }, [mobile, drawer]);
  // Closed with the focus inside, it hands it to the button that opens it again; opened by that button, which goes
  // away, it takes it.
  useLayoutEffect(() => {
    if (!shown && panel.current?.contains(document.activeElement)) document.getElementById('open-sidebar')?.focus();
  }, [shown]);
  useLayoutEffect(() => {
    if (prefs.open && document.activeElement?.id === 'open-sidebar') panel.current?.focus();
  }, [prefs.open]);

  return (
    <>
      <div
        aria-hidden
        className="shrink-0 transition-[width] duration-240 ease-out group-data-dragging/shell:transition-none max-md:hidden"
        style={{ width: prefs.open ? 'var(--side-w)' : 0 }}
      />
      {!prefs.open && (
        <div
          aria-hidden
          className="fixed inset-y-0 left-0 z-30 w-2 max-md:hidden"
          onPointerMove={(e) => e.pointerType === 'mouse' && setPeek(true)}
        />
      )}
      <div
        aria-hidden
        onClick={() => setDrawer(false)}
        className={cn(
          'fixed inset-0 z-30 bg-[#0f0f0f66] transition-opacity duration-240 md:hidden',
          !drawer && 'pointer-events-none opacity-0',
        )}
      />
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: hears the links it holds, Enter on them is a click too. */}
      <aside
        ref={panel}
        tabIndex={-1}
        aria-label={t('sidebar')}
        inert={!shown}
        onClick={(e) => (e.target as Element).closest('a') && setDrawer(false)}
        onTransitionEnd={(e) => e.target === e.currentTarget && !shown && setFloating(false)}
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex flex-col border-r border-line bg-side outline-none duration-240 ease-out',
          'max-md:w-[min(300px,85vw)] md:w-(--side-w)',
          prefs.open ? 'transition-[translate,top,bottom]' : 'transition-[translate]',
          drawer ? 'max-md:translate-x-0' : 'max-md:-translate-x-full',
          float && 'md:top-12 md:bottom-3 md:rounded-r-xl md:border-r-0 md:shadow-pop',
          prefs.open || peek
            ? 'md:translate-x-0'
            : float
              ? 'md:-translate-x-[calc(100%+40px)]'
              : 'md:-translate-x-full',
        )}
      >
        <Header />
        <PrimaryNav />
        <ProblemLinks />
        <SidebarFooter />
        {prefs.open && <Resizer />}
      </aside>
    </>
  );
}

function Header() {
  const t = useT('shell');
  const { data: me } = useMe();
  const { data: instance } = useInstance();
  const { toggle, mobile, prefs } = useShell();
  const { create, pending } = useNewProblem();

  return (
    <div className="flex h-11 shrink-0 items-center gap-0.5 px-2 pointer-coarse:gap-3">
      <Menu
        className="w-64"
        trigger={
          <button
            type="button"
            className="flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-sm font-semibold transition-colors duration-100 hover:bg-hover aria-expanded:bg-hover pointer-coarse:h-10"
          >
            <Logo />
            <span className="truncate">{instance?.name || 'Agora'}</span>
            <CaretDownIcon size={12} weight="bold" className="shrink-0 text-icon" />
          </button>
        }
      >
        {me && (
          <div className="flex items-center gap-2.5 px-2 py-2">
            <ActorAvatar kind="user" id={me.id} size={32} />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{me.name}</p>
              {me.email && <p className="truncate text-xs text-soft">{me.email}</p>}
            </div>
          </div>
        )}
        <MenuSeparator />
        <LanguageMenu />
        <MenuItem icon={<GearSixIcon size={16} weight="fill" />} onSelect={() => navigate('/settings')}>
          {t('settings')}
        </MenuItem>
        {/* Without sign-in there is no session to leave. */}
        {instance?.signIn.mode === 'email' && (
          <MenuItem icon={<SignOutIcon size={16} weight="bold" />} onSelect={() => void signOut()}>
            {t('signOut')}
          </MenuItem>
        )}
      </Menu>
      <div className="flex-1" />
      <IconButton
        label={mobile || prefs.open ? t('closeSidebar') : t('keepSidebar')}
        keys={mobile ? undefined : `${MOD}\\`}
        onClick={toggle}
      >
        <CaretDoubleLeftIcon size={14} weight="bold" className={cn(!mobile && !prefs.open && 'rotate-180')} />
      </IconButton>
      <IconButton
        label={t('newProblem')}
        keys={mobile ? undefined : 'C'}
        onClick={() => create()}
        disabled={pending}
        aria-busy={pending}
      >
        {pending ? <Spinner /> : <NotePencilIcon size={18} weight="fill" />}
      </IconButton>
    </div>
  );
}

/** Each language in its own words, so that anyone finds the way back to theirs. */
function LanguageMenu() {
  const t = useT('shell');
  const { data: me } = useMe();
  const { data: instance } = useInstance();
  const patch = usePatchMe();
  const mine = me?.locale ?? instance?.locale;
  return (
    <SubMenu icon={<TranslateIcon size={16} weight="bold" />} label={t('language')} hint={mine && LOCALES[mine]}>
      {(Object.entries(LOCALES) as [Locale, string][]).map(([id, name]) => (
        <MenuItem
          key={id}
          icon={<Flag locale={id} />}
          checked={id === mine}
          onSelect={() => id !== mine && patch.mutate({ locale: id })}
        >
          <span lang={id}>{name}</span>
        </MenuItem>
      ))}
    </SubMenu>
  );
}

const ROW =
  'flex h-[30px] w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm font-[500] transition-colors duration-100 pointer-coarse:h-10';
const rowTone = (active: boolean) => (active ? 'bg-active text-ink' : 'text-soft hover:bg-hover hover:text-ink');

function PrimaryNav() {
  const t = useT('shell');
  const path = usePath();
  const { mobile, setDrawer } = useShell();
  const { data } = useNotifications();
  const unread = data?.filter((n) => !n.readAt).length ?? 0;
  return (
    <nav aria-label={t('main')} className="flex shrink-0 flex-col gap-px px-2 pt-1 pb-2">
      <button
        type="button"
        onClick={() => {
          // The chosen result can be on the page already open: nothing else would close the drawer.
          // Closed first: the focus goes to the button of the drawer, and the palette will give it back.
          flushSync(() => setDrawer(false));
          openPalette();
        }}
        className={cn(ROW, rowTone(false))}
      >
        <MagnifyingGlassIcon size={18} weight="bold" className="shrink-0 text-soft" />
        <span className="flex-1 truncate">{t('search')}</span>
        {!mobile && <Kbd>{MOD}K</Kbd>}
      </button>
      <Link
        href="/inbox"
        aria-current={path === '/inbox' ? 'page' : undefined}
        className={cn(ROW, rowTone(path === '/inbox'))}
      >
        <TrayIcon size={18} weight="fill" className="shrink-0 text-soft" />
        <span className="flex-1 truncate">{t('inbox')}</span>
        {unread > 0 && (
          <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded bg-red px-1 text-[11px] font-semibold text-white tabular-nums">
            <span aria-hidden>{unread > 99 ? '99+' : unread}</span>
            <span className="sr-only">{t('unread', { count: unread })}</span>
          </span>
        )}
      </Link>
      <Link href="/" aria-current={path === '/' ? 'page' : undefined} className={cn(ROW, rowTone(path === '/'))}>
        <ListChecksIcon size={18} weight="fill" className="shrink-0 text-soft" />
        <span className="flex-1 truncate">{t('problems')}</span>
      </Link>
    </nav>
  );
}

function ProblemLinks() {
  const t = useT('shell');
  const problems = useProblems();
  const labels = useLabelData();
  const { create, pending } = useNewProblem();
  const { status } = useLabels();
  // Without the statuses, nobody can tell which ones are in progress.
  const data = labels.data && problems.data;
  const isError = problems.isError || labels.isError;
  const favorites = problems.data?.filter((p) => p.favorite) ?? [];
  const inProgress = (p: ProblemSummary) => isCurrent(status(p.status).kind);
  // Decided while someone reads it, a problem keeps its row until they leave the page.
  const path = usePath();
  const [kept, setKept] = useState<string>();
  const here = data?.find((p) => path === `/p/${p.id}`);
  const keep = here && (inProgress(here) || here.id === kept) ? here.id : undefined;
  if (keep !== kept) setKept(keep);
  // A favorite has its row above: a problem is listed once.
  const current =
    data?.filter((p) => !p.favorite && (inProgress(p) || p.id === keep)).sort((a, b) => b.updatedAt - a.updatedAt) ??
    [];
  const quiet = cn(ROW, 'text-faint hover:bg-hover hover:text-ink');

  return (
    <nav aria-label={t('pages')} aria-busy={!data && !isError} className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
      {favorites.length > 0 && (
        <SidebarSection id="favorites" label={t('favorites')}>
          {favorites.map((p) => (
            <ProblemRow key={p.id} problem={p} />
          ))}
        </SidebarSection>
      )}
      <SidebarSection id="current" label={t('current')}>
        {current.slice(0, MAX_ROWS).map((p) => (
          <ProblemRow key={p.id} problem={p} />
        ))}
        {current.length > MAX_ROWS && (
          <Link href="/" className={quiet}>
            <DotsThreeIcon size={18} weight="bold" className="shrink-0" />
            <span className="truncate">{t('seeAll')}</span>
          </Link>
        )}
        {data && !current.length && (
          <button type="button" disabled={pending} onClick={() => create()} className={quiet}>
            {pending ? <Spinner size={18} /> : <PlusIcon size={18} weight="bold" className="shrink-0" />}
            <span className="truncate">{t('newProblem')}</span>
          </button>
        )}
        {!data &&
          (isError ? (
            <Failed
              busy={problems.isFetching || labels.isFetching}
              retry={() => [problems, labels].forEach((q) => q.isError && void q.refetch())}
            />
          ) : (
            <RowsLoading />
          ))}
      </SidebarSection>
    </nav>
  );
}

function Failed({ busy, retry }: { busy: boolean; retry: () => void }) {
  const t = useT('shell');
  const words = useT('common');
  return (
    <div role="alert" className="px-2 py-1 text-[13px] text-soft">
      {t('problemsFailed')}
      <button
        type="button"
        disabled={busy}
        onClick={retry}
        className="-mx-1.5 mt-0.5 flex h-7 items-center gap-1.5 rounded-md px-1.5 font-[550] text-ink hover:bg-hover pointer-coarse:h-10"
      >
        {busy ? <Spinner /> : <ArrowClockwiseIcon size={14} weight="bold" />}
        {words('retry')}
      </button>
    </div>
  );
}

export const RowsLoading = ({ widths = [68, 52, 76, 60, 44] }: { widths?: number[] }) => (
  <div aria-hidden className="flex flex-col gap-px">
    {widths.map((w) => (
      <div key={w} className={ROW}>
        <Skeleton className="size-[18px] shrink-0" />
        <div style={{ width: `${w}%` }}>
          <Skeleton className="h-3" />
        </div>
      </div>
    ))}
  </div>
);

function SidebarSection({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const { prefs, setPrefs } = useShell();
  const body = useId();
  const open = !prefs.closed.includes(id);
  return (
    <section className="mt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={body}
        onClick={() => setPrefs({ closed: open ? [...prefs.closed, id] : prefs.closed.filter((s) => s !== id) })}
        className="group/head flex h-[26px] items-center gap-1 rounded-md px-2 text-xs font-[550] text-faint transition-colors duration-100 hover:bg-hover hover:text-soft pointer-coarse:h-10"
      >
        {label}
        <CaretRightIcon
          size={12}
          weight="bold"
          className={cn(
            'transition-[rotate,opacity] duration-150 group-hover/head:opacity-100 group-focus-visible/head:opacity-100',
            open && 'rotate-90 opacity-0 pointer-coarse:opacity-100',
          )}
        />
      </button>
      <div
        id={body}
        inert={!open}
        className={cn(
          'grid transition-[grid-template-rows] duration-240 ease-out',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="flex min-h-0 flex-col gap-px overflow-hidden">{children}</div>
      </div>
    </section>
  );
}

function ProblemRow({ problem: p }: { problem: ProblemSummary }) {
  const t = useT('shell');
  const words = useT('common');
  const path = usePath();
  const { data: me } = useMe();
  const favorite = useFavorite();
  const [confirm, setConfirm] = useState(false);
  const href = `/p/${p.id}`;
  const active = path === href;
  const title = p.title || words('untitled');

  // The server's rule.
  const canArchive = me?.role === 'admin' || me?.id === p.createdBy;

  return (
    <div
      className={cn(
        'group/row flex h-[30px] shrink-0 items-center rounded-md pr-1 transition-colors duration-100 pointer-coarse:h-10',
        active ? 'bg-active' : 'hover:bg-hover has-[[aria-expanded=true]]:bg-hover',
      )}
    >
      <Link
        href={href}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-2 text-sm',
          p.unread
            ? 'font-semibold text-ink'
            : cn('font-[500]', active ? 'text-ink' : 'text-soft group-hover/row:text-ink'),
        )}
      >
        <span className="flex w-[18px] shrink-0 justify-center">
          <ProblemIcon icon={p.icon} size={15} />
        </span>
        <span className="truncate">{title}</span>
        {p.unread && <span className="sr-only">{t('unreadPage')}</span>}
      </Link>
      {p.busy && <Typing label={t('agentAnswering')} />}
      <Menu
        trigger={
          <button
            type="button"
            aria-label={t('actionsFor', { title })}
            // Folded, not `hidden`: the title keeps the width, and the Tab key still reaches the button.
            className="flex h-6 w-0 shrink-0 items-center justify-center overflow-hidden rounded text-soft opacity-0 hover:bg-active hover:text-ink aria-expanded:w-6 aria-expanded:bg-active aria-expanded:opacity-100 group-hover/row:w-6 group-hover/row:opacity-100 group-has-[:focus-visible]/row:w-6 group-has-[:focus-visible]/row:opacity-100 pointer-coarse:h-10 pointer-coarse:min-w-10 pointer-coarse:opacity-100"
          >
            <DotsThreeIcon size={16} weight="bold" />
          </button>
        }
      >
        <MenuItem
          icon={<StarIcon size={16} weight="fill" />}
          onSelect={() => favorite.mutate({ id: p.id, on: !p.favorite })}
        >
          {t(p.favorite ? 'removeFavorite' : 'addFavorite')}
        </MenuItem>
        <MenuItem icon={<LinkIcon size={16} weight="bold" />} onSelect={() => void copyAndSay(location.origin + href)}>
          {words('copyLink')}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          danger={canArchive}
          disabled={!canArchive}
          hint={canArchive ? undefined : t('authorOnly')}
          icon={<ArchiveIcon size={16} weight="fill" />}
          onSelect={() => setConfirm(true)}
        >
          {t('archive')}
        </MenuItem>
      </Menu>
      <ArchiveDialog problem={p} open={confirm} onOpenChange={setConfirm} />
    </div>
  );
}

/** Three dots: an agent is answering in this problem. */
const Typing = ({ label }: { label: string }) => (
  <span className="mx-1 flex shrink-0 gap-[3px] group-hover/row:hidden max-md:mr-2">
    <span className="sr-only">{label}</span>
    {[0, 160, 320].map((d) => (
      <span
        key={d}
        aria-hidden
        className="size-[5px] animate-pulse rounded-full bg-blue [animation-duration:1.1s]"
        style={{ animationDelay: `${d}ms` }}
      />
    ))}
  </span>
);

function SidebarFooter() {
  const t = useT('shell');
  const path = usePath();
  const { data } = useAgents();
  const agents = data?.filter((a) => a.enabled && !a.deleted) ?? [];
  const ready = agents.filter((a) => a.available).length;
  const onAgents = path === '/settings/agents';
  const onSettings = !!path?.startsWith('/settings') && !onAgents;
  return (
    <div className="flex shrink-0 flex-col gap-px border-t border-line p-2">
      <Link href="/settings" aria-current={onSettings ? 'page' : undefined} className={cn(ROW, rowTone(onSettings))}>
        <GearSixIcon size={18} weight="fill" className="shrink-0 text-soft" />
        <span className="truncate">{t('settings')}</span>
      </Link>
      {data ? (
        <Link
          href="/settings/agents"
          aria-current={onAgents ? 'page' : undefined}
          className={cn(ROW, rowTone(onAgents))}
        >
          {agents.length > 0 && (
            // The words come first: the marks that do not fit beside them wrap out of sight.
            <span className="flex h-[18px] min-w-[18px] flex-wrap gap-x-0.5 overflow-hidden">
              {/* Those that can answer come first. */}
              {agents
                .toSorted((a, b) => +b.available - +a.available)
                .slice(0, MAX_MARKS)
                .map((a) => (
                  <ActorAvatar key={a.id} kind="agent" id={a.id} size={18} />
                ))}
            </span>
          )}
          <span className="max-w-[calc(100%-26px)] shrink-0 truncate text-[13px]">
            {!agents.length
              ? t('agentsNone')
              : ready < agents.length
                ? t('agentsPartly', { ready, total: agents.length })
                : t('agentsReady', { count: ready })}
          </span>
        </Link>
      ) : (
        <FooterLoading />
      )}
    </div>
  );
}

export const FooterLoading = () => (
  <div aria-hidden className={ROW}>
    <span className="flex shrink-0 gap-0.5">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="size-[18px]" />
      ))}
    </span>
    <Skeleton className="h-3 w-24" />
  </div>
);

/** Resize handle: mouse, finger, or the arrow keys. */
function Resizer() {
  const t = useT('shell');
  const { prefs, setPrefs } = useShell();
  // During the gesture only the CSS variable changes: no React render per pixel.
  const start = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const shell = document.getElementById('shell')!;
    const from = e.clientX - prefs.width;
    let width = prefs.width;
    handle.setPointerCapture(e.pointerId);
    shell.dataset.dragging = '';
    const move = (m: PointerEvent) => {
      width = clampWidth(m.clientX - from);
      shell.style.setProperty('--side-w', `${width}px`);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener(
      'lostpointercapture',
      () => {
        handle.removeEventListener('pointermove', move);
        delete shell.dataset.dragging;
        setPrefs({ width });
      },
      { once: true },
    );
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('sidebarWidth')}
      aria-valuenow={prefs.width}
      aria-valuemin={SIDE_MIN}
      aria-valuemax={SIDE_MAX}
      tabIndex={0}
      onPointerDown={start}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
        if (step) setPrefs({ width: clampWidth(prefs.width + step) });
      }}
      className="group/handle absolute inset-y-0 -right-1.5 w-3 cursor-col-resize touch-none focus-visible:outline-none max-md:hidden"
    >
      <span className="absolute inset-y-0 left-[4px] w-[3px] bg-line-strong opacity-0 transition-opacity duration-150 group-hover/handle:opacity-100 group-focus-visible/handle:bg-blue group-focus-visible/handle:opacity-100 group-data-dragging/shell:opacity-100" />
    </div>
  );
}
