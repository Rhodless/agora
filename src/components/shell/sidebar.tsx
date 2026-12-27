'use client';

import {
  ArchiveIcon, CaretDoubleLeftIcon, CaretDownIcon, CaretRightIcon, DotsThreeIcon, GearSixIcon, LinkIcon, ListChecksIcon, MagnifyingGlassIcon,
  NotePencilIcon, PlusIcon, SignOutIcon, StarIcon, TrayIcon,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ProblemIcon } from '@/components/problems/pickers';
import { Button, IconButton, Kbd, Spinner } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Menu, MenuItem, MenuSeparator } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { api, useAgents, useDeleteProblem, useFavorite, useMe, useNotifications, useProblems } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import type { ProblemStatus, ProblemSummary } from '@/lib/types';
import { copyText } from './links';
import { openPalette } from './palette';
import { clampWidth, SIDE_MAX, SIDE_MIN } from './prefs';
import { useNewProblem } from './use-new-problem';
import { useShell } from './use-shell';

const OPEN_STATUSES: ProblemStatus[] = ['ouvert', 'debat', 'a_trancher'];
const MAX_ROWS = 12;

export function Sidebar() {
  const { prefs, mobile, drawer, setDrawer, peek, setPeek } = useShell();
  const panel = useRef<HTMLElement>(null);
  // La forme flottante survit à la fin du survol : la barre garde son contour pendant qu'elle glisse hors de l'écran.
  const [floating, setFloating] = useState(false);
  const shown = mobile ? drawer : prefs.open || peek;
  const float = !prefs.open && (peek || floating);

  useEffect(() => {
    if (prefs.open) setFloating(false);
  }, [prefs.open]);

  useEffect(() => {
    if (!peek) return;
    setFloating(true);
    const onMove = (e: PointerEvent) => {
      const el = panel.current;
      // Un menu ouvert depuis la barre la retient, même si le pointeur est sur le menu.
      if (!el || el.querySelector('[aria-haspopup=menu][aria-expanded=true]')) return;
      if (e.clientX > el.getBoundingClientRect().width + 16) setPeek(false);
    };
    document.addEventListener('pointermove', onMove);
    return () => document.removeEventListener('pointermove', onMove);
  }, [peek, setPeek]);

  useEffect(() => {
    if (!mobile || !drawer) return;
    panel.current?.focus();
    return () => document.getElementById('ouvrir-barre')?.focus();
  }, [mobile, drawer]);

  return (
    <>
      <div
        aria-hidden
        className="shrink-0 transition-[width] duration-240 ease-out group-data-dragging/shell:transition-none max-md:hidden"
        style={{ width: prefs.open ? 'var(--side-w)' : 0 }}
      />
      {!prefs.open && (
        <div aria-hidden className="fixed inset-y-0 left-0 z-30 w-2 max-md:hidden" onPointerEnter={(e) => e.pointerType === 'mouse' && setPeek(true)} />
      )}
      <div
        aria-hidden
        onClick={() => setDrawer(false)}
        className={cn('fixed inset-0 z-30 bg-[#0f0f0f66] transition-opacity duration-240 md:hidden', !drawer && 'pointer-events-none opacity-0')}
      />
      <aside
        ref={panel}
        tabIndex={-1}
        aria-label="Barre latérale"
        inert={!shown}
        onClick={(e) => (e.target as Element).closest('a') && setDrawer(false)}
        onTransitionEnd={(e) => e.target === e.currentTarget && !shown && setFloating(false)}
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex flex-col border-r border-line bg-side outline-none duration-240 ease-out',
          'max-md:w-[min(300px,85vw)] md:w-(--side-w)',
          prefs.open ? 'transition-[translate,top,bottom]' : 'transition-[translate]',
          drawer ? 'max-md:translate-x-0' : 'max-md:-translate-x-full',
          float && 'md:top-12 md:bottom-3 md:rounded-r-xl md:border-r-0 md:shadow-pop',
          prefs.open || peek ? 'md:translate-x-0' : float ? 'md:-translate-x-[calc(100%+40px)]' : 'md:-translate-x-full',
        )}
      >
        <Header />
        <PrimaryNav />
        <Problems />
        <Footer />
        {prefs.open && <Resizer />}
      </aside>
    </>
  );
}

