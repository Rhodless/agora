'use client';

import { CheckIcon, CopyIcon, PlusIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { Tabs } from 'radix-ui';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { Button, Field, Input } from '@/components/ui/controls';
import { Empty, Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Dialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useCopy } from '@/components/ui/use-copy';
import { keys, useCreateToken, useDeleteToken, useTokens } from '@/lib/client/api';
import { useDates, useT } from '@/lib/i18n';
import type { ApiToken } from '@/lib/types';
import { LoadError, PageHead } from './parts';

const EXAMPLES = ['add', 'propose', 'debate', 'consensus'] as const;

export function TokensSettings() {
  const t = useT('settings.tokens');
  const c = useT('common');
  const qc = useQueryClient();
  const tokens = useTokens();
  const remove = useDeleteToken();
  const [creating, setCreating] = useState(false);
  // `open` is apart from the target so that the name stays in place while the dialog closes.
  const [target, setTarget] = useState<ApiToken | null>(null);
  const [open, setOpen] = useState(false);
  const list = tokens.data;
  const add = (
    <Button variant="primary" onClick={() => setCreating(true)}>
      <PlusIcon size={14} weight="bold" />
      {t('add')}
    </Button>
  );

  const confirm = () =>
    target &&
    remove.mutate(target.id, {
      onSuccess: () => {
        // The row leaves before the dialog gives the focus back: it then goes to the list, not to a button about to
        // disappear.
        qc.setQueryData<ApiToken[]>(keys.tokens, (l) => l?.filter((x) => x.id !== target.id));
        setOpen(false);
        toast.ok(t('deleted', { name: target.name }));
      },
    });

  return (
    <>
      {/* `tabIndex`: takes the focus when the button that opened a dialog is gone. */}
      <div tabIndex={-1} className="outline-none">
        <PageHead title={t('title')} action={list?.length !== 0 && add}>
          {t('lead')}
        </PageHead>
        {!list && tokens.error ? (
          <LoadError error={tokens.error} retry={() => void tokens.refetch()} busy={tokens.isFetching} />
        ) : list && !list.length ? (
          <div className="border-y border-line">
            <Empty title={t('emptyTitle')} action={add}>
              {t('emptyText')}
            </Empty>
          </div>
        ) : (
          <table className="w-full text-left text-sm" aria-busy={!list}>
            <thead>
              <tr className="border-b border-line text-[13px] text-soft [&>th]:py-2 [&>th]:pr-3 [&>th]:font-[400] [&>th]:whitespace-nowrap">
                <th>{t('name')}</th>
                <th className="hidden pr-8! @xl:table-cell">{t('created')}</th>
                <th className="hidden pr-8! @xl:table-cell">{t('lastUsed')}</th>
                <th className="w-px pr-0!">
                  <span className="sr-only">{t('actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list
                ? list.map((x) => (
                    <TokenRow
                      key={x.id}
                      token={x}
                      onRemove={() => {
                        setTarget(x);
                        setOpen(true);
                      }}
                    />
                  ))
                : [0, 1].map((i) => <TokenSkeleton key={i} />)}
            </tbody>
          </table>
        )}
      </div>

      <section className="mt-10">
        <h2 className="text-[15px] font-semibold">{t('canTitle')}</h2>
        <p className="mt-1 text-sm text-soft">{t('canLead')}</p>
        <ul className="mt-2">
          {EXAMPLES.map((e) => (
            <li key={e} className="border-b border-line py-2.5 text-sm text-pretty">
              {t(`examples.${e}`)}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[13px] text-soft">{t('cannot')}</p>
      </section>

      <NewToken open={creating} onOpenChange={setCreating} taken={list?.map((x) => x.name) ?? []} />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('deleteTitle', { name: target?.name ?? '' })}
        description={t('deleteText')}
        action={c('delete')}
        loading={remove.isPending}
        onConfirm={confirm}
      />
    </>
  );
}

function TokenRow({ token, onRemove }: { token: ApiToken; onRemove: () => void }) {
  const t = useT('settings.tokens');
  const c = useT('common');
  const { ago } = useDates();
  const created = ago(token.createdAt);
  const used = token.lastUsedAt && ago(token.lastUsedAt);
  return (
    <tr className="border-b border-line [&>td]:py-2 [&>td]:pr-3">
      <td className="w-full max-w-0">
        <p className="truncate font-[550]" title={token.name}>
          {token.name}
        </p>
        {/* Two short facts, not a sentence: dates change shape from one language to the next. */}
        <p className="text-[13px] text-soft @xl:hidden">{t('createdOn', { when: created })}</p>
        <p className="text-[13px] text-soft @xl:hidden">{used ? t('usedOn', { when: used }) : t('neverUsed')}</p>
      </td>
      <td className="hidden pr-8! whitespace-nowrap text-soft @xl:table-cell">{created}</td>
      <td className="hidden pr-8! whitespace-nowrap text-soft @xl:table-cell">{used || t('neverUsed')}</td>
      <td className="pr-0!">
        <Button size="sm" aria-label={t('deleteNamed', { name: token.name })} onClick={onRemove}>
          {c('delete')}
        </Button>
      </td>
    </tr>
  );
}

const TokenSkeleton = () => (
  <tr className="border-b border-line [&>td]:py-2 [&>td]:pr-3">
    <td className="w-full">
      <Skeleton className="my-0.5 w-48 max-w-full" />
      <Skeleton className="mt-1.5 mb-0.5 h-3.5 w-40 @xl:hidden" />
      <Skeleton className="mt-1.5 mb-0.5 h-3.5 w-32 @xl:hidden" />
    </td>
    <td className="hidden pr-8! @xl:table-cell">
      <Skeleton className="w-16" />
    </td>
    <td className="hidden pr-8! @xl:table-cell">
      <Skeleton className="w-28" />
    </td>
    <td className="pr-0!">
      <Skeleton className="h-7 w-[72px]" />
    </td>
  </tr>
);

function device() {
  const ua = navigator.userAgent;
  // An iPhone also says "like Mac OS X", and the tool does not run on it.
  return /iPhone|iPad|Android/.test(ua) ? 'computer' : /Mac/.test(ua) ? 'mac' : /Windows/.test(ua) ? 'pc' : 'computer';
}

function NewToken({
  open,
  onOpenChange,
  taken,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  taken: string[];
}) {
  const t = useT('settings.tokens');
  const c = useT('common');
  const [secret, setSecret] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSecret(null); // on opening, not on closing: the command stays on screen while the dialog leaves
  }
  const close = () => onOpenChange(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={secret ? t('createdTitle') : t('add')}
      description={secret ? <span className="text-ink">{t('createdText')}</span> : t('addText')}
      className={secret ? 'max-w-[560px]' : undefined}
      footer={secret && <Button onClick={close}>{c('close')}</Button>}
    >
      {secret ? <TokenCommands secret={secret} /> : <NameForm taken={taken} onCancel={close} onDone={setSecret} />}
    </Dialog>
  );
}

function NameForm({
  taken,
  onCancel,
  onDone,
}: {
  taken: string[];
  onCancel: () => void;
  onDone: (secret: string) => void;
}) {
  const t = useT('settings.tokens');
  const c = useT('common');
  const create = useCreateToken();
  const suggestion = t(`suggest.${device()}`);
  const [name, setName] = useState(() => {
    let free = suggestion;
    for (let n = 2; taken.includes(free); n++) free = `${suggestion} ${n}`;
    return free;
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ name: name.trim() }, { onSuccess: (r) => onDone(r.secret) });
  };
  return (
    <form onSubmit={submit} className="space-y-4 pb-1">
      <Field label={t('name')} hint={t('nameHint')}>
        <Input
          autoFocus
          autoComplete="off"
          maxLength={60}
          placeholder={suggestion}
          value={name}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{c('cancel')}</Button>
        <Button type="submit" variant="primary" loading={create.isPending} disabled={!name.trim()}>
          {t('create')}
        </Button>
      </div>
    </form>
  );
}

const ENV = 'AGORA_TOKEN';

function TokenCommands({ secret }: { secret: string }) {
  const t = useT('settings.tokens');
  const url = `${location.origin}/api/mcp`;
  const bearer = `Bearer ${secret}`;
  const json = { mcpServers: { agora: { type: 'http', url, headers: { Authorization: bearer } } } };
  const code = (x: ReactNode) => <code className="font-mono text-[13px]">{x}</code>;
  const tools = [
    {
      id: 'claude',
      name: 'Claude Code',
      body: (
        <Copyable
          primary
          id="command"
          text={`claude mcp add --scope user --transport http agora ${url} --header "Authorization: ${bearer}"`}
        />
      ),
    },
    {
      id: 'codex',
      name: 'Codex',
      body: (
        <>
          <Copyable
            id="codexConfig"
            hint={t.rich('codexConfigHint', { code })}
            text={`[mcp_servers.agora]\nurl = "${url}"\nbearer_token_env_var = "${ENV}"`}
          />
          <Copyable id="codexKey" hint={t.rich('codexKeyHint', { code })} text={`export ${ENV}="${secret}"`} />
        </>
      ),
    },
    {
      id: 'other',
      name: t('otherTool'),
      body: (
        <>
          <Copyable id="address" text={url} />
          <Copyable id="header" text={`Authorization: ${bearer}`} />
          <Copyable id="json" text={JSON.stringify(json, null, 2)} />
        </>
      ),
    },
  ];
  return (
    <Tabs.Root defaultValue="claude" className="animate-fade">
      <Tabs.List aria-label={t('toolToConnect')} className="flex gap-1 border-b border-line">
        {tools.map(({ id, name }) => (
          <Tabs.Trigger
            key={id}
            value={id}
            className="relative mb-1 flex h-7 items-center rounded-md px-2 text-sm whitespace-nowrap text-soft transition-colors duration-100 hover:bg-hover hover:text-ink pointer-coarse:h-10 data-[state=active]:font-[550] data-[state=active]:text-ink data-[state=active]:after:absolute data-[state=active]:after:inset-x-2 data-[state=active]:after:-bottom-[5px] data-[state=active]:after:h-0.5 data-[state=active]:after:bg-ink"
          >
            {name}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {/* All panels stay mounted: `autoFocus` only plays on arrival, not at each change of tab. */}
      {tools.map(({ id, body }) => (
        <Tabs.Content
          key={id}
          value={id}
          forceMount
          className="space-y-4 pt-4 outline-none data-[state=inactive]:hidden"
        >
          {body}
        </Tabs.Content>
      ))}
      <ul className="mt-4 list-disc space-y-1 pl-5 text-[13px] text-soft">
        <li>{t('keepSecret')}</li>
        <li>{t('ifLost')}</li>
      </ul>
    </Tabs.Root>
  );
}

function Copyable({
  id,
  hint,
  text,
  primary,
}: {
  id: 'command' | 'codexConfig' | 'codexKey' | 'address' | 'header' | 'json';
  hint?: ReactNode;
  text: string;
  primary?: boolean;
}) {
  const t = useT('settings.tokens');
  const c = useT('common');
  const code = useRef<HTMLElement>(null);
  const { copied, copy } = useCopy(code);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-[550]">{t(`copy.${id}.label`)}</p>
          {hint && <p className="text-[13px] text-soft">{hint}</p>}
        </div>
        <Button
          size="sm"
          variant={primary ? 'primary' : 'secondary'}
          autoFocus={primary}
          aria-label={t(`copy.${id}.action`)}
          onClick={async () => (await copy()) && toast.ok(t(`copy.${id}.done`))}
          className="min-w-[82px]"
        >
          {copied ? <CheckIcon size={14} weight="bold" /> : <CopyIcon size={14} weight="fill" />}
          {copied ? c('copied') : c('copy')}
        </Button>
      </div>
      <pre className="rounded-md bg-wash px-3 py-2 font-mono text-[13px] leading-relaxed wrap-anywhere whitespace-pre-wrap select-all">
        <code ref={code}>{text}</code>
      </pre>
    </div>
  );
}
