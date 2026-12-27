'use client';

import { type TouchEvent, useEffect, useRef, useState } from 'react';
import { COLUMN, Page } from '@/components/page';
import { Button } from '@/components/ui/controls';
import { useStopDebate } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { isRunning } from '@/lib/debate';
import { useT } from '@/lib/i18n';
import type { Debate, Question } from '@/lib/types';
import { enter, listen, move, stay } from './queue';
import { Scene } from './scene';
import { Timeline } from './timeline';

/**
 * The debate, one voice at a time: live while it runs, or played again. `debate` changes with every word that is
 * written, `queue.ts` says what is on the stage. `onLeave` shows the answer.
 */
export function Stage({ question, debate, onLeave }: { question: Question; debate: Debate; onLeave: () => void }) {
  const t = useT('stage');
  const stop = useStopDebate();
  const [known, setPlace] = useState(() => enter(debate));
  const place = listen(known, debate);
  if (place !== known) setPlace(place);

  const { voices, at, held } = place;
  const voice = debate.turns.find((x) => x.id === voices[at]);
  const running = isRunning(debate);

  const go = (to: number, hold?: boolean) => setPlace((p) => move(p, to, hold));
  const hold = () => go(at, true);
  const goOn = () => go(at + 1, false);

  // The stage moves by itself. The time already spent on a voice counts when another one speaks meanwhile.
  const time = stay(place, debate);
  const since = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another voice is on the stage
  useEffect(() => void (since.current = performance.now()), [voice?.id]);
  useEffect(() => {
    if (time === null) return;
    let frame = 0;
    const timer = window.setTimeout(
      () => {
        // A hidden tab draws no frame: the stage waits until the person is back.
        frame = requestAnimationFrame(() => setPlace((p) => move(p, at + 1)));
      },
      since.current + time - performance.now(),
    );
    return () => (clearTimeout(timer), cancelAnimationFrame(frame));
  }, [time, at]);

  // After the last voice comes the answer. The person who stops the debate goes there at once.
  const ended = !running && (stop.isSuccess || at === voices.length);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once
  useEffect(() => void (ended && onLeave()), [ended]);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      // Space presses the button that has the focus.
      const free = !(e.target as Element).closest?.('a, button');
      const act = {
        ArrowRight: () => go(at + 1),
        ArrowLeft: () => go(at - 1, true),
        ' ': free ? (held ? goOn : hold) : undefined,
      }[e.key];
      if (act) e.preventDefault(), act();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  });

  const from = useRef({ x: 0, y: 0 });
  const touch = (e: TouchEvent) => ({ x: e.changedTouches[0]!.clientX, y: e.changedTouches[0]!.clientY });
  const swipe = (e: TouchEvent) => {
    const to = touch(e);
    const x = to.x - from.current.x;
    if (Math.abs(x) < 48 || Math.abs(x) < 2 * Math.abs(to.y - from.current.y)) return;
    if (x < 0) go(at + 1);
    else go(at - 1, true);
  };

  return (
    <Page
      fixed
      title={question.title}
      // In the first round the question is on the stage.
      heading={debate.text || (voice ?? debate).round > 1 ? question.title : undefined}
      actions={
        running && (
          <Button loading={stop.isPending} onClick={() => stop.mutate(debate)}>
            {t('stop')}
          </Button>
        )
      }
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the space bar holds it too */}
      <div
        className="flex min-h-0 flex-1 flex-col"
        onClick={(e) => (e.target as Element).closest('a, button') || hold()}
        onTouchStart={(e) => void (from.current = touch(e))}
        onTouchEnd={swipe}
      >
        <Scene question={question} debate={debate} place={place} voice={voice} onHold={hold} />
        <p role="status" className="sr-only">
          {debate.result && t('ready')}
        </p>
      </div>
      <footer className={cn(COLUMN, 'pt-2 pb-6 max-md:pb-4')}>
        <div className="flex min-h-11 items-center justify-between gap-3">
          {voice && (
            <Button className="animate-fade" onClick={held ? goOn : hold}>
              {held ? t('resume') : t('pause')}
            </Button>
          )}
          {!running && (
            <Button variant="primary" className="ml-auto animate-fade" onClick={onLeave}>
              {debate.status === 'done' ? t('read') : t('happened')}
            </Button>
          )}
        </div>
        {debate.agentIds.length > 1 && (
          <Timeline
            debate={debate}
            place={place}
            onGo={(to) => (to === at && held ? goOn() : go(to, true))}
            onLeave={onLeave}
          />
        )}
      </footer>
    </Page>
  );
}
