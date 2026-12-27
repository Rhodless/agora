'use client';

import {
  ChatTeardropTextIcon, CopyIcon, DotsThreeIcon, LinkSimpleIcon, PencilSimpleIcon, SmileyStickerIcon, TrashIcon,
} from '@phosphor-icons/react';
import { DropdownMenu } from 'radix-ui';
import { memo, type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { copyText, messageHref } from '@/components/shell/links';
import { IconButton } from '@/components/ui/controls';
import { ActorAvatar } from '@/components/ui/display';
import { ConfirmDialog, Menu, MenuItem, MenuSeparator, Tip } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useDeleteMessage, useDirectory, useMe, useReact } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { formatAgo, formatTime } from '@/lib/labels';
import { readableMentions } from '@/lib/mentions';
import type { Message } from '@/lib/types';
import { Avatars, Dots, Elapsed, Notice, plural, Retry, Stop, useSmoothHeight } from './bits';
import { Composer } from './composer';
import { DebateCard } from './debate-card';
import { EmojiPicker } from './emoji-picker';
import { Markdown } from './markdown';

const QUICK = ['👍', '✅', '👀', '🎉', '❤️', '🤔'];
const fullDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short' });

const COARSE = '(pointer: coarse)';
/** Écran tactile : pas de survol, les actions passent par un bouton toujours visible. */
const useCoarse = () =>
  useSyncExternalStore(
    (f) => {
      const q = matchMedia(COARSE);
      q.addEventListener('change', f);
      return () => q.removeEventListener('change', f);
    },
    () => matchMedia(COARSE).matches,
    () => false,
  );

export interface MessageItemProps {
  m: Message;
  /** Suite d'un message du même auteur : ni avatar ni nom. */
  compact: boolean;
  /** Affiché dans le panneau de fil. */
  inThread: boolean;
  flash: boolean;
  /** Débat terminé ou absent : une prise de parole en échec peut être relancée seule. */
  settled: boolean;
  /** Point d'entrée au clavier : une seule ligne est dans l'ordre de tabulation, les flèches font le reste. */
  entry: boolean;
  onThread: (id: string | null) => void;
}

