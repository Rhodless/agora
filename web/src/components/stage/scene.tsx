import { AnimatePresence, motion } from 'motion/react';
import { Fragment, type ReactNode, useRef, useState } from 'react';
import { Markdown } from '@/components/markdown';
import { COLUMN } from '@/components/page';
import { Button } from '@/components/ui/controls';
import { Mark, Skeleton } from '@/components/ui/display';
import { useNames, useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { headline } from '@/lib/debate';
import { noteText, useT } from '@/lib/i18n';
import type { Debate, Question, Turn } from '@/lib/types';
import { type Place, thinking } from './queue';

const b = (x: ReactNode) => <strong className="font-[600] text-ink">{x}</strong>;

/**
 * What is on the stage: a voice, with what it speaks about above it, or those who are thinking. The sentence always
 * starts at the same height, so that the eye never looks for it.
 */
export function Scene({
  question,
  debate,
  place,
  voice,
  onHold,
}: {
  question: Question;
  debate: Debate;
  place: Place;
  voice?: Turn;
  onHold: () => void;
}) {
  const box = useRef<HTMLElement>(null);
  const id = voice?.id ?? 'thinking';
  const first = voice ? voice.round === 1 : debate.round <= 1;
  // The next one starts from the top, and the keyboard is not lost with the button that has just left.
  const cleared = () => {
    box.current?.scrollTo(0, 0);
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  };
  return (
    <section ref={box} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
      {/* Read out once, when a voice takes the stage. */}
      <div aria-live="polite" className={cn(COLUMN, 'pt-2 pb-6')}>
        <Swap
          id={first ? 'question' : id}
          className="flex min-h-[26dvh] flex-col justify-end pb-7 max-md:min-h-[20dvh]"
        >
          {first ? (
            <Asked text={debate.text} title={question.title} />
          ) : voice ? (
            <About turn={voice} debate={debate} still={place.held} />
          ) : (
            debate.status === 'concluding' && <Spoken />
          )}
        </Swap>
        <Swap id={id} onCleared={cleared}>
          {voice ? (
            <Voice turn={voice} debate={debate} still={place.held} onHold={onHold} />
          ) : (
            <Thinking place={place} debate={debate} />
          )}
        </Swap>
      </div>
    </section>
  );
}

/** One leaves, then the next takes its place. */
const Swap = ({
  id,
  className,
  onCleared,
  children,
}: {
  id: string;
  className?: string;
  onCleared?: () => void;
  children: ReactNode;
}) => (
  <AnimatePresence mode="wait" onExitComplete={onCleared}>
    <motion.div
      key={id}
      className={className}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.14 } }}
    >
      {children}
    </motion.div>
  </AnimatePresence>
);

/* Above the voice: what it speaks about. */

const ABOVE = 'text-[clamp(18px,1.6vw,23px)] leading-[1.45] text-soft wrap-anywhere';

function Asked({ text, title }: { text: string; title: string }) {
  const t = useT('stage');
  return <p className={cn(ABOVE, 'line-clamp-4')}>{text ? t('added', { text }) : t('asked', { text: title })}</p>;
}

function Spoken() {
  const t = useT('stage');
  return <p className={ABOVE}>{t('allSpoken')}</p>;
}

