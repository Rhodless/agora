import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Button, IconButton } from '@/components/ui/controls';
import { toast } from '@/components/ui/toast';
import { useRefreshProvider } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import type { Provider } from '@/lib/types';

/** A line to paste in a terminal. */
export function Command({ text }: { text: string }) {
  const t = useT('common');
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => (setCopied(true), setTimeout(() => setCopied(false), 2000)),
      () => toast(t('copyFailed')),
    );
  return (
    <div className="flex items-start rounded-md border border-line bg-wash pl-3">
      <code className="min-w-0 flex-1 py-1.5 font-mono text-[13px] leading-[20px] wrap-anywhere select-all">
        {text}
      </code>
      <IconButton label={t(copied ? 'copied' : 'copy')} onClick={copy}>
        {copied ? <CheckIcon size={16} weight="bold" className="text-green" /> : <CopyIcon size={16} weight="fill" />}
      </IconButton>
    </div>
  );
}

/**
 * For a plan or a key that does not answer: the command that repairs it if there is one, then another check. Goes in a
 * `flex-wrap`.
 */
export function Repair({ provider }: { provider: Provider }) {
  const t = useT('settings');
  const { mutate, isPending } = useRefreshProvider();
  const { id, state, loginCommand, installCommand } = provider;
  const command = state === 'signed_out' ? loginCommand : state === 'missing' ? installCommand : null;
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
