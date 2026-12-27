'use client';

import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import type { Parent, Root } from 'mdast';
import { type ComponentProps, memo, type ReactNode, useId, useRef } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import { useLocale } from 'use-intl';
import { IconButton } from '@/components/ui/controls';
import { useCopy } from '@/components/ui/use-copy';
import { useDirectory, useMe } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { isKnotted, nbsp, remarkMentions, shallow } from './serialize';

function Mention({ id }: { id: string }) {
  const { name } = useDirectory();
  const { data: me } = useMe();
  return <span className={cn('mention', id === me?.id && 'mention-me')}>@{name(id)}</span>;
}

function Pre({ children }: { children?: ReactNode }) {
  const t = useT('composer');
  const ref = useRef<HTMLPreElement>(null);
  const { copied, copy } = useCopy(ref);
  return (
    <div className="group/code relative">
      <pre ref={ref}>{children}</pre>
      <IconButton
        label={t(copied ? 'codeCopied' : 'copyCode')}
        side="top"
        size={26}
        onClick={() => void copy()}
        className="absolute top-1.5 right-1.5 bg-paper opacity-0 shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-[opacity,background-color] group-hover/code:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-[7px]"
      >
        {copied ? <CheckIcon size={14} weight="bold" /> : <CopyIcon size={14} weight="fill" />}
      </IconButton>
    </div>
  );
}

/** Non-breaking spaces outside code. A remote image would tell its host about every reading: only its link is shown. */
const remarkDisplay = (locale: string) => (tree: Root) => {
  const walk = (parent: Parent, inLink: boolean) => {
    parent.children = parent.children.map((n) => {
      if (n.type === 'image') {
        const text = { type: 'text' as const, value: n.alt || n.url };
        return inLink ? text : { type: 'link' as const, url: n.url, children: [text] };
      }
      if (n.type === 'text') return { ...n, value: nbsp(n.value, locale) };
      if ('children' in n) walk(n, inLink || n.type === 'link');
      return n;
    });
  };
  walk(tree, false);
};

const remarkShallow = () => (tree: Root, file: unknown) => shallow(tree, String(file));

// `remarkShallow` first: the others walk the tree by recursion.
const plugins = (locale: string): ComponentProps<typeof ReactMarkdown>['remarkPlugins'] => [
  remarkShallow,
  remarkGfm,
  remarkBreaks,
  remarkMentions,
  [remarkDisplay, locale],
];

/** An address of Agora opens in place, like any link of the app. The others get their own tab. */
function Anchor({ href, children, ...footnote }: ComponentProps<'a'>) {
  if (!href) return <span>{children}</span>;
  // Resolved at the click, since the address on screen changes without the message being drawn again. Its `id` is where
  // the way back leads.
  if (href.startsWith('#'))
    return (
      <Link href={href} {...footnote}>
        {children}
      </Link>
    );
  const url = URL.canParse(href, location.href) ? new URL(href, location.href) : null;
  if (url?.origin === location.origin && !url.pathname.startsWith('/api/'))
    return <Link href={url.pathname + url.search + url.hash}>{children}</Link>;
  return (
    <a href={href} {...(url && /^https?:$/.test(url.protocol) && { target: '_blank', rel: 'noopener noreferrer' })}>
      {children}
    </a>
  );
}

const COMPONENTS: Components = {
  a: ({ node: _, ...p }) => <Anchor {...p} />,
  // The box of a task: the one of the page, to read only. Disabled, the browser would draw it grey even when ticked.
  input: ({ checked }) => (
    <input
      type="checkbox"
      checked={!!checked}
      readOnly
      aria-readonly
      tabIndex={-1}
      className="pointer-events-none mr-1 -ml-[22px] inline-grid align-[-3px]"
    />
  ),
  img: ({ alt }) => <span>{alt}</span>,
  pre: ({ children }) => <Pre>{children}</Pre>,
  span: ({ node, ...p }) => {
    const id = node?.properties.dataMention;
    return typeof id === 'string' ? <Mention id={id} /> : <span {...p} />;
  },
};

/** Text of a message or a solution. Memoized: a message being written only redraws itself. */
export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  const locale = useLocale();
  const t = useT('composer');
  // The footnotes of two messages have the same numbers, not the same address.
  const id = useId();
  return (
    // `relative` holds the hidden title of the footnotes: out of a folded message, it would stretch the conversation.
    <div className={cn('prose relative', className)}>
      {isKnotted(text) ? (
        <p className="whitespace-pre-wrap">{text}</p>
      ) : (
        <ReactMarkdown
          remarkPlugins={plugins(locale)}
          remarkRehypeOptions={{
            clobberPrefix: id,
            footnoteLabel: t('footnotes'),
            footnoteBackLabel: (n) => t('footnoteBack', { number: String(n + 1) }),
          }}
          components={COMPONENTS}
        >
          {text}
        </ReactMarkdown>
      )}
    </div>
  );
});
