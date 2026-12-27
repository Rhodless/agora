'use client';

import {
  ArrowDownIcon,
  ArrowUpIcon,
  CaretRightIcon,
  CheckCircleIcon,
  DotsThreeIcon,
  HandshakeIcon,
  MinusIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  UsersThreeIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useFormatter } from 'use-intl';
import { Markdown } from '@/components/chat/markdown';
import { Button, IconButton, Input } from '@/components/ui/controls';
import { ActorAvatar, Pill } from '@/components/ui/display';
import { ConfirmDialog, Menu, MenuItem, MenuSeparator, Tip } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import {
  useCreateSolution,
  useDeleteSolution,
  useDirectory,
  useMe,
  usePatchProblem,
  usePatchSolution,
  useVote,
} from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { SOLUTION_COLOR, TAG_CLASS, VOTE_COLOR } from '@/lib/colors';
import { useDates, useT, useWords } from '@/lib/i18n';
import { useLabels } from '@/lib/labels';
import { isComposing } from '@/lib/platform';
import { showAnchor } from '@/lib/router';
import {
  type ProblemDetail,
  SOLUTION_STATUSES,
  type Solution,
  type SolutionPatch,
  type SolutionStatus,
  VOTE_VALUES,
  type VoteValue,
} from '@/lib/types';
import { changes, type SolutionDraft, valuesOf } from './edits';
import { useDraft, useFocusBack } from './kept';
import { Reveal } from './reveal';
import { SolutionForm } from './solution-form';

const NEW = 'new';
const RANK: Record<SolutionStatus, number> = { chosen: 0, proposed: 1, compromise: 1, rejected: 2 };
const VOTE_ICON = { approve: CheckCircleIcon, reserve: WarningCircleIcon, reject: XCircleIcon };

