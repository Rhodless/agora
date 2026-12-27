'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownIcon, ArrowUpIcon, CaretRightIcon, CheckCircleIcon, DotsThreeIcon, HandshakeIcon, MinusIcon, PencilSimpleIcon, PlusIcon, TrashIcon, UsersThreeIcon, WarningCircleIcon, XCircleIcon,
} from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Markdown } from '@/components/chat/markdown';
import { Button, IconButton, Input } from '@/components/ui/controls';
import { ActorAvatar, Pill } from '@/components/ui/display';
import { ConfirmDialog, Menu, MenuItem, MenuSeparator, Tip } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { keys, type SolutionInput, useCreateSolution, useDeleteSolution, useDirectory, useMe, usePatchSolution, useVote } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { formatAgo, SOLUTION_STATUS, TAG_CLASS, VOTE } from '@/lib/labels';
import { type ProblemDetail, type Solution, SOLUTION_STATUSES, type SolutionStatus, VOTE_VALUES, type VoteValue } from '@/lib/types';
import { changes, type SolutionDraft, valuesOf } from './edits';
import { useFocusBack, useKept } from './kept';
import { Reveal } from './reveal';
import { SolutionForm } from './solution-form';

const NEW = 'nouvelle';
const RANK: Record<SolutionStatus, number> = { retenue: 0, proposee: 1, compromis: 1, ecartee: 2 };
const VOTE_ICON = { valide: CheckCircleIcon, reserve: WarningCircleIcon, refuse: XCircleIcon };

/** Écrit tout de suite dans la page ouverte ; le serveur confirme par un rechargement. */
function usePaint(problemId: string) {
  const qc = useQueryClient();
  return {
    paint: (fn: (s: Solution) => Solution) => qc.setQueryData<ProblemDetail>(keys.problem(problemId), (p) => p && { ...p, solutions: p.solutions.map(fn) }),
    reload: () => void qc.invalidateQueries({ queryKey: keys.problem(problemId) }),
  };
}

export function Solutions({ problem, banner, onAsk }: { problem: ProblemDetail; banner: ReactNode; onAsk: (text: string) => void }) {
  const create = useCreateSolution();
  const reorder = usePatchSolution();
  const { paint, reload } = usePaint(problem.id);
  // Formulaires ouverts, par solution ; NEW pour celle que l'on ajoute.
  const [drafts, setDrafts] = useKept<Record<string, SolutionDraft>>(`agora:solutions:${problem.id}`, {});
  // Un brouillon retrouvé au chargement ne prend pas le focus : la page défilerait toute seule.
  const [fresh, setFresh] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const list = [...problem.solutions].sort((a, b) => RANK[a.status] - RANK[b.status] || a.position - b.position || a.createdAt - b.createdAt);
  const order = list.map((s) => s.id).join();

  const adding = NEW in drafts;
  // Un collègue a supprimé la solution pendant qu'on la modifiait : la saisie peut repartir en nouvelle solution.
  const orphans = Object.keys(drafts).filter((id) => id !== NEW && !list.some((s) => s.id === id) && Object.keys(changes(drafts[id])).length > 0);

  const write = (id: string, d: SolutionDraft) => setDrafts((all) => ({ ...all, [id]: d }));
  const open = (id: string, s?: Solution) => {
    setFresh(true);
    write(id, { start: valuesOf(s), v: valuesOf(s) });
  };
  const close = (id: string) => {
    setDrafts(({ [id]: _, ...rest }) => rest);
    if (id === NEW) add.current?.focus();
  };
  /** mutateAsync : la suite a lieu même si l'on a quitté la page entre-temps. */
  const submitNew = (id: string, v: SolutionInput) =>
    void create.mutateAsync({ ...v, problemId: problem.id }).then(() => (close(id), toast.ok('Solution ajoutée')), () => {});

  // Le serveur renumérote tout : prendre la place de la voisine suffit, dans les deux sens.
  const move = (s: Solution, to: Solution) => {
    const down = to.position > s.position;
    paint((x) => {
      if (x.id === s.id) return { ...x, position: to.position };
      const between = down ? x.position > s.position && x.position <= to.position : x.position < s.position && x.position >= to.position;
      return between ? { ...x, position: x.position + (down ? -1 : 1) } : x;
    });
    reorder.mutate({ id: s.id, problemId: problem.id, position: to.position }, { onError: reload });
  };
  /** Voisine du même groupe : une solution retenue ne passe pas sous une proposée. */
  const near = (i: number, step: 1 | -1) => (list[i + step] && RANK[list[i + step].status] === RANK[list[i].status] ? () => move(list[i], list[i + step]) : undefined);

  return (
    <section aria-labelledby="solutions" className="mt-14">
      <header className="flex min-h-8 items-center gap-2 pb-3">
        <h2 id="solutions" className="text-xl font-[650]">Solutions</h2>
        {list.length > 0 && <span className="text-[15px] text-soft">{list.length}</span>}
        <Button ref={add} size="sm" variant="ghost" className="ml-auto" aria-expanded={adding} onClick={() => adding || open(NEW)}>
          <PlusIcon size={14} weight="bold" /> Ajouter une solution
        </Button>
      </header>

      <Reveal open={adding}>
        <div className="border-t border-line pt-4 pb-6">
          {adding && (
            <SolutionForm draft={drafts[NEW]} action="Ajouter la solution" loading={create.isPending} autoFocus={fresh} onChange={(d) => write(NEW, d)} onCancel={() => close(NEW)} onSubmit={(v) => submitNew(NEW, v)} />
          )}
        </div>
      </Reveal>

      {orphans.map((id) => (
        <div key={id} className="border-t border-line pt-4 pb-6">
          <p role="status" className="mb-3 text-soft">Cette solution a été supprimée pendant que vous la modifiiez. Votre texte est gardé ici.</p>
          <SolutionForm
            draft={drafts[id]}
            action="Ajouter la solution"
            loading={create.isPending}
            autoFocus={false}
            onChange={(d) => write(id, d)}
            onCancel={() => close(id)}
            onSubmit={() => submitNew(id, changes({ start: valuesOf(), v: drafts[id].v }))}
          />
        </div>
      ))}

      {!list.length && !adding && <p className="border-t border-line py-3 text-soft">Aucune solution pour l’instant.</p>}
      {banner}

      {list.map((s, i) => (
        <motion.div key={s.id} layout="position" layoutDependency={order}>
          <SolutionBlock
            solution={s}
            draft={drafts[s.id]}
            autoFocus={fresh}
            onEdit={() => open(s.id, s)}
            onDraft={(d) => write(s.id, d)}
            onClose={() => close(s.id)}
            onUp={near(i, -1)}
            onDown={near(i, 1)}
            onAsk={onAsk}
          />
        </motion.div>
      ))}
    </section>
  );
}