/** The words of another model that it objects to, or what it gives up. */
function About({ turn, debate, still }: { turn: Turn; debate: Debate; still: boolean }) {
  const t = useT('stage');
  const common = useT('common');
  const who = useWho();
  if (turn.against) {
    const rival = who(turn.against.agentId);
    // Without the exact words, what the other one had claimed.
    const claimed = debate.turns.findLast((x) => x.agentId === rival.id && x.round < turn.round && x.kind !== 'attack');
    const quote = turn.against.quote ?? (claimed && headline(claimed));
    return (
      <p className={ABOVE}>
        <Mark vendor={rival.vendor} size={24} className="mr-2 inline-block align-[-0.24em]" />
        {t.rich('said', {
          name: rival.name,
          quote: quote ?? '',
          m: (x) =>
            turn.against?.quote ? (
              <mark className={cn('text-ink', !still && 'animate-draw')} style={{ animationDelay: '160ms' }}>
                {x}
              </mark>
            ) : (
              x
            ),
        })}
      </p>
    );
  }
  if (!turn.dropped.length) return null;
  return (
    <>
      <p className={ABOVE}>{t('gaveUp', { name: who(turn.agentId).name })}</p>
      <ul className="mt-2 grid gap-x-7 gap-y-2 md:grid-cols-[fit-content(44%)_minmax(0,1fr)]">
        {turn.dropped.map((d, i) => (
          <li key={d.what} className="grid items-baseline wrap-anywhere md:col-span-2 md:grid-cols-subgrid">
            <p className="text-[clamp(17px,min(1.6vw,2.4vh),23px)] leading-[1.4]">
              <s className={still ? undefined : 'animate-draw'} style={{ animationDelay: `${500 + i * 250}ms` }}>
                {d.what}
              </s>
            </p>
            <p className="text-[17px] leading-[1.4] text-soft">
              {d.because} {d.movedBy && common('movedBy', { name: who(d.movedBy).name })}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

/* The voice. */

const LINE = 'pb-3.5 text-[clamp(20px,1.8vw,25px)] leading-[1.35] tracking-[-0.015em] text-soft wrap-anywhere';

function Voice({ turn, debate, still, onHold }: { turn: Turn; debate: Debate; still: boolean; onHold: () => void }) {
  const t = useT('stage');
  const who = useWho();
  const { name, vendor } = who(turn.agentId);
  const said = headline(turn);
  // Whoever gives up an argument may well keep its answer.
  const before = debate.turns.find((x) => x.agentId === turn.agentId);
  const kept = turn.kind === 'last_word' && (!turn.dropped.length || (before && headline(before) === said));
  const failed = turn.error && noteText(turn.error);
  // At least two of them can still answer each other.
  const others = debate.agentIds.length - debate.turns.filter((x) => x.status === 'error').length > 1;
  return (
    <>
      <p className={LINE}>
        <Mark vendor={vendor} size={32} className="mr-3 inline-block align-[-0.36em]" />
        {t.rich(!said ? 'failed' : kept ? 'voice.same' : `voice.${turn.kind}`, { name, b })}
      </p>
      {said && <Sentence text={said} delay={turn.against?.quote ? 360 : 160} still={still} />}
      {failed && (
        <div className={cn('max-w-[700px]', said ? 'mt-5 text-soft' : 'text-[clamp(20px,1.8vw,25px)] leading-[1.4]')}>
          <p>
            {said && t('unfinished', { name })} {failed}
          </p>
          {others && <p className="mt-1 text-soft">{t('othersGoOn')}</p>}
        </div>
      )}
      {(turn.text || turn.endedAt === null) && <FullText turn={turn} still={still} onHold={onHold} />}
    </>
  );
}

/** Large, and larger when it is short. Its words come one after the other, as somebody speaks, unless it is `still`. */
function Sentence({ text, delay, still }: { text: string; delay: number; still: boolean }) {
  const size =
    text.length <= 56
      ? 'text-[min(clamp(40px,5.6vw,82px),10.4vh)] leading-[1.06]'
      : text.length <= 108
        ? 'text-[min(clamp(31px,4.2vw,62px),7.6vh)] leading-[1.12]'
        : text.length <= 190
          ? 'text-[min(clamp(27px,3.5vw,51px),6.1vh)] leading-[1.16]'
          : 'text-[min(clamp(22px,2.6vw,36px),4.6vh)] leading-[1.24]';
  return (
    <h1 className={cn('font-[600] tracking-[-0.024em] text-pretty max-md:text-wrap', size)}>
      {/* Only at spaces: French keeps « and its word together with another character. */}
      {text.split(' ').map((word, i) => (
        <Fragment key={i}>
          <span
            // A block of its own never breaks at its hyphen, only when it is wider than the line.
            className={cn('inline-block max-w-full wrap-anywhere', !still && 'animate-late')}
            style={{ animationDelay: `${delay + i * 40}ms` }}
          >
            {word}
          </span>{' '}
        </Fragment>
      ))}
    </h1>
  );
}

/** Nobody has the floor: who is thinking about what, and the place of the sentence to come. */
function Thinking({ place, debate }: { place: Place; debate: Debate }) {
  const t = useT('stage');
  const who = useWho();
  const names = useNames();
  const silent = thinking(place, debate);
  const unfinished = debate.turns.filter((x) => x.endedAt === null);
  const busy = (silent.length ? silent : unfinished).map((x) => x.agentId);
  // Nobody has begun: they all will.
  const ids = busy.length ? busy : debate.agentIds;
  // They may have said their sentence, and not have finished their text.
  const what =
    silent.length || !busy.length ? (debate.turns.at(-1)?.kind ?? (ids.length > 1 ? 'first' : 'answer')) : 'writing';
  return (
    <>
      <p className={LINE}>
        {debate.status === 'concluding' ? (
          t.rich('concluding', { b })
        ) : (
          <>
            {ids.map((id) => (
              <Mark key={id} vendor={who(id).vendor} size={32} className="mr-3 inline-block align-[-0.36em]" />
            ))}
            {t.rich(`thinking.${what}`, { names: names(ids), count: ids.length, b })}
          </>
        )}
      </p>
      <div className="animate-late space-y-[min(2vw,2.6vh)] pt-2 max-md:space-y-3.5">
        {['w-[94%]', 'w-[81%]', 'w-[46%]'].map((width) => (
          <Skeleton key={width} className={cn('h-[min(clamp(24px,3.2vw,46px),5.6vh)] rounded-[9px]', width)} />
        ))}
      </div>
    </>
  );
}

/** What is behind the sentence. Reading it holds the stage. */
function FullText({ turn, still, onHold }: { turn: Turn; still: boolean; onHold: () => void }) {
  const t = useT('stage');
  const [open, setOpen] = useState(false);
  const text = useRef<HTMLDivElement>(null);
  const cut = turn.status === 'error' || turn.status === 'stopped';
  const toggle = () => {
    setOpen(!open);
    if (open) return;
    onHold();
    // The voice goes to the top, to leave room for its text.
    requestAnimationFrame(() => text.current?.parentElement?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  return (
    // It is written piece by piece: not to be read out as it comes.
    <div ref={text} aria-live="off" className="animate-late pt-3" style={{ animationDelay: still ? '0s' : '600ms' }}>
      <Button variant="quiet" className="-ml-3" aria-expanded={open} onClick={toggle}>
        {open ? t('hide') : cut ? t('part') : t('full')}
      </Button>
      {open && (
        <Markdown text={turn.text} className="mt-1 max-w-[700px] animate-fade pb-4 text-[18px] leading-[1.55]" />
      )}
    </div>
  );
}
