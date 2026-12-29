import { UserIcon, UsersThreeIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { STATE_COLOR, TAG_CLASS, type TagColor } from '@/lib/colors';
import { useT } from '@/lib/i18n';
import { type Author, initials, tile } from '@/lib/people';
import type { QuestionState, Vendor } from '@/lib/types';

/** The mark of the company behind a model, from public/agents. Always beside its name: a screen reader skips it. */
export const Mark = ({ vendor, size = 16, className }: { vendor: Vendor; size?: number; className?: string }) => (
  <img
    src={`/agents/${vendor}.svg`}
    alt=""
    className={cn('shrink-0 object-contain', className)}
    style={{ width: size, height: size }}
  />
);

/** A line of what is coming. Give it the height and the width of the text it stands for. */
export const Skeleton = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn('skeleton block h-4', className)} />
);

/** Nothing to show: why, and the action to begin. It fills the page. */
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-24 text-center">
    <h1 className="heading text-balance">{title}</h1>
    {children && <p className="max-w-md text-balance text-soft">{children}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

/** Square tile of an author: a person, Agora when it speaks for all the models, or the mark of one of them. */
export function Avatar({
  of,
  size = 36,
  className,
}: {
  of: Author | 'all' | Vendor;
  size?: number;
  className?: string;
}) {
  const box = { width: size, height: size, borderRadius: Math.max(4, Math.round(size / 5)) };
  const base = cn('inline-flex shrink-0 items-center justify-center', className);
  if (typeof of === 'object')
    return of.who === 'person' ? (
      <span
        aria-hidden
        style={{ ...box, fontSize: Math.max(9, size * 0.4) }}
        className={cn(base, 'leading-none font-semibold select-none', tile(of.id))}
      >
        {initials(of.name)}
      </span>
    ) : (
      <span aria-hidden style={box} className={cn(base, of.who === 'you' ? TAG_CLASS.blue : 'bg-active text-soft')}>
        <UserIcon size={size * 0.56} weight="fill" />
      </span>
    );
  if (of !== 'all')
    return (
      <span aria-hidden style={box} className={cn(base, 'bg-paper shadow-[inset_0_0_0_1px_var(--color-line-strong)]')}>
        <Mark vendor={of} size={size * 0.62} />
      </span>
    );
  return (
    <span aria-hidden style={box} className={cn(base, 'bg-ink text-white')}>
      <UsersThreeIcon size={size * 0.62} weight="fill" />
    </span>
  );
}

/** Notion tag, round and with a dot for a state. */
export const Pill = ({
  color,
  dot,
  className,
  children,
}: {
  color: TagColor;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) => (
  <span
    className={cn(
      'inline-flex h-5 max-w-full shrink-0 items-center gap-1.5 text-[13px] leading-none whitespace-nowrap',
      dot ? 'rounded-full px-2' : 'rounded px-1.5',
      TAG_CLASS[color],
      className,
    )}
  >
    {dot && <span className="size-2 shrink-0 rounded-full bg-current" />}
    <span className="truncate py-0.5">{children}</span>
  </span>
);

/** Where a question is. */
export function State({ state }: { state: QuestionState }) {
  const t = useT('ask');
  return (
    <Pill dot color={STATE_COLOR[state]}>
      {t(`state.${state}`)}
    </Pill>
  );
}