function SolutionBlock({ solution: s, draft, autoFocus, onEdit, onDraft, onClose, onUp, onDown, onAsk }: {
  solution: Solution; draft?: SolutionDraft; autoFocus: boolean; onEdit: () => void; onDraft: (d: SolutionDraft) => void; onClose: () => void; onUp?: () => void; onDown?: () => void; onAsk: (text: string) => void;
}) {
  const patch = usePatchSolution();
  const remove = useDeleteSolution();
  const { paint, reload } = usePaint(s.problemId);
  const { name } = useDirectory();
  const { data: me } = useMe();
  const canRemove = me?.role === 'admin' || s.authorKind === 'agent' || s.authorId === me?.id;
  const actions = useFocusBack(!!draft);
  const [removing, setRemoving] = useState(false);
  // null : ouverte, sauf si la solution est écartée.
  const [opened, setOpened] = useState<boolean | null>(null);
  const dropped = s.status === 'ecartee';
  const open = opened ?? !dropped;

  // Ouverte depuis la recherche : la page se charge après l'adresse, le navigateur ne trouve pas l'ancre tout seul.
  const anchor = `solution-${s.id}`;
  useEffect(() => {
    if (location.hash !== `#${anchor}`) return;
    const t = setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ block: 'center' }), 60);
    return () => clearTimeout(t);
  }, [anchor]);

  const setStatus = (status: SolutionStatus) => {
    if (status === s.status) return;
    setOpened(null);
    paint((x) => (x.id === s.id ? { ...x, status } : x));
    patch.mutate({ id: s.id, problemId: s.problemId, status }, { onError: reload });
  };

  if (draft)
    return (
      <div className="animate-fade border-t border-line pt-4 pb-6">
        <SolutionForm
          draft={draft}
          current={s}
          action="Enregistrer"
          loading={patch.isPending}
          autoFocus={autoFocus}
          onChange={onDraft}
          onCancel={onClose}
          onSubmit={(v) => void patch.mutateAsync({ id: s.id, problemId: s.problemId, ...v, seen: s }).then(() => (onClose(), toast.ok('Solution enregistrée')), reload)}
        />
      </div>
    );

  const title = <span className={cn('text-[17px] leading-snug font-semibold [overflow-wrap:anywhere]', dropped && 'text-soft')}>{s.title}</span>;

  return (
    <article id={anchor} className={cn('border-t py-4 transition-colors duration-200', s.status === 'retenue' ? '-mx-4 mb-2 rounded-lg border-transparent bg-[#f0f8f2] px-4' : 'border-line')}>
      <header className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1">
          {dropped ? (
            <button type="button" aria-expanded={open} onClick={() => setOpened(!open)} className="-ml-1 flex items-start gap-1.5 rounded-md px-1 text-left hover:bg-hover pointer-coarse:-my-2 pointer-coarse:py-2">
              <CaretRightIcon size={14} weight="bold" className={cn('mt-[5px] shrink-0 text-soft transition-transform duration-200', open && 'rotate-90')} />
              {title}
            </button>
          ) : (
            title
          )}
        </h3>
        <Menu
          align="end"
          trigger={
            <button type="button" aria-label={`Statut : ${SOLUTION_STATUS[s.status].label}`} className="relative mt-0.5 inline-flex rounded-full pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-2.5">
              <Pill dot color={SOLUTION_STATUS[s.status].color}>{SOLUTION_STATUS[s.status].label}</Pill>
            </button>
          }
        >
          {SOLUTION_STATUSES.map((v) => (
            <MenuItem key={v} checked={v === s.status} onSelect={() => setStatus(v)}>
              <Pill dot color={SOLUTION_STATUS[v].color}>{SOLUTION_STATUS[v].label}</Pill>
            </MenuItem>
          ))}
        </Menu>
        <Menu align="end" trigger={<IconButton ref={actions} label="Actions sur la solution" size={24} className="pointer-coarse:-my-2 pointer-coarse:-mr-2 pointer-coarse:size-10!"><DotsThreeIcon size={18} weight="bold" /></IconButton>}>
          <MenuItem icon={<PencilSimpleIcon size={16} weight="fill" />} onSelect={onEdit}>Modifier</MenuItem>
          <MenuItem
            icon={<UsersThreeIcon size={16} weight="fill" />}
            onSelect={() => onAsk(`Que pensez-vous de la solution « ${s.title} » ? Dites si vous la validez, avec ou sans réserve, et ce qu’il faudrait changer pour qu’elle tienne.`)}
          >
            Demander l’avis des agents
          </MenuItem>
          {onUp && <MenuItem icon={<ArrowUpIcon size={14} weight="bold" />} onSelect={onUp}>Monter</MenuItem>}
          {onDown && <MenuItem icon={<ArrowDownIcon size={14} weight="bold" />} onSelect={onDown}>Descendre</MenuItem>}
          <MenuSeparator />
          <MenuItem danger={canRemove} disabled={!canRemove} hint={canRemove ? undefined : 'Réservé à l’auteur'} icon={<TrashIcon size={16} weight="fill" />} onSelect={() => setRemoving(true)}>Supprimer</MenuItem>
        </Menu>
      </header>

      <p className="mt-1 flex items-center gap-1.5 text-[13px] text-soft">
        <ActorAvatar kind={s.authorKind} id={s.authorId} size={18} />
        <span className="font-[550] text-ink">{name(s.authorId)}</span>
        <time dateTime={new Date(s.createdAt).toISOString()}>{formatAgo(s.createdAt)}</time>
      </p>

      <Reveal open={open}>
        {s.summary && <Markdown text={s.summary} className="mt-2 text-[15px]" />}
        {(s.pros.length > 0 || s.cons.length > 0) && (
          <div className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
            <Points label="Pour" items={s.pros} icon={<PlusIcon size={12} weight="bold" className="mt-[5px] shrink-0 text-green" />} />
            <Points label="Contre" items={s.cons} icon={<MinusIcon size={12} weight="bold" className="mt-[5px] shrink-0 text-red" />} />
          </div>
        )}
        {s.compromise && (
          <div className="mt-4">
            <h4 className="flex items-center gap-1.5 text-[13px] font-semibold"><HandshakeIcon size={16} weight="fill" className="text-soft" /> Compromis</h4>
            <Markdown text={s.compromise} className="mt-1 text-[15px]" />
          </div>
        )}
        <Votes solution={s} />
      </Reveal>

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Supprimer cette solution ?"
        description={`« ${s.title} » et ses votes seront supprimés pour toute l’équipe.`}
        action="Supprimer"
        loading={remove.isPending}
        onConfirm={() => remove.mutate({ id: s.id, problemId: s.problemId }, { onSuccess: () => (setRemoving(false), toast.ok('Solution supprimée')) })}
      />
    </article>
  );
}

