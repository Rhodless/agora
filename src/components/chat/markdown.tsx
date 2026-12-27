'use client';

import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import type { Parent, Root } from 'mdast';
import { type ComponentProps, memo, type ReactNode, useEffect, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import { copyText } from '@/components/shell/links';
import { IconButton } from '@/components/ui/controls';
import { toast } from '@/components/ui/toast';
import { useDirectory, useMe } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { AGENT_IDS, ALL_AGENTS, type AgentId } from '@/lib/types';
import { remarkMentions } from './serialize';

function Mention({ id }: { id: string }) {
  const { users, agents, name } = useDirectory();
  const { data: me } = useMe();
  // Avant l'arrivée de l'annuaire, un nom absent n'est pas encore un compte supprimé.
  const known = id === ALL_AGENTS || (AGENT_IDS.includes(id as AgentId) ? agents : users).length > 0;
  return <span className={cn('mention', id === me?.id && 'mention-me')}>@{known ? name(id) : '…'}</span>;
}

function Pre({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async () => ((await copyText(ref.current?.textContent ?? '')) ? setCopied(true) : toast.error('La copie a échoué. Votre navigateur la bloque.'));
  return (
    <div className="group/code relative">
      <pre ref={ref}>{children}</pre>
      <IconButton
        label={copied ? 'Code copié' : 'Copier le code'}
        side="top"
        size={26}
        onClick={() => void copy()}
        className="absolute top-1.5 right-1.5 bg-paper opacity-0 shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-[opacity,background-color] group-hover/code:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
      >
        {copied ? <CheckIcon size={14} weight="bold" /> : <CopyIcon size={14} weight="fill" />}
      </IconButton>
    </div>
  );
}

/** Une image distante préviendrait son hébergeur à chaque lecture : on n'affiche que son lien. */
const remarkImageLinks = () => (tree: Root) => {
  const walk = (parent: Parent, inLink: boolean) => {
    parent.children = parent.children.map((n) => {
      if (n.type === 'image') {
        const text = { type: 'text' as const, value: n.alt || n.url };
        return inLink ? text : { type: 'link' as const, url: n.url, children: [text] };
      }
      if ('children' in n) walk(n, inLink || n.type === 'link');
      return n;
    });
  };
  walk(tree, false);
};

const PLUGINS: ComponentProps<typeof ReactMarkdown>['remarkPlugins'] = [remarkGfm, remarkBreaks, remarkMentions, remarkImageLinks];

const COMPONENTS: Components = {
  a: ({ href, children }) => (href ? <a href={href} {...(/^https?:/i.test(href) && { target: '_blank', rel: 'noopener noreferrer' })}>{children}</a> : <span>{children}</span>),
  img: ({ alt }) => <span>{alt}</span>,
  pre: ({ children }) => <Pre>{children}</Pre>,
  span: ({ node, ...p }) => {
    const id = node?.properties.dataMention;
    return typeof id === 'string' ? <Mention id={id} /> : <span {...p} />;
  },
};

/** Texte d'un message ou d'une solution. Mémoïsé : un message en cours d'écriture ne redessine que lui. */
export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn('prose', className)}>
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>{text}</ReactMarkdown>
    </div>
  );
});