export function Solutions({
  problem,
  banner,
  onAsk,
}: {
  problem: ProblemDetail;
  banner: ReactNode;
  onAsk: (text: string) => void;
}) {
  const t = useT('problem');
  const c = useT('common');
  const create = useCreateSolution();
  const patch = usePatchSolution();
  const patchProblem = usePatchProblem();
  const stages = useLabels();
  // Open forms, by solution; NEW for the one being added.
  const [drafts, setDrafts] = useDraft<Record<string, SolutionDraft>>(`solutions:${problem.id}`, {});
  // A draft found on loading does not take the focus: the page would scroll by itself.
  const [fresh, setFresh] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const list = [...problem.solutions].sort(
    (a, b) => RANK[a.status] - RANK[b.status] || a.position - b.position || a.createdAt - b.createdAt,
  );
  const order = list.map((s) => s.id).join();

  const readOnly = !!problem.archivedAt;
  const added = drafts[NEW];
  const adding = !!added;
  // A colleague deleted the solution while it was being edited: the text can start again as a new solution.
  const orphans = Object.entries(drafts).filter(
    ([id, d]) => id !== NEW && !list.some((s) => s.id === id) && Object.keys(changes(d)).length > 0,
  );

  const write = (id: string, d: SolutionDraft) => setDrafts((all) => ({ ...all, [id]: d }));
  const open = (id: string, s?: Solution) => {
    setFresh(true);
    write(id, { start: valuesOf(s), v: valuesOf(s) });
  };
  const close = (id: string) => {
    setDrafts(({ [id]: _, ...rest }) => rest);
    if (id === NEW) add.current?.focus();
  };
  /** mutateAsync: what follows happens even if the page was left in the meantime. */
  const submitNew = (id: string, v: SolutionPatch) =>
    void create.mutateAsync({ ...v, problemId: problem.id }).then(
      () => (close(id), toast.ok(t('solutions.added'))),
      () => {},
    );

  // The server renumbers everything: taking the neighbour's place is enough, both ways.
  const move = (s: Solution, to: Solution) => patch.mutate({ id: s.id, problemId: problem.id, position: to.position });

  /**
   * The first chosen solution decides the problem, whose status is often out of sight: it is said, and can be undone.
   */
  const setStatus = async (s: Solution, status: SolutionStatus) => {
    const before = problem.status;
    const { kind } = stages.status(before);
    const set = (v: SolutionStatus) => patch.mutateAsync({ id: s.id, problemId: problem.id, status: v });
    try {
      await set(status);
      const target = stages.statuses.find((x) => x.kind === 'decided');
      if (status !== 'chosen' || kind === 'decided' || !target) return;
      toast.ok(t('decision.decided', { status: target.name }), {
        label: c('undo'),
        onClick: () =>
          void set(s.status).then(
            () => patchProblem.mutate({ id: problem.id, status: before }),
            () => {},
          ),
      });
    } catch {
      // The change already shows its error.
    }
  };
  /** Neighbour of the same group: a chosen solution does not go below a proposed one. */
  const near = (i: number, step: 1 | -1) => {
    const [s, to] = [list[i], list[i + step]];
    return s && to && RANK[to.status] === RANK[s.status] ? () => move(s, to) : undefined;
  };

  return (
    <section aria-labelledby="solutions" className="mt-14">
      <header className="flex min-h-8 items-center gap-2 pb-3">
        <h2 id="solutions" className="text-2xl font-[650] tracking-[-0.01em]">
          {t('solutions.title')}
        </h2>
        {list.length > 0 && <span className="text-[15px] text-soft">{list.length}</span>}
        {!readOnly && (
          <Button
            ref={add}
            size="sm"
            variant="ghost"
            className="ml-auto"
            aria-expanded={adding}
            onClick={() => adding || open(NEW)}
          >
            <PlusIcon size={14} weight="bold" /> {t('solutions.add')}
          </Button>
        )}
      </header>

      <Reveal open={adding}>
        <div className="border-t border-line pt-4 pb-6">
          {added && (
            <SolutionForm
              draft={added}
              action={t('solutions.addAction')}
              loading={create.isPending}
              autoFocus={fresh}
              onChange={(d) => write(NEW, d)}
              onCancel={() => close(NEW)}
              onSubmit={(v) => submitNew(NEW, v)}
            />
          )}
        </div>
      </Reveal>

      {orphans.map(([id, d]) => (
        <div key={id} className="border-t border-line pt-4 pb-6">
          <p role="status" className="mb-3 text-soft">
            {t('solutions.deletedMeanwhile')}
          </p>
          <SolutionForm
            draft={d}
            action={t('solutions.addAction')}
            loading={create.isPending}
            autoFocus={false}
            onChange={(next) => write(id, next)}
            onCancel={() => close(id)}
            onSubmit={() => submitNew(id, changes({ start: valuesOf(), v: d.v }))}
          />
        </div>
      ))}

      {!list.length && !adding && <p className="border-t border-line py-3 text-soft">{t('solutions.none')}</p>}
      {banner}

      {list.map((s, i) => (
        <motion.div key={s.id} layout="position" layoutDependency={order}>
          <SolutionBlock
            solution={s}
            draft={drafts[s.id]}
            autoFocus={fresh}
            readOnly={readOnly}
            onStatus={(status) => void setStatus(s, status)}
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

function SolutionBlock({
  solution: s,
  readOnly,
  draft,
  autoFocus,
  onStatus,
  onEdit,
  onDraft,
  onClose,
  onUp,
  onDown,
  onAsk,
}: {
  solution: Solution;
  readOnly: boolean;
  draft?: SolutionDraft;
  autoFocus: boolean;
  onStatus: (v: SolutionStatus) => void;
  onEdit: () => void;
  onDraft: (d: SolutionDraft) => void;
  onClose: () => void;
  onUp?: () => void;
  onDown?: () => void;
  onAsk: (text: string) => void;
}) {
  const t = useT('problem');
  const c = useT('common');
  const labels = useWords();
  const dates = useDates();
  const patch = usePatchSolution();
  const remove = useDeleteSolution();
  const { name } = useDirectory();
  const { data: me } = useMe();
  const canRemove = me?.role === 'admin' || s.authorKind === 'agent' || s.authorId === me?.id;
  const actions = useFocusBack(!!draft);
  const [removing, setRemoving] = useState(false);
  // null: open, unless the solution was rejected. On an archived page nothing can be pressed: everything is open.
  const [opened, setOpened] = useState<boolean | null>(null);
  const rejected = s.status === 'rejected';
  const open = opened ?? (!rejected || readOnly);

  // Opened from the search: the page loads after the address, the browser does not find the anchor by itself.
  const anchor = `solution-${s.id}`;
  useEffect(() => {
    if (location.hash === `#${anchor}`) showAnchor();
  }, [anchor]);

  const setStatus = (status: SolutionStatus) => {
    if (status === s.status) return;
    setOpened(null);
    onStatus(status);
  };

  if (draft)
    return (
      <div className="animate-fade border-t border-line pt-4 pb-6">
        <SolutionForm
          draft={draft}
          current={s}
          action={c('save')}
          loading={patch.isPending}
          autoFocus={autoFocus}
          onChange={onDraft}
          onCancel={onClose}
          onSubmit={(v) =>
            void patch.mutateAsync({ id: s.id, problemId: s.problemId, ...v, seen: s }).then(
              () => (onClose(), toast.ok(t('solutions.saved'))),
              () => {},
            )
          }
        />
      </div>
    );

  const title = (
    <span className={cn('text-[17px] leading-snug font-semibold [overflow-wrap:anywhere]', rejected && 'text-soft')}>
      {s.title}
    </span>
  );

  return (
    <article
      id={anchor}
      className={cn(
        'border-t py-4 transition-colors duration-200',
        s.status === 'chosen' ? '-mx-4 mb-2 rounded-lg border-transparent bg-[#f0f8f2] px-4' : 'border-line',
      )}
    >
      <header className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1">
          {rejected ? (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpened(!open)}
              className="-ml-1 flex items-start gap-1.5 rounded-md px-1 text-left hover:bg-hover pointer-coarse:-my-2 pointer-coarse:py-2"
            >
              <CaretRightIcon
                size={14}
                weight="bold"
                className={cn('mt-[5px] shrink-0 text-soft transition-transform duration-200', open && 'rotate-90')}
              />
              {title}
            </button>
          ) : (
            title
          )}
        </h3>
        <Menu
          align="end"
          trigger={
            <button
              type="button"
              aria-label={t('solutions.status', { status: labels.solution(s.status) })}
              className="relative mt-0.5 inline-flex rounded-full pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-2.5"
            >
              <Pill dot color={SOLUTION_COLOR[s.status]}>
                {labels.solution(s.status)}
              </Pill>
            </button>
          }
        >
          {SOLUTION_STATUSES.map((v) => (
            <MenuItem key={v} checked={v === s.status} onSelect={() => setStatus(v)}>
              <Pill dot color={SOLUTION_COLOR[v]}>
                {labels.solution(v)}
              </Pill>
            </MenuItem>
          ))}
        </Menu>
        {!readOnly && (
          <Menu
            align="end"
            trigger={
              <IconButton
                ref={actions}
                label={t('solutions.actions')}
                size={24}
                className="pointer-coarse:-my-2 pointer-coarse:-mr-2 pointer-coarse:size-10!"
              >
                <DotsThreeIcon size={18} weight="bold" />
              </IconButton>
            }
          >
            <MenuItem icon={<PencilSimpleIcon size={16} weight="fill" />} onSelect={onEdit}>
              {t('edit')}
            </MenuItem>
            <MenuItem
              icon={<UsersThreeIcon size={16} weight="fill" />}
              onSelect={() => onAsk(t('ask.solution', { title: s.title }))}
            >
              {t('solutions.ask')}
            </MenuItem>
            {onUp && (
              <MenuItem icon={<ArrowUpIcon size={14} weight="bold" />} onSelect={onUp}>
                {t('solutions.up')}
              </MenuItem>
            )}
            {onDown && (
              <MenuItem icon={<ArrowDownIcon size={14} weight="bold" />} onSelect={onDown}>
                {t('solutions.down')}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem
              danger={canRemove}
              disabled={!canRemove}
              hint={canRemove ? undefined : t('authorOnly')}
              icon={<TrashIcon size={16} weight="fill" />}
              onSelect={() => setRemoving(true)}
            >
              {c('delete')}
            </MenuItem>
          </Menu>
        )}
      </header>

      <p className="mt-1 flex items-center gap-1.5 text-[13px] text-soft">
        <ActorAvatar kind={s.authorKind} id={s.authorId} size={18} />
        <span className="font-[550] text-ink">{name(s.authorId)}</span>
        <time dateTime={new Date(s.createdAt).toISOString()}>{dates.ago(s.createdAt)}</time>
      </p>

      <Reveal open={open}>
        {s.summary && <Markdown text={s.summary} className="mt-2 text-[15px]" />}
        {(s.pros.length > 0 || s.cons.length > 0) && (
          <div className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
            <SolutionPoints
              label={t('fields.pros')}
              items={s.pros}
              icon={<PlusIcon size={12} weight="bold" className="mt-[5px] shrink-0 text-green" />}
            />
            <SolutionPoints
              label={t('fields.cons')}
              items={s.cons}
              icon={<MinusIcon size={12} weight="bold" className="mt-[5px] shrink-0 text-red" />}
            />
          </div>
        )}
        {s.compromise && (
          <div className="mt-4">
            <h4 className="flex items-center gap-1.5 text-[13px] font-semibold">
              <HandshakeIcon size={16} weight="fill" className="text-soft" /> {t('fields.compromise')}
            </h4>
            <Markdown text={s.compromise} className="mt-1 text-[15px]" />
          </div>
        )}
        <Votes solution={s} readOnly={readOnly} />
      </Reveal>

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('solutions.deleteTitle')}
        description={t('solutions.deleteText', { title: s.title })}
        action={c('delete')}
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(
            { id: s.id, problemId: s.problemId },
            { onSuccess: () => (setRemoving(false), toast.ok(t('solutions.deleted'))) },
          )
        }
      />
    </article>
  );
}

const SolutionPoints = ({ label, items, icon }: { label: string; items: string[]; icon: ReactNode }) =>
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

function Votes({ solution: s, readOnly }: { solution: Solution; readOnly: boolean }) {
  const t = useT('problem');
  const labels = useWords();
  const format = useFormatter();
  const { data: me } = useMe();
  const { name } = useDirectory();
  const vote = useVote();
  const [commenting, setCommenting] = useState(false);
  const [showComments, setShowComments] = useState(readOnly);
  const isMine = (v: Solution['votes'][number]) => v.voterKind === 'user' && v.voterId === me?.id;
  const mine = s.votes.find(isMine);
  const comments = s.votes.filter((v) => v.comment);
  const group = useRef<HTMLDivElement>(null);
  /** The field takes the focus with it when it folds: the focus goes back to the vote being commented. */
  const closeComment = () => {
    setCommenting(false);
    group.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
  };

  // A comment explains one vote: changing one's mind clears it.
  const cast = (value: VoteValue | null, comment = '') => {
    if (!me) return;
    vote.mutate({ id: s.id, problemId: s.problemId, value, comment });
  };

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <div ref={group} role="group" aria-label={t('votes.label')} className="flex flex-wrap gap-2">
          {VOTE_VALUES.map((value) => {
            const voters = s.votes.filter((v) => v.value === value);
            const on = mine?.value === value;
            const Icon = VOTE_ICON[value];
            return (
              <Tip
                key={value}
                side="top"
                label={
                  on
                    ? t('votes.takeBack')
                    : voters.length
                      ? format.list(voters.map((v) => name(v.voterId)))
                      : t('votes.none')
                }
              >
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
                    on
                      ? TAG_CLASS[VOTE_COLOR[value]]
                      : 'bg-paper text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] hover:bg-hover active:bg-active',
                  )}
                >
                  <Icon size={16} weight="fill" className={on ? undefined : 'text-soft'} />
                  {labels.vote(value)}
                  {voters.length > 0 && (
                    <>
                      <span className="tabular-nums">{voters.length}</span>
                      <span className="flex -space-x-1">
                        {voters.slice(0, 4).map((v) => (
                          <ActorAvatar key={v.voterId} kind={v.voterKind} id={v.voterId} size={16} />
                        ))}
                      </span>
                    </>
                  )}
                </button>
              </Tip>
            );
          })}
        </div>
        {comments.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="px-1.5 text-soft"
            aria-expanded={showComments}
            onClick={() => setShowComments(!showComments)}
          >
            <CaretRightIcon
              size={12}
              weight="bold"
              className={cn('transition-transform duration-200', showComments && 'rotate-90')}
            />
            {t('votes.comments', { count: comments.length })}
          </Button>
        )}
      </div>

      <Reveal open={commenting && !!mine}>
        <form
          className="mt-1 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const comment = String(new FormData(e.currentTarget).get('comment')).trim();
            closeComment();
            if (comment === mine?.comment) return;
            cast(mine!.value, comment);
            if (comment) setShowComments(true);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || isComposing(e)) return;
            e.preventDefault();
            closeComment();
          }}
        >
          <Input
            autoFocus
            name="comment"
            aria-label={t('votes.yourComment')}
            placeholder={t('votes.placeholder')}
            defaultValue={mine?.comment}
            maxLength={500}
            className="h-7 min-w-40 flex-1"
          />
          <Button type="submit" size="sm">
            {t('votes.comment')}
          </Button>
          <Button size="sm" variant="ghost" onClick={closeComment}>
            {t('votes.skip')}
          </Button>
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
                  <Pill color={VOTE_COLOR[v.value]}>{labels.vote(v.value)}</Pill>
                  {isMine(v) && !commenting && (
                    <button
                      type="button"
                      onClick={() => setCommenting(true)}
                      className="relative rounded px-1 text-soft hover:bg-hover hover:text-ink pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-2.5"
                    >
                      {t('edit')}
                    </button>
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
