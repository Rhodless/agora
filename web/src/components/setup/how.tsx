'use client';

import { PauseIcon, PlayIcon } from '@phosphor-icons/react';
import { useReducedMotion } from 'motion/react';
import { type ReactNode, useEffect, useState } from 'react';
import { Button, HIT, Input } from '@/components/ui/controls';
import { Pill, VendorMark } from '@/components/ui/display';
import { cn } from '@/lib/cn';
import { TAG_CLASS, VOTE_COLOR } from '@/lib/colors';
import { useT, useWords } from '@/lib/i18n';
import type { Vendor, VoteValue } from '@/lib/types';
import { StepPage, useAnswer } from './page';
import { BEATS, beatAt, endOf, ROUNDS } from './steps';

/** The question typed in the example, offered again for the first problem. */
export const useQuestion = () => useAnswer('question', '');

export function HowStep({ next }: { next: () => void }) {
  const t = useT('setup.how');
  return (
    <StepPage title={t('title')} next={{ run: next }}>
      <div className="space-y-1.5 text-[15px] text-pretty">
        <p>{t('write')}</p>
        <p>{t('debate')}</p>
        <p>{t('decide')}</p>
      </div>
      <Example />
    </StepPage>
  );
}

const CAST = [
  { key: 'a', name: 'Claude', vendor: 'anthropic', vote: 'approve' },
  { key: 'b', name: 'GPT', vendor: 'openai', vote: 'approve' },
  { key: 'c', name: 'Gemini', vendor: 'google', vote: 'reserve' },
] as const satisfies { key: string; name: string; vendor: Vendor; vote: VoteValue }[];
const NAMES = { a: CAST[0].name, b: CAST[1].name, c: CAST[2].name };
const LAST = BEATS.length - 1;

