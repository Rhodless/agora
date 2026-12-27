'use client';

import { TrashIcon } from '@phosphor-icons/react';
import { AnimatePresence } from 'motion/react';
import { IconButton, Input } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { Row } from '@/components/ui/row';
import { useDeleteQuestion, useSearch } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useDates, useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { useKept } from '@/lib/storage';
import type { QuestionSummary } from '@/lib/types';

/** Fewer than this are found by eye. */
const MANY = 8;

/** Every question, the last changed first. `undefined`: they are being read. */
export function PastQuestions({ questions }: { questions?: QuestionSummary[] }) {
  const t = useT('ask');
  const [words, setWords] = useKept('search', '');
  const { data: found, isPlaceholderData } = useSearch(words);
  const searching = words.trim() !== '';
  const list = searching ? (found ?? questions) : questions;
  return (
    <section aria-label={t('past')} tabIndex={-1} className="mt-4">
      <div className="mb-2 flex min-h-11 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-7 max-md:px-3">
        <h2 className="heading">{t('past')}</h2>
        {questions && (questions.length >= MANY || words) && (
          <Input
            type="search"
            value={words}
            onChange={(e) => setWords(e.target.value)}
            aria-label={t('search')}
            placeholder={t('search')}
            className="w-72 [&::-webkit-search-cancel-button]:cursor-pointer [&::-webkit-search-cancel-button]:grayscale max-md:w-full"
          />
        )}
      </div>
      <ul>
        {list ? (
          <AnimatePresence initial={false}>
            {list.map((q) => (
              <Row key={q.id} className="group relative min-[940px]:-mr-12 min-[940px]:pr-12">
                <Past question={q} />
              </Row>
            ))}
          </AnimatePresence>
        ) : (
          [1, 2, 3].map((i) => <Loading key={i} />)
        )}
      </ul>
      <p role="status" className="px-7 text-soft max-md:px-3">
        {searching && !isPlaceholderData && found?.length === 0 && t('nothingFound', { words: words.trim() })}
      </p>
    </section>
  );
}

/** The question, then where it ended up. With a mouse, it can be deleted from here. */
function Past({ question: q }: { question: QuestionSummary }) {
  const t = useT('ask');
  const common = useT('common');
  const { when } = useDates();
  const remove = useDeleteQuestion();
  const end = q.decision ?? q.answer;
  return (
    <>
      <Link
        href={`/q/${q.number}`}
        className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-8 gap-y-0.5 rounded-[10px] px-7 py-3 text-[15px] text-soft transition-colors duration-140 -outline-offset-2 hover:bg-wash max-md:px-3"
      >
        <span
          className={cn(
            'line-clamp-2 self-center text-[17px] font-[550] text-ink wrap-anywhere max-md:col-span-2',
            !end && 'row-span-2 max-md:row-span-1',
          )}
        >
          {q.title}
        </span>
        <span
          className={cn(
            'self-center text-right max-md:order-1 max-md:text-left',
            q.state === 'your_turn' && 'font-[600] text-blue-ink',
          )}
        >
          {t(`state.${q.state}`)}
        </span>
        {end && (
          <span className="truncate max-md:col-span-2 max-md:line-clamp-2 max-md:whitespace-normal">
            {common(q.decision ? 'youDecided' : 'theirAnswer')} <span className="text-ink">{end}</span>
          </span>
        )}
        <time dateTime={new Date(q.updatedAt).toISOString()} className="text-right max-md:order-1">
          {when(q.updatedAt)}
        </time>
      </Link>
      <IconButton
        label={t('delete', { title: q.title })}
        onClick={() => remove.mutate(q)}
        className="absolute top-1/2 right-0 -translate-y-1/2 opacity-0 -outline-offset-2 group-hover:opacity-100 focus-visible:opacity-100 max-[940px]:hidden pointer-coarse:hidden"
      >
        <TrashIcon size={18} weight="fill" />
      </IconButton>
    </>
  );
}

const Loading = () => (
  <li aria-busy className="animate-late px-7 py-3 max-md:px-3">
    <Skeleton className="my-[3px] w-[46%]" />
    <Skeleton className="mt-2 h-4 w-[78%]" />
  </li>
);