function Header() {
  const { data: me } = useMe();
  const { toggle, mobile, prefs } = useShell();
  const { create, pending } = useNewProblem();
  const router = useRouter();

  const signOut = async () => {
    try {
      await api('/auth/logout', { body: {} });
      // Rechargement complet : rien du cache de ce compte ne reste en mémoire.
      location.href = '/connexion';
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="flex h-11 shrink-0 items-center gap-0.5 px-2">
      <Menu
        className="w-64"
        trigger={
          <button type="button" className="flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-sm font-semibold transition-colors duration-100 hover:bg-hover aria-expanded:bg-hover">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.svg" alt="" width={20} height={19} className="shrink-0" />
            <span className="truncate">Agora</span>
            <CaretDownIcon size={10} weight="bold" className="shrink-0 text-faint" />
          </button>
        }
      >
        {me && (
          <div className="flex items-center gap-2.5 px-2 py-2">
            <ActorAvatar kind="user" id={me.id} size={32} />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{me.name}</p>
              <p className="truncate text-xs text-soft">{me.email}</p>
            </div>
          </div>
        )}
        <MenuSeparator />
        <MenuItem icon={<GearSixIcon size={16} weight="fill" />} onSelect={() => router.push('/reglages')}>Réglages</MenuItem>
        <MenuItem icon={<SignOutIcon size={16} weight="bold" />} onSelect={() => void signOut()}>Se déconnecter</MenuItem>
      </Menu>
      <div className="flex-1" />
      <IconButton
        label={mobile || prefs.open ? 'Fermer la barre latérale' : 'Garder la barre ouverte'}
        keys={mobile ? undefined : '⌘\\'}
        onClick={toggle}
      >
        <CaretDoubleLeftIcon size={14} weight="bold" className={cn(!mobile && !prefs.open && 'rotate-180')} />
      </IconButton>
      <IconButton label="Nouveau problème" keys={mobile ? undefined : 'C'} onClick={() => create()} disabled={pending} aria-busy={pending}>
        {pending ? <Spinner /> : <NotePencilIcon size={18} weight="fill" />}
      </IconButton>
    </div>
  );
}

const ROW = 'flex h-[30px] w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm font-[500] transition-colors duration-100';
const rowTone = (active: boolean) => (active ? 'bg-active text-ink' : 'text-soft hover:bg-hover hover:text-ink');

function PrimaryNav() {
  const path = usePathname();
  const { mobile } = useShell();
  const { data } = useNotifications();
  const unread = data?.filter((n) => !n.readAt).length ?? 0;
  return (
    <nav aria-label="Principal" className="flex shrink-0 flex-col gap-px px-2 pt-1 pb-2">
      <button type="button" onClick={openPalette} className={cn(ROW, rowTone(false))}>
        <MagnifyingGlassIcon size={18} weight="bold" className="shrink-0 text-soft" />
        <span className="flex-1">Rechercher</span>
        {!mobile && <Kbd>⌘K</Kbd>}
      </button>
      <Link href="/boite" aria-current={path === '/boite' ? 'page' : undefined} className={cn(ROW, rowTone(path === '/boite'))}>
        <TrayIcon size={18} weight="fill" className="shrink-0 text-soft" />
        <span className="flex-1 truncate">Boîte de réception</span>
        {unread > 0 && (
          <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded bg-red px-1 text-[11px] font-semibold text-white tabular-nums">
            {unread > 99 ? '99+' : unread}
            <span className="sr-only"> non lues</span>
          </span>
        )}
      </Link>
      <Link href="/" aria-current={path === '/' ? 'page' : undefined} className={cn(ROW, rowTone(path === '/'))}>
        <ListChecksIcon size={18} weight="fill" className="shrink-0 text-soft" />
        <span className="flex-1 truncate">Problèmes</span>
      </Link>
    </nav>
  );
}

function Problems() {
  const { data, isPending, isError, error, refetch, isFetching } = useProblems();
  const { create, pending } = useNewProblem();
  const favorites = data?.filter((p) => p.favorite) ?? [];
  const current = data?.filter((p) => OPEN_STATUSES.includes(p.status)).sort((a, b) => b.updatedAt - a.updatedAt) ?? [];

  return (
    <nav aria-label="Pages" className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
      {favorites.length > 0 && (
        <Section id="favoris" label="Favoris">
          {favorites.map((p) => <ProblemRow key={p.id} problem={p} />)}
        </Section>
      )}
      <Section id="en-cours" label="En cours">
        {isPending ? (
          <div role="status" aria-label="Chargement des problèmes">
            {[62, 78, 48, 70, 55, 66].map((w) => (
              <div key={w} className="flex h-[30px] items-center gap-2 px-2">
                <Skeleton className="size-[18px] shrink-0" />
                <div style={{ width: `${w}%` }}><Skeleton className="h-3" /></div>
              </div>
            ))}
          </div>
        ) : isError && !data ? (
          <div role="alert" className="px-2 py-1 text-[13px] text-soft">
            <p>{error.message}</p>
            <Button size="sm" className="mt-2" loading={isFetching} onClick={() => void refetch()}>Réessayer</Button>
          </div>
        ) : (
          <>
            {current.slice(0, MAX_ROWS).map((p) => <ProblemRow key={p.id} problem={p} />)}
            {current.length > MAX_ROWS && (
              <Link href="/" className={cn(ROW, 'text-faint hover:bg-hover hover:text-ink')}>
                <DotsThreeIcon size={18} weight="bold" className="shrink-0" />
                Tout voir
              </Link>
            )}
            {!current.length && (
              <button type="button" disabled={pending} onClick={() => create()} className={cn(ROW, 'text-faint hover:bg-hover hover:text-ink')}>
                {pending ? <Spinner size={18} /> : <PlusIcon size={18} weight="bold" className="shrink-0" />}
                Nouveau problème
              </button>
            )}
          </>
        )}
      </Section>
    </nav>
  );
}

function Section({ id, label, children }: { id: string; label: string; children: ReactNode }) {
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
        className="group/titre flex h-[26px] items-center gap-1 rounded-md px-2 text-xs font-[550] text-faint transition-colors duration-100 hover:bg-hover hover:text-soft"
      >
        {label}
        <CaretRightIcon
          size={10}
          weight="bold"
          className={cn('transition-[rotate,opacity] duration-150 group-hover/titre:opacity-100 group-focus-visible/titre:opacity-100', open && 'rotate-90 opacity-0 max-md:opacity-100')}
        />
      </button>
      <div id={body} inert={!open} className={cn('grid transition-[grid-template-rows] duration-240 ease-out', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
        <div className="flex min-h-0 flex-col gap-px overflow-hidden">{children}</div>
      </div>
    </section>
  );
}

function ProblemRow({ problem: p }: { problem: ProblemSummary }) {
  const path = usePathname();
  const router = useRouter();
  const { data: me } = useMe();
  const favorite = useFavorite();
  const archive = useDeleteProblem();
  const [confirm, setConfirm] = useState(false);
  const href = `/p/${p.id}`;
  const active = path === href;
  const title = p.title || 'Sans titre';

  const copy = async () => ((await copyText(location.origin + href)) ? toast.ok('Lien copié') : toast.error('Le lien n’a pas pu être copié.'));
  const doArchive = () =>
    archive.mutateAsync(p.id).then(
      () => {
        setConfirm(false);
        toast.ok('Problème archivé');
        if (location.pathname === href) router.push('/');
      },
      () => setConfirm(false),
    );

  return (
    <div className={cn('group/ligne flex h-[30px] shrink-0 items-center rounded-md pr-1 transition-colors duration-100', active ? 'bg-active' : 'hover:bg-hover has-[[aria-expanded=true]]:bg-hover')}>
      <Link
        href={href}
        aria-current={active ? 'page' : undefined}
        className={cn('flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-2 text-sm', p.unread ? 'font-semibold text-ink' : cn('font-[500]', active ? 'text-ink' : 'text-soft group-hover/ligne:text-ink'))}
      >
        <span className="flex w-[18px] shrink-0 justify-center"><ProblemIcon icon={p.icon} size={15} /></span>
        <span className="truncate">{title}</span>
        {p.unread && <span className="sr-only">, non lu</span>}
      </Link>
      {p.busy && <Typing />}
      <Menu
        trigger={
          <button
            type="button"
            aria-label={`Actions pour ${title}`}
            className="hidden size-6 shrink-0 items-center justify-center rounded text-soft hover:bg-active hover:text-ink aria-expanded:flex aria-expanded:bg-active group-hover/ligne:flex group-has-[:focus-visible]/ligne:flex max-md:flex"
          >
            <DotsThreeIcon size={16} weight="bold" />
          </button>
        }
      >
        <MenuItem
          icon={<StarIcon size={16} weight="fill" />}
          onSelect={() => favorite.mutate({ id: p.id, on: !p.favorite })}
        >
          {p.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
        </MenuItem>
        <MenuItem icon={<LinkIcon size={16} weight="bold" />} onSelect={() => void copy()}>Copier le lien</MenuItem>
        {/* Le serveur réserve l'archivage à l'auteur et aux administrateurs. */}
        {me && (me.role === 'admin' || me.id === p.createdBy) && (
          <>
            <MenuSeparator />
            <MenuItem danger icon={<ArchiveIcon size={16} weight="fill" />} onSelect={() => setConfirm(true)}>Archiver</MenuItem>
          </>
        )}
      </Menu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Archiver « ${title} » ?`}
        description="La page, ses solutions et sa conversation quittent les listes et la recherche pour toute l’équipe. Les réponses en cours sont arrêtées."
        action="Archiver"
        loading={archive.isPending}
        onConfirm={() => void doArchive()}
      />
    </div>
  );
}

/** Trois points : un agent répond dans ce problème. */
const Typing = () => (
  <span className="mx-1 flex shrink-0 gap-[3px] group-hover/ligne:hidden max-md:mr-2">
    <span className="sr-only">Un agent répond</span>
    {[0, 160, 320].map((d) => (
      <span key={d} aria-hidden className="size-[5px] animate-pulse rounded-full bg-blue [animation-duration:1.1s]" style={{ animationDelay: `${d}ms` }} />
    ))}
  </span>
);

function Footer() {
  const path = usePathname();
  const { data } = useAgents();
  const agents = data?.filter((a) => a.enabled) ?? [];
  const ok = agents.filter((a) => a.lastCheckOk !== false).length;
  const onAgents = path === '/reglages/agents';
  const onSettings = path.startsWith('/reglages') && !onAgents;
  // « Disponible » se dit seulement d'un agent dont la dernière vérification a réussi.
  const state = !agents.length
    ? 'Aucun agent actif'
    : ok < agents.length
      ? `${ok} sur ${agents.length} disponibles`
      : `${ok} agent${ok > 1 ? 's' : ''} ${agents.every((a) => a.lastCheckOk) ? 'disponible' : 'actif'}${ok > 1 ? 's' : ''}`;
  return (
    <div className="flex shrink-0 flex-col gap-px border-t border-line p-2">
      <Link href="/reglages" aria-current={onSettings ? 'page' : undefined} className={cn(ROW, rowTone(onSettings))}>
        <GearSixIcon size={18} weight="fill" className="shrink-0 text-soft" />
        Réglages
      </Link>
      <Link href="/reglages/agents" aria-current={onAgents ? 'page' : undefined} className={cn(ROW, rowTone(onAgents))}>
        {data ? (
          <>
            {agents.length > 0 && (
              <span className="flex shrink-0 gap-0.5">
                {agents.map((a) => <ActorAvatar key={a.id} kind="agent" id={a.id} size={18} />)}
              </span>
            )}
            <span className="truncate text-[13px]">{state}</span>
          </>
        ) : (
          <>
            <span className="flex shrink-0 gap-0.5">
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="size-[18px]" />)}
            </span>
            <Skeleton className="h-3 w-24" />
          </>
        )}
      </Link>
    </div>
  );
}

/** Poignée de redimensionnement : souris, doigt, ou flèches du clavier. */
function Resizer() {
  const { prefs, setPrefs } = useShell();
  // Pendant le geste, seule la variable CSS change : aucun rendu React par pixel.
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const shell = document.getElementById('coquille')!;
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
      aria-label="Largeur de la barre latérale"
      aria-valuenow={prefs.width}
      aria-valuemin={SIDE_MIN}
      aria-valuemax={SIDE_MAX}
      tabIndex={0}
      onPointerDown={start}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
        if (step) setPrefs({ width: clampWidth(prefs.width + step) });
      }}
      className="group/poignee absolute inset-y-0 -right-1.5 w-3 cursor-col-resize touch-none focus-visible:outline-none max-md:hidden"
    >
      <span className="absolute inset-y-0 left-[4px] w-[3px] bg-line-strong opacity-0 transition-opacity duration-150 group-hover/poignee:opacity-100 group-focus-visible/poignee:bg-blue group-focus-visible/poignee:opacity-100 group-data-dragging/shell:opacity-100" />
    </div>
  );
}