/** A debate in small, played on the visitor's question. Written in advance, and it says so. */
function Example() {
  const t = useT('setup.how');
  const { vote } = useWords();
  const still = useReducedMotion();
  const [question, setQuestion] = useQuestion();
  const [asked, setAsked] = useState(question.trim());
  // Without motion, the example starts at its end: everything is there to read, and it only plays on request.
  const [at, setAt] = useState(still ? LAST : 0);
  const [playing, setPlaying] = useState(!still);
  const { round, said, ms } = beatAt(at);
  const over = round === ROUNDS;

  useEffect(() => {
    if (!playing) return;
    if (at === LAST) return setPlaying(false);
    const timer = setTimeout(() => setAt(at + 1), ms);
    return () => clearTimeout(timer);
  }, [playing, at, ms]);

  const play = () => {
    const fresh = question.trim() !== asked;
    setAsked(question.trim());
    if (fresh || at === LAST) setAt(0);
    setPlaying(true);
  };

  return (
    <section aria-label={t('example')} className="mt-7">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          play();
        }}
      >
        <label htmlFor="setup-question" className="mb-1 block text-[13px] font-[550]">
          {t('own')}
        </label>
        <div className="flex gap-2 max-sm:flex-col">
          <Input
            big
            id="setup-question"
            autoComplete="off"
            maxLength={300}
            placeholder={t('question')}
            value={question}
            onChange={(e) => (setQuestion(e.target.value), setPlaying(false))}
            className="min-w-0 sm:flex-1"
          />
          {/* Both words share one cell: the button keeps its width when it changes. */}
          <Button
            size="lg"
            type={playing ? 'button' : 'submit'}
            onClick={playing ? (e) => (e.preventDefault(), setPlaying(false)) : undefined}
          >
            <Stack>
              <Layer on={!playing}>
                <PlayIcon size={16} weight="fill" />
                {t('play')}
              </Layer>
              <Layer on={playing}>
                <PauseIcon size={16} weight="fill" />
                {t('pause')}
              </Layer>
            </Stack>
          </Button>
        </div>
      </form>

      <div className="mt-3 rounded-lg p-4 shadow-[inset_0_0_0_1px_var(--color-line-strong)]">
        <p className="line-clamp-2 text-[15px] font-semibold wrap-anywhere">{asked || t('question')}</p>
        <div className="mt-3 flex gap-1">
          {Array.from({ length: ROUNDS + 1 }, (_, i) => (
            <button
              key={i}
              type="button"
              aria-label={t(`round${i}` as 'round0')}
              aria-current={i === round || undefined}
              onClick={() => (setPlaying(false), setAt(endOf(i)))}
              className={cn(HIT, 'group flex-1 rounded-full py-1.5')}
            >
              <span
                className={cn(
                  'block h-1 rounded-full transition-colors duration-200',
                  i < round || (i === round && (over || said === CAST.length))
                    ? 'bg-blue'
                    : i === round
                      ? 'bg-[#9cc4ea]'
                      : 'bg-active group-hover:bg-line-strong',
                )}
              />
            </button>
          ))}
        </div>
        <Stack className="mt-1.5 text-[13px] text-soft">
          {Array.from({ length: ROUNDS + 1 }, (_, i) => (
            <Layer key={i} on={i === round}>
              {t(`round${i}` as 'round0')}
            </Layer>
          ))}
        </Stack>

        {/* The rounds and the consensus share the same place, as tall as the tallest: nothing below ever moves. */}
        <Stack className="mt-3">
          <Layer on={!over} className="block space-y-3">
            {CAST.map((who, i) => (
              <div key={who.key} className="flex gap-2.5">
                <VendorMark vendor={who.vendor} size={28} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-5 font-semibold">{who.name}</p>
                  <Stack className="text-sm text-pretty">
                    {Array.from({ length: ROUNDS }, (_, r) => (
                      <Layer key={r} on={r === round && i < said} className="block">
                        {t(`${who.key}${r}` as 'a0', NAMES)}
                      </Layer>
                    ))}
                    <Layer on={!over && i >= said && playing} className="self-start">
                      <WritingDots label={t('writing', { name: who.name })} />
                    </Layer>
                  </Stack>
                </div>
              </div>
            ))}
          </Layer>
          <Layer
            on={over}
            className={cn('block transition-[opacity,visibility,translate] duration-[280ms]', !over && 'translate-y-2')}
          >
            <Pill dot color="yellow">
              {t('outcome')}
            </Pill>
            <p className="mt-2 text-[17px] leading-snug font-semibold tracking-[-0.01em] text-pretty">
              {t('headline')}
            </p>
            <p className="mt-1.5 text-sm text-pretty">{t('reason')}</p>
            <p className="mt-1.5 text-sm text-pretty text-soft">{t('open', NAMES)}</p>
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {CAST.map((who) => (
                <li
                  key={who.key}
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-md pr-2 pl-1 text-[13px] font-[550]',
                    TAG_CLASS[VOTE_COLOR[who.vote]],
                  )}
                >
                  <VendorMark vendor={who.vendor} size={20} />
                  <span className="sr-only">{who.name}</span>
                  {vote(who.vote)}
                </li>
              ))}
            </ul>
          </Layer>
        </Stack>
      </div>
      <p className="mt-2 text-[13px] text-pretty text-soft">{t('honest')}</p>
    </section>
  );
}

/** Versions of one thing in the same place, as large as the largest: the languages decide the size, not the code. */
const Stack = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn('grid', className)}>{children}</div>
);
const Layer = ({ on, className, children }: { on: boolean; className?: string; children: ReactNode }) => (
  <div
    className={cn(
      'col-start-1 row-start-1 flex min-w-0 items-center gap-1.5 transition-[opacity,visibility] duration-200 ease-out',
      !on && 'invisible opacity-0',
      className,
    )}
  >
    {children}
  </div>
);

const WritingDots = ({ label }: { label: string }) => (
  <span role="img" aria-label={label} className="flex h-5 items-center gap-1">
    {[0, 1, 2].map((i) => (
      <span
        key={i}
        className="size-1.5 animate-pulse rounded-full bg-line-strong"
        style={{ animationDelay: `${i * 160}ms` }}
      />
    ))}
  </span>
);
