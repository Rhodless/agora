import { motion } from 'motion/react';
import { Mark } from '@/components/ui/display';
import { useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { isRunning } from '@/lib/debate';
import { useT } from '@/lib/i18n';
import type { Debate } from '@/lib/types';
import { type Place, readingTime, rounds } from './queue';

const LABEL = 'text-[15px] whitespace-nowrap transition-colors duration-140';
const tone = (on: boolean) => (on ? 'font-[600] text-ink' : 'text-faint');
const SEGMENT =
  'group flex min-w-0 flex-1 flex-col gap-2 pt-2.5 pb-0.5 max-md:pointer-events-none max-md:h-11 max-md:justify-center max-md:py-0';
const BAR = 'relative block h-1 w-full overflow-hidden rounded-full';
const THINKS =
  'animate-shimmer bg-[linear-gradient(90deg,var(--color-line-strong)_30%,var(--color-wash)_50%,var(--color-line-strong)_70%)] bg-[length:220%_100%]';

/**
 * The whole debate on one line, a segment for each voice. In ink up to the one on the stage, which fills while it is
 * read. Grey: it has spoken. Light: not yet, and shining while the model thinks. Under a finger a round is one target:
 * it is swiping that goes from voice to voice.
 */
export function Timeline({
  debate,
  place: { voices, at, held },
  place,
  onGo,
  onLeave,
}: {
  debate: Debate;
  place: Place;
  onGo: (to: number) => void;
  onLeave: () => void;
}) {
  const t = useT('stage');
  const round = useT('common');
  const who = useWho();
  const voice = debate.turns.find((x) => x.id === voices[at]);
  const concluding = !voice && debate.status === 'concluding';
  const now = concluding ? null : (voice ?? debate.turns.at(-1))?.kind;
  const all = rounds(place, debate);
  return (
    <nav aria-label={t('timeline')} className="mt-2">
      <p className={cn(LABEL, tone(true), 'md:hidden')}>{round(`round.${now ?? 'result'}`)}</p>
      <div className="flex gap-[18px] max-md:gap-2.5">
        {all.map(({ kind, places }, r) => {
          const start = places[0] ? voices.indexOf(places[0].id) : -1;
          return (
            <div key={`${kind}${r}`} className="relative min-w-0 basis-0" style={{ flexGrow: places.length }}>
              <button
                type="button"
                disabled={start < 0}
                aria-label={round(`round.${kind}`)}
                onClick={() => onGo(start)}
                className={cn(
                  LABEL,
                  tone(kind === now),
                  'block max-md:absolute max-md:inset-0 max-md:text-transparent',
                )}
              >
                {/* Several rounds of objections have one name. */}
                {kind === all[r - 1]?.kind ? '\u00a0' : round(`round.${kind}`)}
              </button>
              <div className="flex gap-1 max-md:gap-[3px]">
                {places.map((turn, n) => (
                  <button
                    key={n} // A voice takes the first empty place, and keeps it.
                    type="button"
                    disabled={!turn}
                    title={turn ? who(turn.agentId).name : undefined}
                    aria-hidden={!turn}
                    aria-label={
                      turn ? t('step', { name: who(turn.agentId).name, round: round(`round.${kind}`) }) : undefined
                    }
                    aria-current={turn && turn === voice ? 'step' : undefined}
                    onClick={() => onGo(start + n)}
                    className={SEGMENT}
                  >
                    <span
                      className={cn(
                        BAR,
                        turn
                          ? 'bg-icon transition-colors duration-140 group-hover:bg-soft'
                          : isRunning(debate) && r + 1 === debate.round
                            ? THINKS
                            : 'bg-active',
                      )}
                    >
                      <motion.span
                        key={String(held)} // Held, it is full at once: there is nothing to wait for.
                        initial={{ scaleX: turn && (held ? start + n <= at : start + n < at) ? 1 : 0 }}
                        animate={{ scaleX: turn && start + n <= at ? 1 : 0 }}
                        transition={
                          turn && turn === voice && !held
                            ? { duration: readingTime(turn) / 1000, ease: 'linear' }
                            : { duration: 0.14 }
                        }
                        className="absolute inset-0 origin-left bg-ink"
                      />
                    </span>
                    <span className="h-4 max-md:hidden">
                      {turn && <Mark vendor={who(turn.agentId).vendor} size={16} className="animate-fade" />}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {(isRunning(debate) || debate.result) && (
          <button
            type="button"
            disabled={!debate.result}
            onClick={onLeave}
            className="group flex w-24 shrink-0 flex-col text-left max-md:w-11"
          >
            <span className={cn(LABEL, tone(concluding), 'max-md:sr-only')}>{round('round.result')}</span>
            <span className={cn(SEGMENT, 'w-full flex-none')}>
              <span className={cn(BAR, debate.result ? 'bg-blue' : concluding ? THINKS : 'bg-active')} />
            </span>
          </button>
        )}
      </div>
    </nav>
  );
}
