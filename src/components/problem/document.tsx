'use client';

import { CircleHalfIcon, ClockIcon, FlagIcon, type Icon, SmileyIcon, TagIcon, UserIcon, UsersThreeIcon } from '@phosphor-icons/react';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { IconPicker, OwnerPicker, PriorityPicker, ProblemIcon, StatusPicker, TagsPicker } from '@/components/problems/pickers';
import { Button } from '@/components/ui/controls';
import { ActorAvatar } from '@/components/ui/display';
import { type ProblemPatch, useAgents, useDirectory, useMessages, usePatchProblem } from '@/lib/client/api';
import { formatAgo } from '@/lib/labels';
import type { ProblemDetail } from '@/lib/types';
import { Body, type BodyHandle, type SaveState } from './body';
import { Decision } from './decision';
import { COLUMN } from './skeleton';
import { Solutions } from './solutions';

export function ProblemDocument({ problem: p, body, asking, onAsk, onState }: { problem: ProblemDetail; body: RefObject<BodyHandle | null>; asking: boolean; onAsk: (text: string) => void; onState: (s: SaveState) => void }) {
  const patch = usePatchProblem();
  const { name } = useDirectory();
  const set = (v: ProblemPatch) => patch.mutate({ id: p.id, ...v });

  return (
    <div className={COLUMN}>
      <div className="group/title">
        {p.icon ? (
          <IconPicker value={p.icon} onChange={(icon) => set({ icon })}>
            <button type="button" aria-label="Changer l’icône" className="-ml-3 mb-2 inline-flex rounded-lg p-1.5 transition-colors duration-100 hover:bg-hover">
              <ProblemIcon icon={p.icon} size={60} />
            </button>
          </IconPicker>
        ) : (
          <IconPicker value="" onChange={(icon) => set({ icon })}>
            <Button
              size="sm"
              variant="ghost"
              className="mb-1 -ml-2 px-2 text-soft transition-[opacity,background-color] duration-150 group-focus-within/title:opacity-100 group-hover/title:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)]:opacity-0"
            >
              <SmileyIcon size={16} weight="fill" /> Ajouter une icône
            </Button>
          </IconPicker>
        )}
        <Title problem={p} onEnter={() => body.current?.focus()} />
      </div>

      <div className="mt-4">
        <Property icon={CircleHalfIcon} label="Statut"><StatusPicker value={p.status} onChange={(status) => set({ status })} /></Property>
        <Property icon={FlagIcon} label="Priorité"><PriorityPicker value={p.priority} onChange={(priority) => set({ priority })} /></Property>
        <Property icon={UserIcon} label="Responsable"><OwnerPicker value={p.ownerId} onChange={(ownerId) => set({ ownerId })} /></Property>
        <Property icon={TagIcon} label="Étiquettes"><TagsPicker value={p.tags} onChange={(tags) => set({ tags })} /></Property>
        <Property icon={ClockIcon} label="Créé par">
          <span className="flex min-w-0 items-center gap-1.5 px-1.5">
            <ActorAvatar kind="user" id={p.createdBy} size={18} />
            <span className="truncate">{name(p.createdBy)}</span>
            <time dateTime={new Date(p.createdAt).toISOString()} title={new Date(p.createdAt).toLocaleString('fr-FR')} className="shrink-0 text-soft">{formatAgo(p.createdAt)}</time>
          </span>
        </Property>
      </div>

      <div className="mt-8">
        <Body ref={body} problem={p} onState={onState} />
      </div>

      <Solutions problem={p} onAsk={onAsk} banner={<DebateBanner problem={p} asking={asking} onAsk={onAsk} />} />
      <Decision problem={p} />
    </div>
  );
}

const Property = ({ icon: I, label, children }: { icon: Icon; label: string; children: ReactNode }) => (
  <div className="flex min-h-8 items-center pointer-coarse:min-h-10">
    <span className="flex w-32 shrink-0 items-center gap-2 text-soft sm:w-40">
      <I size={16} weight="fill" className="shrink-0 text-faint" /> {label}
    </span>
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

const TITLE = 'col-start-1 row-start-1 min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]';

function Title({ problem: p, onEnter }: { problem: ProblemDetail; onEnter: () => void }) {
  const patch = usePatchProblem();
  // null : le titre affiché est celui du serveur.
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<{ value: string; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const focused = useRef(false);
  const value = draft ?? p.title;

  const flush = () => {
    if (!pending.current) return;
    const { value: title, timer } = pending.current;
    clearTimeout(timer);
    pending.current = null;
    patch.mutate(
      { id: p.id, title },
      {
        // Tant que le champ a le focus, la saisie prime : le serveur retire l'espace final que l'on vient de taper.
        onSuccess: () => !focused.current && setDraft((d) => (d === title ? null : d)),
        // La saisie reste affichée et repart à la prochaine perte de focus.
        onError: () => void (pending.current ??= { value: title }),
      },
    );
  };
  useEffect(() => {
    // Un rechargement ou une fermeture ne démonte rien : c'est le dernier évènement garanti.
    const onHide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      flush();
    };
  }, []);

  return (
    // Le double invisible donne sa hauteur au champ, y compris quand la colonne change de largeur.
    <h1 className="grid text-[32px] leading-[1.2] font-[700] tracking-[-0.015em] sm:text-[38px]">
      <span aria-hidden className={`invisible ${TITLE}`}>{value || 'Sans titre'}{' '}</span>
      <textarea
        rows={1}
        aria-label="Titre du problème"
        placeholder="Sans titre"
        maxLength={300}
        autoFocus={!p.title && !p.body && !p.solutions.length}
        value={value}
        onChange={(e) => {
          const v = e.target.value.replace(/\s*\n\s*/g, ' ');
          setDraft(v);
          if (pending.current) clearTimeout(pending.current.timer);
          pending.current = { value: v, timer: setTimeout(flush, 500) };
        }}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          if (pending.current) flush();
          else setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          flush();
          onEnter();
        }}
        className={`resize-none overflow-hidden bg-transparent placeholder:text-faint ${TITLE}`}
      />
    </h1>
  );
}

const names = new Intl.ListFormat('fr-FR');

/** Proposé tant que rien n'a été débattu ni proposé. */
function DebateBanner({ problem: p, asking, onAsk }: { problem: ProblemDetail; asking: boolean; onAsk: (text: string) => void }) {
  const { data: messages } = useMessages(p.id);
  const { data: agents } = useAgents();
  const active = agents?.filter((a) => a.enabled).map((a) => a.name) ?? [];
  if (!messages || !agents || p.solutions.length || messages.some((m) => m.kind === 'debate') || p.status === 'decide' || p.status === 'abandonne') return null;
  const empty = !p.title.trim() && !p.body;

  return (
    <div className="flex animate-fade flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-wash px-4 py-3">
      <p className="min-w-52 flex-1 text-soft">
        {active.length === 0
          ? 'Aucun agent n’est actif. Activez-en un dans Réglages, Agents.'
          : empty
            ? 'Donnez un titre au problème pour que les agents puissent en débattre.'
            : active.length === 1
              ? `${active[0]} lit la page et répond dans le chat.`
              : `${names.format(active)} lisent la page, débattent dans un fil, puis postent leur consensus dans le chat.`}
      </p>
      <Button
        loading={asking}
        disabled={empty || !active.length}
        onClick={() => onAsk('Débattez de ce problème. Quelles solutions proposez-vous, avec quels compromis, et laquelle recommandez-vous ?')}
      >
        <UsersThreeIcon size={16} weight="fill" /> Débattre avec les agents
      </Button>
    </div>
  );
}
