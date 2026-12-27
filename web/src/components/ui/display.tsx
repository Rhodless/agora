'use client';

import { UsersThreeIcon } from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import { useDirectory } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { TAG_CLASS, type TagColor } from '@/lib/colors';
import { type ActorKind, ALL_AGENTS, type Locale, type Vendor } from '@/lib/types';

/** Mark of a maker of models, from public/agents. */
export const VendorMark = ({ vendor, size = 16, className }: { vendor: Vendor; size?: number; className?: string }) => (
  <img
    src={`/agents/${vendor}.svg`}
    alt=""
    width={size}
    height={size}
    className={cn('shrink-0 object-contain', className)}
    style={{ width: size, height: size }}
  />
);

/** Official mark of the Model Context Protocol, drawn like an icon: takes the colour of the text. */
export const McpIcon = ({ size = 16, className }: { size?: number; className?: string }) => (
  <svg
    aria-hidden
    width={size}
    height={size}
    viewBox="14 7 152 166"
    fill="none"
    stroke="currentColor"
    strokeWidth={15}
    strokeLinecap="round"
    className={className}
  >
    <path d="m23.6 85.3 62.6-62.6c8.6-8.7 22.7-8.7 31.3 0 8.6 8.6 8.6 22.6 0 31.3l-47.3 47.2" />
    <path d="M70.9 100.6 117.5 54c8.6-8.7 22.7-8.7 31.3 0l.3.3c8.7 8.6 8.7 22.6 0 31.3l-56.6 56.6c-2.9 2.9-2.9 7.6 0 10.4l11.6 11.7" />
    <path d="M101.9 38.3 55.6 84.6c-8.7 8.6-8.7 22.7 0 31.3 8.6 8.6 22.6 8.6 31.3 0l46.3-46.3" />
  </svg>
);

/** Round flag beside the name of a language, from public/flags. The ring keeps white flags visible on white. */
export const Flag = ({ locale, size = 16 }: { locale: Locale; size?: number }) => (
  <img
    src={`/flags/${locale}.svg`}
    alt=""
    width={size}
    height={size}
    className="shrink-0 rounded-full shadow-[0_0_0_1px_var(--color-line-strong)]"
    style={{ width: size, height: size }}
  />
);

/** Addresses this tab has drawn: another tile shows the picture at once, without the initial before it. */
const drawn = new Set<string>();

/**
 * A picture over the initial, which stays while it loads and comes back if it fails. A new one replaces the old one
 * once loaded.
 */
function Picture({ src, children }: { src: string; children: ReactNode }) {
  const [ready, setReady] = useState(drawn.has(src));
  return (
    <>
      {!ready && children}
      <img
        src={src}
        alt=""
        draggable={false}
        decoding="sync"
        onLoad={() => {
          drawn.add(src);
          setReady(true);
        }}
        onError={() => setReady(false)}
        className={cn('absolute inset-0 size-full rounded-[inherit] object-cover', !ready && 'invisible')}
      />
    </>
  );
}

/** Square tile of an author: picture or initial of a person, mark of an agent's vendor, group for a debate. */
export function ActorAvatar({
  kind,
  id,
  size = 20,
  className,
}: {
  kind: ActorKind;
  id: string;
  size?: number;
  className?: string;
}) {
  const { user, agent } = useDirectory();
  const box = { width: size, height: size, borderRadius: Math.max(4, Math.round(size / 5)) };
  const base = cn('inline-flex shrink-0 items-center justify-center', className);
  if (kind === 'agent' && id !== ALL_AGENTS) {
    // Until the directory is loaded the tile stays empty: a mark never replaces another.
    const vendor = agent(id)?.vendor;
    return (
      <span aria-hidden style={box} className={cn(base, 'bg-paper shadow-[inset_0_0_0_1px_var(--color-line-strong)]')}>
        {vendor && <VendorMark vendor={vendor} size={size * 0.62} />}
      </span>
    );
  }
  if (kind !== 'user') {
    return (
      <span aria-hidden style={box} className={cn(base, 'bg-ink text-white')}>
        <UsersThreeIcon size={size * 0.62} weight="fill" />
      </span>
    );
  }
  const u = user(id);
  const initial = [...(u?.name ?? '?').trim()][0]?.toUpperCase() ?? '?';
  return (
    <span
      aria-hidden
      style={{ ...box, fontSize: Math.max(9, size * 0.46) }}
      className={cn(
        base,
        'relative leading-none font-semibold select-none',
        TAG_CLASS[(u?.color as TagColor) ?? 'gray'] ?? TAG_CLASS.gray,
      )}
    >
      {u?.avatar ? (
        <Picture key={id} src={u.avatar}>
          {initial}
        </Picture>
      ) : (
        initial
      )}
    </span>
  );
}

/** Notion tag. `round` for a status, square for a free tag. `icon`: before the text; `dot` is the plainest one. */
export const Pill = ({
  color,
  dot,
  round = dot,
  icon,
  className,
  children,
}: {
  color: TagColor;
  dot?: boolean;
  round?: boolean;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}) => (
  <span
    className={cn(
      'inline-flex h-5 max-w-full shrink-0 items-center gap-1.5 align-middle text-[13px] leading-none whitespace-nowrap',
      round ? 'rounded-full px-2' : 'rounded px-1.5',
      TAG_CLASS[color],
      className,
    )}
  >
    {dot && <span className="size-2 shrink-0 rounded-full bg-current" />}
    {icon}
    <span className="truncate py-0.5">{children}</span>
  </span>
);

export const Skeleton = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn('skeleton block h-4', className)} />
);

/** Empty state: what is missing and the action to start. `page`: nothing else is on the page, its title is this one. */
export const Empty = ({
  title,
  children,
  action,
  page,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  page?: boolean;
}) => {
  const Title = page ? 'h1' : 'p';
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <Title className="text-[15px] font-semibold">{title}</Title>
      {children && <p className="mt-1 max-w-sm text-sm text-balance text-soft">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
};