export const MessageItem = memo(function MessageItem({ m, compact, inThread, flash, settled, entry, onThread }: MessageItemProps) {
  const { name } = useDirectory();
  const { data: me } = useMe();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const blur = useRef(0);
  const coarse = useCoarse();
  const row = useRef<HTMLDivElement>(null);
  const sending = m.id.startsWith('tmp-');
  // Seul un message qui vient d'arriver apparaît en fondu : ni l'historique, ni mon message quand le serveur confirme son envoi.
  const [fresh] = useState(() => Date.now() - m.createdAt < 2500 && (sending || m.authorId !== me?.id));
  const active = hover || focus;
  const actions = !sending && !m.deleted && !editing && (active || coarse);
  const author = name(m.authorId);
  const time = (
    <time dateTime={new Date(m.createdAt).toISOString()} title={fullDate.format(m.createdAt)}>
      {formatTime(m.createdAt)}
    </time>
  );

  return (
    <div
      ref={row}
      role="article"
      aria-label={`${author}, ${formatTime(m.createdAt)}`}
      data-message={m.id}
      tabIndex={entry ? 0 : -1}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={(e) => {
        window.clearTimeout(blur.current);
        // Le focus passé dans un menu ou un sélecteur (portail) garde la barre ouverte ; un simple clic de souris, non.
        setFocus(!e.currentTarget.contains(e.target) || e.target.matches(':focus-visible'));
      }}
      onBlur={() => void (blur.current = window.setTimeout(() => setFocus(false)))}
      className={cn(
        'relative flex gap-2.5 bg-(--fond) px-4 outline-offset-[-2px] transition-colors duration-100 [--fond:var(--color-paper)]',
        compact ? 'py-[3px]' : 'pt-2 pb-[3px]',
        active && '[--fond:var(--color-side)]',
        flash && 'duration-300 [--fond:var(--color-tag-yellow)]',
        fresh && 'animate-fade',
      )}
    >
      <div className="w-9 shrink-0">
        {compact ? (
          <span className={cn('block pt-[3px] text-right text-[11px] leading-[18px] text-faint tabular-nums', !active && 'invisible')}>{time}</span>
        ) : (
          <ActorAvatar kind={m.authorKind} id={m.authorId} size={36} className="mt-0.5" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        {!compact && (
          <div className="flex items-baseline gap-2 leading-[22px]">
            <span className="truncate text-[15px] font-semibold">{author}</span>
            <span className="shrink-0 text-xs text-faint">{time}</span>
          </div>
        )}

        {editing ? (
          <div className="py-1">
            <Composer problemId={m.problemId} threadId={m.threadId} placeholder="Modifier le message" autoFocus edit={{ message: m, onDone: () => (setEditing(false), row.current?.focus()) }} />
          </div>
        ) : (
          <Body m={m} inThread={inThread} settled={settled} sending={sending} author={author} onThread={onThread} />
        )}

        {m.reactions.length > 0 && !m.deleted && <Reactions m={m} />}

        {m.thread && !inThread && m.kind !== 'debate' && (
          <button
            type="button"
            onClick={() => onThread(m.id)}
            className="mt-1 mb-0.5 -ml-1 flex max-w-full items-center gap-2 rounded-md px-1 py-1 text-[13px] transition-colors duration-100 hover:bg-active"
          >
            <Avatars actors={m.thread.participants} />
            <span className="shrink-0 font-semibold text-blue-ink">{plural(m.thread.count, 'réponse')}</span>
            <span className="truncate text-soft">Dernière réponse {formatAgo(m.thread.lastAt)}</span>
          </button>
        )}
      </div>

      {actions && (
        <Actions m={m} inThread={inThread} coarse={coarse} onThread={onThread} onEdit={() => setEditing(true)} onDelete={() => setConfirm(true)} />
      )}
      {(active || confirm) && <DeleteDialog m={m} open={confirm} onOpenChange={setConfirm} onDeleted={() => inThread && !m.threadId && !m.thread && onThread(null)} />}
    </div>
  );
});

/* ---------- Contenu ---------- */

function Body({ m, inThread, settled, sending, author, onThread }: { m: Message; inThread: boolean; settled: boolean; sending: boolean; author: string; onThread: (id: string | null) => void }) {
  if (m.deleted) return <p className="py-0.5 text-[15px] text-faint">Message supprimé</p>;
  if (m.kind === 'debate') return <DebateCard m={m} inThread={inThread} onThread={onThread} />;

  const writing = m.status === 'streaming' && !!m.text;
  const waiting = m.status === 'pending' || (m.status === 'streaming' && !m.text);
  // Une prise de parole appartient à un débat : on arrête le débat entier, depuis sa carte.
  const single = m.kind === 'text';
  return (
    <>
      {waiting && (
        <div className="flex min-h-7 flex-wrap items-center gap-x-3 text-[15px] text-soft">
          <span role="status">{author} réfléchit<Dots /></span>
          <Elapsed from={m.createdAt} />
          {single && <Stop id={m.id} />}
        </div>
      )}
      {!waiting && m.text && (
        <Fold live={writing} off={inThread}>
          <div className={cn('text-[15px] leading-[22px]', sending && 'text-soft', writing && 'ecriture')}>
            <Markdown text={m.text} />
            {m.editedAt && <span className="text-xs text-faint">(modifié)</span>}
          </div>
        </Fold>
      )}
      {writing && single && <div className="-ml-2.5"><Stop id={m.id} /></div>}
      {m.status === 'error' && (
        <Notice tone="error" action={(single || settled) && m.replyTo && <Retry id={m.id} label="Réessayer" />}>{m.error ?? `${author} n’a pas pu répondre.`}</Notice>
      )}
      {m.status === 'stopped' && <Notice tone="quiet" action={single && <Retry id={m.id} label="Relancer" />}>Réponse arrêtée</Notice>}
    </>
  );
}

const FOLDED = 320;

/** Replie un texte de plus de 14 lignes. Une réponse qu'on a vue s'écrire reste ouverte : la replier sous les yeux ferait sauter la page. */
function Fold({ live, off, children }: { live: boolean; off: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(live);
  const [tall, setTall] = useState(false);
  const text = useRef<HTMLDivElement>(null);
  const box = useSmoothHeight<HTMLDivElement>(open);
  if (live && !open) setOpen(true);

  useLayoutEffect(() => {
    const el = text.current;
    if (!el || off) return;
    const measure = () => setTall(el.offsetHeight > FOLDED + 60);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [off]);

  if (off) return children;
  const folded = tall && !open;
  const toggle = () => {
    if (open) {
      // En repliant, on ramène le début du message à l'écran au lieu de laisser le lecteur plus bas.
      const row = box.current?.closest('[data-message]');
      const scroller = row?.closest('[data-scroll]');
      if (row && scroller && row.getBoundingClientRect().top < scroller.getBoundingClientRect().top) row.scrollIntoView({ block: 'start' });
    }
    setOpen(!open);
  };
  return (
    <>
      <div
        ref={box}
        className={cn('relative', folded && 'overflow-clip')}
        style={folded ? { height: FOLDED } : undefined}
        onFocus={(e) => folded && e.target.matches(':focus-visible') && setOpen(true)}
      >
        <div ref={text}>{children}</div>
        {folded && <div aria-hidden className="absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-(--fond) to-transparent" />}
      </div>
      {tall && !live && (
        <button type="button" aria-expanded={open} onClick={toggle} className="-ml-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-blue-ink transition-colors duration-100 hover:bg-active">
          {open ? 'Réduire' : 'Lire la suite'}
        </button>
      )}
    </>
  );
}

/* ---------- Réactions ---------- */

function Reactions({ m }: { m: Message }) {
  const { data: me } = useMe();
  const { name } = useDirectory();
  const react = useReact();
  return (
    <div className="mt-1 mb-0.5 flex flex-wrap items-center gap-1">
      {m.reactions.map((r) => {
        const mine = !!me && r.userIds.includes(me.id);
        const names = r.userIds.map((id) => (id === me?.id ? 'Vous' : name(id))).join(', ');
        return (
          <Tip key={r.emoji} side="top" label={names}>
            <button
              type="button"
              aria-pressed={mine}
              aria-label={`${r.emoji} ${r.userIds.length} : ${names}. ${mine ? 'Retirer votre réaction' : 'Réagir aussi'}`}
              onClick={() => react.mutate({ id: m.id, emoji: r.emoji })}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded-full px-2 text-[13px] tabular-nums transition-colors duration-100',
                mine ? 'bg-blue-wash font-semibold text-blue-ink shadow-[inset_0_0_0_1px_var(--color-blue)]' : 'bg-hover text-soft hover:bg-active',
              )}
            >
              <span className="text-sm leading-none">{r.emoji}</span>
              {r.userIds.length}
            </button>
          </Tip>
        );
      })}
      <EmojiPicker onPick={(emoji) => react.mutate({ id: m.id, emoji })}>
        <IconButton label="Ajouter une réaction" size={24} className="rounded-full"><SmileyStickerIcon size={16} weight="fill" /></IconButton>
      </EmojiPicker>
    </div>
  );
}

/* ---------- Actions ---------- */

interface ActionsProps {
  m: Message;
  inThread: boolean;
  coarse: boolean;
  onThread: (id: string | null) => void;
  onEdit: () => void;
  onDelete: () => void;
}

function Actions({ m, inThread, coarse, onThread, onEdit, onDelete }: ActionsProps) {
  const { data: me } = useMe();
  const { name } = useDirectory();
  const react = useReact();
  const mine = m.authorKind === 'user' && m.authorId === me?.id;
  const text = m.debate?.consensus ? `${m.debate.consensus.headline}\n\n${m.debate.consensus.text}` : m.text;

  const copy = async (value: string, done: string) => ((await copyText(value)) ? toast.ok(done) : toast.error('La copie a échoué. Votre navigateur la bloque.'));
  const copyMessage = () => void copy(readableMentions(text, name), 'Message copié');
  const reply = !inThread && (() => onThread(m.id));
  const canDelete = m.authorKind !== 'user' || mine || me?.role === 'admin';

  const menu = (
    <Menu
      align="end"
      trigger={<IconButton label="Autres actions" size={coarse ? 32 : 28} side="top"><DotsThreeIcon size={18} weight="bold" /></IconButton>}
    >
      {coarse && (
        <>
          <div className="flex justify-between gap-1 p-1">
            {QUICK.map((emoji) => (
              <DropdownMenu.Item
                key={emoji}
                aria-label={`Réagir avec ${emoji}`}
                onSelect={() => react.mutate({ id: m.id, emoji })}
                className="flex size-9 items-center justify-center rounded-md text-xl outline-none data-[highlighted]:bg-hover"
              >
                {emoji}
              </DropdownMenu.Item>
            ))}
          </div>
          <MenuSeparator />
          {reply && <MenuItem icon={<ChatTeardropTextIcon size={16} weight="fill" />} onSelect={reply}>Répondre dans un fil</MenuItem>}
          {text && <MenuItem icon={<CopyIcon size={16} weight="fill" />} onSelect={copyMessage}>Copier le texte</MenuItem>}
        </>
      )}
      <MenuItem
        icon={<LinkSimpleIcon size={16} weight="bold" />}
        onSelect={() => void copy(location.origin + messageHref(m.problemId, m.id, m.threadId), 'Lien copié')}
      >
        Copier le lien
      </MenuItem>
      {mine && m.kind === 'text' && <MenuItem icon={<PencilSimpleIcon size={16} weight="fill" />} onSelect={onEdit}>Modifier</MenuItem>}
      {canDelete && (
        <>
          <MenuSeparator />
          <MenuItem danger icon={<TrashIcon size={16} weight="fill" />} onSelect={onDelete}>Supprimer</MenuItem>
        </>
      )}
    </Menu>
  );

  if (coarse) return <div className="-mr-2 shrink-0">{menu}</div>;
  return (
    <div role="toolbar" aria-label="Actions sur le message" className="absolute -top-4 right-4 z-10 flex animate-fade gap-0.5 rounded-lg bg-paper p-0.5 shadow-[0_0_0_1px_var(--color-line-strong)]">
      <EmojiPicker onPick={(emoji) => react.mutate({ id: m.id, emoji })}>
        <IconButton label="Réagir" side="top"><SmileyStickerIcon size={18} weight="fill" /></IconButton>
      </EmojiPicker>
      {reply && <IconButton label="Répondre dans un fil" side="top" onClick={reply}><ChatTeardropTextIcon size={18} weight="fill" /></IconButton>}
      {text && <IconButton label="Copier le texte" side="top" onClick={copyMessage}><CopyIcon size={18} weight="fill" /></IconButton>}
      {menu}
    </div>
  );
}

function DeleteDialog({ m, open, onOpenChange, onDeleted }: { m: Message; open: boolean; onOpenChange: (o: boolean) => void; onDeleted: () => void }) {
  const remove = useDeleteMessage();
  const running = m.status === 'pending' || m.status === 'streaming' || m.debate?.status === 'running' || m.debate?.status === 'synthesizing';
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={m.kind === 'debate' ? 'Supprimer ce débat ?' : 'Supprimer ce message ?'}
      description={
        <>
          {running && 'La réponse en cours sera arrêtée. '}
          {m.thread ? `Son fil reste lisible, avec ${plural(m.thread.count, 'réponse')}.` : 'Personne ne pourra le retrouver.'}
        </>
      }
      action="Supprimer"
      loading={remove.isPending}
      onConfirm={() => remove.mutate(m.id, { onSuccess: () => (onOpenChange(false), onDeleted()) })}
    />
  );
}