const Points = ({ label, items, icon }: { label: string; items: string[]; icon: ReactNode }) =>
  items.length > 0 && (
    <div>
      <h4 className="text-[13px] font-semibold">{label}</h4>
      <ul className="mt-1 space-y-1">
        {items.map((t, i) => (
          <li key={i} className="flex gap-2 text-[15px]">
            {icon}
            <Markdown text={t} className="min-w-0 flex-1" />
          </li>
        ))}
      </ul>
    </div>
  );

function Votes({ solution: s }: { solution: Solution }) {
  const { data: me } = useMe();
  const { name } = useDirectory();
  const vote = useVote();
  const { paint, reload } = usePaint(s.problemId);
  const [commenting, setCommenting] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const isMine = (v: Solution['votes'][number]) => v.voterKind === 'user' && v.voterId === me?.id;
  const mine = s.votes.find(isMine);
  const comments = s.votes.filter((v) => v.comment);
  const group = useRef<HTMLDivElement>(null);
  /** Le champ emporte le focus en se repliant : il revient au vote que l'on commentait. */
  const closeComment = () => {
    setCommenting(false);
    group.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
  };

  // Un commentaire justifie un vote précis : changer d'avis l'efface.
  const cast = (value: VoteValue | null, comment = '') => {
    if (!me) return;
    paint((x) =>
      x.id !== s.id
        ? x
        : { ...x, votes: [...x.votes.filter((v) => !isMine(v)), ...(value ? [{ voterKind: 'user' as const, voterId: me.id, value, comment, createdAt: Date.now() }] : [])] },
    );
    vote.mutate({ id: s.id, problemId: s.problemId, value, ...(value && { comment }) }, { onError: reload });
  };

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <div ref={group} role="group" aria-label="Votes" className="flex flex-wrap gap-2">
          {VOTE_VALUES.map((value) => {
            const voters = s.votes.filter((v) => v.value === value);
            const on = mine?.value === value;
            const Icon = VOTE_ICON[value];
            return (
              <Tip key={value} side="top" label={on ? 'Cliquez pour retirer votre vote' : voters.length ? voters.map((v) => name(v.voterId)).join(', ') : 'Aucun vote'}>
                <button
                  type="button"
                  aria-pressed={on}
                  disabled={!me}
                  onClick={() => {
                    cast(on ? null : value);
                    setCommenting(!on);
                  }}
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] font-[550] transition-colors duration-100 pointer-coarse:h-10',
                    on ? TAG_CLASS[VOTE[value].color] : 'bg-paper text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] hover:bg-hover active:bg-active',
                  )}
                >
                  <Icon size={16} weight="fill" className={on ? undefined : 'text-soft'} />
                  {VOTE[value].label}
                  {voters.length > 0 && (
                    <>
                      <span className="tabular-nums">{voters.length}</span>
                      <span className="flex -space-x-1">
                        {voters.slice(0, 4).map((v) => <ActorAvatar key={v.voterId} kind={v.voterKind} id={v.voterId} size={16} />)}
                      </span>
                    </>
                  )}
                </button>
              </Tip>
            );
          })}
        </div>
        {comments.length > 0 && (
          <Button size="sm" variant="ghost" className="px-1.5 text-soft" aria-expanded={showComments} onClick={() => setShowComments(!showComments)}>
            <CaretRightIcon size={12} weight="bold" className={cn('transition-transform duration-200', showComments && 'rotate-90')} />
            {comments.length} {comments.length > 1 ? 'commentaires' : 'commentaire'}
          </Button>
        )}
      </div>

      <Reveal open={commenting && !!mine}>
        <form
          className="mt-1 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const comment = String(new FormData(e.currentTarget).get('comment')).trim();
            closeComment();
            if (comment === mine?.comment) return;
            cast(mine!.value, comment);
            if (comment) setShowComments(true);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            closeComment();
          }}
        >
          <Input autoFocus name="comment" aria-label="Commentaire de votre vote" placeholder="Dites pourquoi, si vous voulez" defaultValue={mine?.comment} maxLength={500} className="h-7 min-w-0 flex-1" />
          <Button type="submit" size="sm">Commenter</Button>
          <Button size="sm" variant="ghost" onClick={closeComment}>Passer</Button>
        </form>
      </Reveal>

      <Reveal open={showComments && comments.length > 0}>
        <ul className="mt-2 space-y-3">
          {comments.map((v) => (
            <li key={`${v.voterKind}-${v.voterId}`} className="flex gap-2">
              <ActorAvatar kind={v.voterKind} id={v.voterId} size={20} className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 text-[13px]">
                  <span className="font-semibold">{name(v.voterId)}</span>
                  <Pill color={VOTE[v.value].color}>{VOTE[v.value].label}</Pill>
                  {isMine(v) && !commenting && (
                    <button type="button" onClick={() => setCommenting(true)} className="relative rounded px-1 text-soft hover:bg-hover hover:text-ink pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-2.5">Modifier</button>
                  )}
                </p>
                <Markdown text={v.comment} className="mt-0.5 text-sm" />
              </div>
            </li>
          ))}
        </ul>
      </Reveal>
    </div>
  );
}
