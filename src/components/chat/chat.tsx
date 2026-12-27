'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { Empty, Skeleton } from '@/components/ui/display';
import { toast } from '@/components/ui/toast';
import { loadOlder, useAgents, useMessages, useProblem, useSendMessage } from '@/lib/client/api';
import { PAGE } from '@/lib/client/messages';
import { cn } from '@/lib/cn';
import type { Message } from '@/lib/types';
import { MessagesSkeleton } from './bits';
import { Rows, Scroller } from './message-list';
import { Footer, ThreadPanel } from './thread-panel';

// Curseur au bout du texte en cours d'écriture, y compris au bout d'une liste.
const CARET = `.ecriture .prose > :not(ul, ol, pre, table):last-child::after, .ecriture .prose > :is(ul, ol):last-child > li:last-child::after {
  content: ''; display: inline-block; width: 2px; height: 1em; margin-left: 3px; vertical-align: -0.15em; background: var(--color-ink); animation: ecriture 1s steps(2, jump-none) infinite;
}
@keyframes ecriture { to { opacity: 0; } }`;

/** En dessous, un fil de 420 px à côté de la conversation la rendrait illisible : il passe par-dessus. */
const SIDE_BY_SIDE = 860;

export function Chat({
  problemId, threadId, onThread, layout, focusMessageId = null,
}: { problemId: string; threadId: string | null; onThread: (id: string | null) => void; layout: 'panel' | 'full'; focusMessageId?: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setNarrow(el.clientWidth < SIDE_BY_SIDE);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const overlay = layout === 'panel' || narrow;

  // Un lien vers une réponse vise deux endroits : la réponse dans son fil, et la racine du fil dans la conversation.
  // Le message atteint, son id quitte l'adresse : le même lien y ramène alors une seconde fois.
  const [target, setTarget] = useState<{ main: { id: string }; thread: string | null; message: { id: string } } | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  if (focusMessageId !== asked) {
    setAsked(focusMessageId);
    if (focusMessageId) setTarget({ main: { id: threadId ?? focusMessageId }, thread: threadId, message: { id: focusMessageId } });
  }
  const search = focusMessageId
    ? {
        onFound: () => onThread(threadId),
        onLost: () => {
          setTarget(null);
          onThread(threadId);
          toast.error('Ce message n’existe plus.');
        },
      }
    : undefined;

  // Fonction stable : un parent qui la recrée à chaque rendu ne doit pas redessiner toutes les lignes.
  const parent = useRef(onThread);
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => void (parent.current = onThread));
  const go = useCallback((id: string | null) => {
    // Au clavier, le bouton pressé disparaît avec la barre d'actions : le focus reviendra sur la ligne du message.
    const el = document.activeElement;
    if (id) opener.current = (el?.matches(':focus-visible') && el.closest('[data-message]')) || el;
    setTarget(null);
    parent.current(id);
  }, []);

  // Le contenu du fil reste affiché pendant que le panneau se referme.
  const [shown, setShown] = useState(threadId);
  if (threadId && threadId !== shown) setShown(threadId);
  const wasOpen = useRef(!!threadId);
  useEffect(() => {
    if (wasOpen.current && !threadId && opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
    wasOpen.current = !!threadId;
  }, [threadId]);

  useEffect(() => {
    if (!threadId) return;
    // Un menu ou un dialogue ouvert consomme Échap (preventDefault) : le fil ne se ferme qu'ensuite.
    // Dans la vue « Page », le chat est monté mais inerte : Échap ne le concerne pas.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !box.current?.closest('[inert]') && go(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [threadId, go]);

  return (
    <div ref={box} className="relative flex h-full min-h-0 w-full overflow-clip bg-paper">
      <style href="agora-ecriture" precedence="medium">{CARET}</style>
      <div className="@container h-full min-w-0 flex-1" inert={overlay && !!threadId}>
        <Conversation key={problemId} problemId={problemId} layout={layout} focus={target && target.main} {...(!target?.thread && search)} onThread={go} />
      </div>
      <div className={cn('h-full shrink-0 transition-[width] duration-[240ms] ease-out', !overlay && threadId ? 'w-[420px]' : 'w-0')}>
        <aside
          inert={!threadId}
          onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === 'visibility' && !threadId && setShown(null)}
          className={cn(
            '@container h-full bg-paper transition-[translate,visibility] ease-out',
            overlay ? 'absolute inset-0 z-20' : 'w-[420px] border-l border-line',
            threadId ? 'visible [transition-duration:240ms,0s]' : 'invisible duration-[240ms]',
            overlay && !threadId && 'translate-x-full',
          )}
        >
          {shown && <ThreadPanel key={shown} problemId={problemId} rootId={shown} overlay={overlay} focus={target && target.thread === shown ? target.message : null} {...search} onThread={go} />}
        </aside>
      </div>
    </div>
  );
}

/* ---------- Conversation principale ---------- */

function Conversation({ problemId, layout, focus, onFound, onLost, onThread }: { problemId: string; layout: 'panel' | 'full'; focus: { id: string } | null; onFound?: () => void; onLost?: () => void; onThread: (id: string | null) => void }) {
  const qc = useQueryClient();
  const { data: messages, error, isFetching, refetch } = useMessages(problemId);
  const box = useRef<HTMLElement>(null);
  const news = useNews(problemId, messages, box);
  const [oldest, setOldest] = useState<string | null>(null);
  const [olderFailed, setOlderFailed] = useState(false);
  const loading = useRef(false);

  const older = async () => {
    if (loading.current || olderFailed) return;
    loading.current = true;
    const first = messages?.[0]?.id ?? null;
    try {
      if (!(await loadOlder(qc, problemId))) setOldest(first);
    } catch {
      setOlderFailed(true);
    } finally {
      loading.current = false;
    }
  };

  // Le panneau ne dépasse pas 720 px : garder la limite dans toutes les vues évite un saut quand on en change.
  const width = 'mx-auto w-full max-w-[880px]';
  // Retenu une fois pour toutes : un message supprimé ferait repasser la liste sous une page pleine.
  const [paged, setPaged] = useState(false);
  if (!paged && messages && messages.length >= PAGE) setPaged(true);
  const more = paged && !!messages?.length && messages[0].id !== oldest;

  useEffect(() => {
    if (focus && messages && !isFetching && !more && !messages.some((m) => m.id === focus.id)) onLost?.();
  });

  return (
    <section ref={box} aria-label="Conversation" className="flex h-full min-h-0 flex-col">
      {messages?.length ? (
        <Scroller messages={messages} focus={focus} onFound={onFound} more={more} onOlder={() => void older()} className={cn('flex min-h-full flex-col justify-end pt-5 pb-2', width)}>
          {(flash) => (
            <>
              {more &&
                (olderFailed ? (
                  <p className="flex h-12 items-center justify-center gap-2 text-sm text-soft">
                    Les messages plus anciens n’ont pas pu être chargés.
                    <Button size="sm" onClick={() => setOlderFailed(false)}>Réessayer</Button>
                  </p>
                ) : (
                  <div role="status" aria-label="Chargement des messages plus anciens" className="flex h-12 items-center gap-2.5 px-4">
                    <Skeleton className="size-9 shrink-0" />
                    <Skeleton className="h-3.5 w-3/5" />
                  </div>
                ))}
              <Rows messages={messages} news={news} flash={flash} onThread={onThread} />
            </>
          )}
        </Scroller>
      ) : (
        <div className={cn('min-h-0 flex-1 overflow-y-auto', width)}>
          {messages ? (
            <Starters problemId={problemId} />
          ) : error ? (
            <Empty title="La conversation ne s’ouvre pas" action={<Button variant="primary" loading={isFetching} onClick={() => void refetch()}>Réessayer</Button>}>
              {error.message}
            </Empty>
          ) : (
            <div className="flex h-full flex-col justify-end overflow-hidden"><MessagesSkeleton rows={6} /></div>
          )}
        </div>
      )}
      <div className={cn('shrink-0', width)}>
        <Footer problemId={problemId} threadId={null} placeholder="Écrire un message, @ pour mentionner" autoFocus={layout === 'full'} />
      </div>
    </section>
  );
}

/**
 * Ce qui est arrivé pendant que la conversation n'était pas à l'écran : page fermée, vue sans chat ou autre onglet.
 * Un message reçu sous les yeux n'est pas « nouveau ».
 * ponytail: ce repère vit dans le navigateur, il ne suit pas d'un poste à l'autre. Le faire renvoyer par l'API si cela manque.
 */
function useNews(problemId: string, messages: Message[] | undefined, box: RefObject<HTMLElement | null>) {
  const [news, setNews] = useState<{ from: number; to: number } | null>(null);
  const [visible, setVisible] = useState(false);
  const away = useRef(true);
  const latest = messages?.at(-1)?.createdAt ?? 0;

  useEffect(() => {
    let shown = false;
    const update = () => setVisible(shown && !document.hidden);
    const io = new IntersectionObserver((e) => ((shown = e.at(-1)!.isIntersecting), update()));
    io.observe(box.current!);
    document.addEventListener('visibilitychange', update);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [box]);

  useLayoutEffect(() => {
    if (!visible || !latest) return void (away.current = true);
    const key = `agora:vu:${problemId}`;
    const from = Number(localStorage.getItem(key));
    if (away.current && from && latest > from) setNews({ from, to: latest });
    away.current = false;
    localStorage.setItem(key, String(latest));
  }, [visible, latest, problemId]);
  return news;
}

/* ---------- Conversation vide ---------- */

function Starters({ problemId }: { problemId: string }) {
  const { data: problem } = useProblem(problemId);
  const { data: agents } = useAgents();
  const send = useSendMessage(problemId);
  const on = agents?.filter((a) => a.enabled) ?? [];
  const title = problem?.title.trim();
  const [first, second = first] = on;

  const starters = first && [
    {
      label: `Demander un avis à ${first.name}`,
      text: `<@${first.id}> Quel est votre avis sur « ${title} » ? Donnez une recommandation tranchée, ses risques, et ce qu’il faut vérifier avant de décider.`,
    },
    ...(on.length > 1
      ? [{
          label: 'Lancer un débat entre les agents',
          text: `<@agents> Débattez de « ${title} ». Comparez au moins deux solutions, dites sur quoi chacun peut céder, et proposez un consensus applicable.`,
        }]
      : []),
    {
      label: `Faire chercher les angles morts par ${second.name}`,
      text: `<@${second.id}> Sur « ${title} », quelles questions n’avons-nous pas posées ? Listez les hypothèses fragiles et les informations qui manquent, de la plus importante à la moins importante.`,
    },
  ];

  return (
    <div className="flex min-h-full flex-col justify-end px-4 pt-8 pb-2">
      <p className="text-[17px] font-semibold">Ouvrez la discussion</p>
      <p className="mt-1 max-w-prose text-sm text-soft">
        Écrivez à l’équipe, mentionnez un agent pour avoir sa réponse, ou @Agents pour les faire débattre. Seul leur consensus arrive ici, les échanges restent dans un fil.
      </p>
      {!agents || !problem ? (
        <div className="mt-4 space-y-2"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
      ) : !starters ? (
        <p className="mt-4 text-sm text-soft">
          Aucun agent n’est actif. <Link href="/reglages/agents" className="font-[550] text-blue-ink underline underline-offset-2">Activer un agent</Link>
        </p>
      ) : (
        <>
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {starters.map((s) => (
              <li key={s.label}>
                <button
                  type="button"
                  disabled={!title || send.isPending}
                  onClick={() => send.mutate({ text: s.text })}
                  className="flex min-h-10 w-full items-center px-2 py-2 text-left text-sm font-[550] transition-colors duration-100 hover:bg-hover active:bg-active disabled:text-faint disabled:hover:bg-transparent"
                >
                  {s.label}
                </button>
              </li>
            ))}
          </ul>
          {!title && <p className="mt-2 text-[13px] text-soft">Donnez d’abord un titre au problème : ces messages le reprennent.</p>}
        </>
      )}
      <p className="mt-3 text-[13px] text-soft">Les agents passent par des comptes externes : pas de données client.</p>
    </div>
  );
}
