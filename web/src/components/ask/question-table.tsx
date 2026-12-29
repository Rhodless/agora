import { ChatsIcon, CheckSquareIcon, CircleHalfIcon, ClockIcon, type Icon } from '@phosphor-icons/react';
import { Avatar, Skeleton, State } from '@/components/ui/display';
import { Tip } from '@/components/ui/overlay';
import { useAuthor, useMe } from '@/lib/client/api';
import { useDates, useT } from '@/lib/i18n';
import type { Author } from '@/lib/people';
import { Link } from '@/lib/router';
import type { QuestionSummary } from '@/lib/types';

const ROW =
  'grid grid-cols-[minmax(0,5fr)_116px_minmax(0,6fr)_112px] items-center border-b border-line max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-y-0.5';
const CELL = 'min-w-0 px-2';

/** Every question, the last changed first, with their answer or the decision. `undefined`: they are being read. */
export function QuestionTable({ questions }: { questions?: QuestionSummary[] }) {
  const t = useT('ask');
  const { when } = useDates();
  const author = useAuthor();
  const { accounts } = useMe().data!;
  const title = t('past', { who: accounts ? 'person' : 'you' });
  return (
    <section aria-label={title} className="mt-7">
      <h2 className="heading">{title}</h2>
      <div aria-hidden className={`${ROW} mt-2 h-8 text-soft max-md:hidden`}>
        <Head Icon={ChatsIcon}>{t('column.question')}</Head>
        <Head Icon={CircleHalfIcon}>{t('column.state')}</Head>
        <Head Icon={CheckSquareIcon}>{t('column.end')}</Head>
        <Head Icon={ClockIcon}>{t('column.changed')}</Head>
      </div>
      <ul className="max-md:mt-2 max-md:border-t max-md:border-line">
        {questions
          ? questions.map((q) => (
              <li key={q.id}>
                <Link
                  href={`/q/${q.number}`}
                  className={`${ROW} min-h-9 py-1.5 transition-colors duration-100 -outline-offset-2 hover:bg-wash`}
                >
                  <span className={`${CELL} flex items-center gap-2 font-[500]`}>
                    {accounts && <Asker {...author(q.askedBy)} />}
                    <span className="truncate">{q.title}</span>
                  </span>
                  <span className={CELL}>
                    <State state={q.state} />
                  </span>
                  <span className={`${CELL} truncate text-soft max-md:col-span-2`}>{q.decision ?? q.answer}</span>
                  <time
                    dateTime={new Date(q.updatedAt).toISOString()}
                    className={`${CELL} truncate text-soft max-md:hidden`}
                  >
                    {when(q.updatedAt)}
                  </time>
                </Link>
              </li>
            ))
          : [1, 2, 3].map((i) => (
              <li key={i} aria-busy className={`${ROW} h-9 animate-late`}>
                <span className={CELL}>
                  <Skeleton className="h-3.5" />
                </span>
              </li>
            ))}
      </ul>
    </section>
  );
}

const Asker = (author: Author) => (
  <Tip label={author.name} side="top">
    <span className="flex shrink-0">
      <Avatar of={author} size={20} />
      <span className="sr-only">{author.name}</span>
    </span>
  </Tip>
);

const Head = ({ Icon, children }: { Icon: Icon; children: string }) => (
  <span className={`${CELL} flex items-center gap-1.5`}>
    <Icon size={15} weight="fill" className="shrink-0 text-icon" />
    <span className="truncate">{children}</span>
  </span>
);
