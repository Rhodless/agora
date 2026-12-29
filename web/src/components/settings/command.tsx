import { ArrowsClockwiseIcon, CheckIcon, CopyIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Button, IconButton } from '@/components/ui/controls';
import { toast } from '@/components/ui/toast';
import { useRefreshProvider } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import type { Provider } from '@/lib/types';

/** A line to paste in a terminal. `large`: a code, that some type by hand. */
export function Command({ text, large }: { text: string; large?: boolean }) {
  const t = useT('common');
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => (setCopied(true), setTimeout(() => setCopied(false), 2000)),
      () => toast(t('copyFailed')),
    );
  return (
    <div className={cn('flex rounded-md border border-line bg-wash pl-3', large ? 'items-center pr-2' : 'items-start')}>
      <code
        className={cn(
          'min-w-0 flex-1 py-1.5 font-mono text-[13px] leading-[20px] wrap-anywhere select-all',
          large && 'py-2.5 text-[22px] leading-[28px] font-[600] tracking-[0.06em]',
        )}
      >
        {text}
      </code>
      <IconButton label={t(copied ? 'copied' : 'copy')} onClick={copy}>
        {copied ? <CheckIcon size={16} weight="bold" className="text-green" /> : <CopyIcon size={16} weight="fill" />}
      </IconButton>
    </div>
  );
}

/** Asks the tool or the company for its models again, and says what came. */
export function Reload({ provider: { id, models } }: { provider: Provider }) {
  const t = useT('settings');
  const { mutate, isPending } = useRefreshProvider();
  const said = (now: Provider) => {
    const fresh = now.models.filter((m) => !models.some((old) => old.id === m.id)).length;
    // Otherwise its line says what is wrong.
    if (now.state === 'ok' || now.state === 'limited') toast(t('reloaded', { count: now.models.length, fresh }));
  };
  return (
    <Button size="sm" variant="quiet" loading={isPending} onClick={() => mutate(id, { onSuccess: said })}>
      <ArrowsClockwiseIcon size={14} weight="bold" />
      {t('reload')}
    </Button>
  );
}

/**
 * For a plan or a key that does not answer: the command that installs its tool if it is missing, then another check. Goes
 * in a `flex-wrap`.
 */
export function Repair({ provider }: { provider: Provider }) {
  const t = useT('settings');
  const { mutate, isPending } = useRefreshProvider();
  const { id, state, installCommand } = provider;
  const command = state === 'missing' && installCommand;
  // Whoever comes back from the terminal has nothing to press.
  useEffect(() => {
    const check = () => mutate(id);
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [mutate, id]);
  return (
    <>
      {command && (
        <div className="min-w-0 flex-1 basis-104">
          <Command text={command} />
        </div>
      )}
      <Button loading={isPending} onClick={() => mutate(id)}>
        {t('check')}
      </Button>
    </>
  );
}
