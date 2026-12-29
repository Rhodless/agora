import { PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { AnimatePresence } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { Button, button, IconButton, Switch } from '@/components/ui/controls';
import { Mark, Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Dialog } from '@/components/ui/overlay';
import { Picker } from '@/components/ui/picker';
import { Row } from '@/components/ui/row';
import {
  looking as isLooking,
  useAgents,
  useCreateAgent,
  useDeleteAgent,
  useDeleteProvider,
  usePatchAgent,
  useProviders,
  useQuestions,
} from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import type { Agent, Provider } from '@/lib/types';
import { AddModel, KeyForm, Sources } from './add';
import { Reload, Repair } from './command';
import { modelGroups, modelName, modelOf, newAgent, planName, tightest, windowOf, withModel, works } from './rules';
import { Disconnect, SignInWindow } from './sign-in';
import { useTrouble } from './trouble';

/**
 * Who debates: each model, on or off, and what keeps it from answering. Then the plans that nobody uses yet: on a first
 * start, there is nothing else.
 */
export function Models() {
  const t = useT('settings');
  const ask = useT('ask');
  const { data: everyone } = useAgents();
  const { data: providers } = useProviders();
  const { data: questions } = useQuestions();
  const create = useCreateAgent();
  const [adding, setAdding] = useState(false);
  const [signingIn, setSigningIn] = useState({ id: '', open: false });
  if (!everyone || !providers) return <Loading />;

  const agents = everyone.filter((a) => !a.deleted);
  const ready = agents.filter((a) => a.available).length;
  const looking = isLooking(everyone, providers);
  const first = !looking && !agents.length;
  const plans = providers.filter((p) => p.access === 'subscription');
  const unused = (p: Provider) => !agents.some((a) => a.providerId === p.id);
  const left = plans.filter((p) => (p.state === 'signed_out' || works(p)) && unused(p));
  const account = providers.find((p) => p.id === signingIn.id);
  const add = (p: Provider) => create.mutate(newAgent(p, agents));
  const signIn = ({ id }: Provider) => (setAdding(false), setSigningIn({ id, open: true }));
  return (
    <section tabIndex={-1} aria-labelledby="models">
      <h1 id="models" className="title text-balance">
        {looking ? t('looking') : first ? t('first') : t('takePart', { count: ready })}
      </h1>
      {!looking && ready < 2 && <p className="mt-1.5 text-pretty text-soft">{t('needTwo')}</p>}
      {looking ? (
        <Lines />
      ) : (
        <ul className="mt-5">
          <AnimatePresence initial={false}>
            {agents.map((a) => {
              const provider = providers.find((p) => p.id === a.providerId);
              return (
                provider && (
                  <ModelRow
                    key={a.id}
                    agent={a}
                    provider={provider}
                    agents={agents}
                    onSignIn={() => signIn(provider)}
                  />
                )
              );
            })}
          </AnimatePresence>
        </ul>
      )}
      {!looking && (
        <Sources
          className="*:border-t *:border-line"
          providers={first ? plans : left}
          agents={agents}
          adding={create.isPending ? create.variables.providerId : null}
          onAdd={add}
          onSignIn={signIn}
        />
      )}
      {ready > 0 && <p className="border-t border-line pt-2.5 text-[13px] text-soft">{t('thinkingText')}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {ready > 1 && questions?.length === 0 && (
          <Link href="/" className={button('primary')}>
            {ask('new')}
          </Link>
        )}
        <Button onClick={() => setAdding(true)}>
          <PlusIcon size={14} weight="bold" />
          {t(first ? 'useKey' : 'add')}
        </Button>
      </div>
      <AddModel open={adding} onOpenChange={setAdding} providers={providers} agents={agents} onSignIn={signIn} />
      {account && (
        <SignInWindow
          provider={account}
          open={signingIn.open}
          onClose={() => setSigningIn({ ...signingIn, open: false })}
        />
      )}
    </section>
  );
}

/** For whoever cannot change them: who takes part, with which model, and what keeps one from answering. */
export function ModelList() {
  const t = useT('settings');
  const level = useLevel();
  const trouble = useTrouble();
  const { data: everyone } = useAgents();
  const { data: providers } = useProviders();
  if (!everyone || !providers) return <Loading />;
  const agents = everyone.filter((a) => !a.deleted);
  return (
    <section aria-labelledby="models">
      <h1 id="models" className="title text-balance">
        {t('takePart', { count: agents.filter((a) => a.available).length })}
      </h1>
      <p className="mt-1.5 text-pretty text-soft">{t('modelsAdmins')}</p>
      <ul className="mt-5 border-b border-line empty:hidden">
        {agents.map((a) => {
          const provider = providers.find((p) => p.id === a.providerId);
          const effort = a.effort ?? (provider && modelOf(provider, a.model)?.defaultEffort);
          return (
            <li key={a.id} className="grid grid-cols-[20px_1fr] items-center gap-x-2.5 border-t border-line py-2.5">
              <Mark vendor={a.vendor} size={20} className={a.enabled ? undefined : 'grayscale'} />
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span className={cn('font-[600]', !a.enabled && 'text-faint')}>{a.name}</span>
                <span className="text-soft">{provider && modelName(provider, a.model)}</span>
                <span className="text-soft">{effort && level(effort)}</span>
              </p>
              <p className="col-start-2 text-[13px] text-soft">
                {!a.enabled ? t('state.off') : a.available || !provider ? t('state.ready') : trouble(provider)}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const Loading = () => (
  <section aria-busy className="animate-late">
    <Skeleton className="my-1 h-8 w-[60%]" />
    <Lines />
  </section>
);
const Lines = () => (
  <div className="mt-6">
    {[1, 2, 3].map((i) => (
      <div key={i} className="grid grid-cols-[20px_1fr] gap-x-2.5 border-t border-line py-2.5">
        <Skeleton className="my-1 size-5" />
        <Skeleton className="my-1.5 w-24" />
        <Skeleton className="col-start-2 my-1 h-3.5 w-72 max-w-full" />
      </div>
    ))}
  </div>
);

function ModelRow({
  agent,
  provider,
  agents,
  onSignIn,
}: {
  agent: Agent;
  provider: Provider;
  agents: Agent[];
  onSignIn: () => void;
}) {
  const t = useT('settings');
  const patch = usePatchAgent();
  const remove = useDeleteAgent();
  const forget = useDeleteProvider();
  const [removing, setRemoving] = useState(false);
  const [choosing, setChoosing] = useState(false);
  // A key that no model uses any more is not kept.
  const lastOfKey = provider.access === 'api_key' && agents.filter((a) => a.providerId === provider.id).length === 1;
  const connected = provider.access === 'api_key' || works(provider) || provider.state === 'unreachable';
  const pick = (model: string | null) => patch.mutate({ id: agent.id, ...withModel(agent, provider, model, agents) });

  return (
    <Row
      // The margins leave room for the focus rings, and on the right for the button that removes the line.
      className="-mx-1.5 px-1.5 min-[940px]:-mr-9 min-[940px]:pr-9"
    >
      <div className="relative grid grid-cols-[20px_minmax(0,1fr)_auto_30px] items-center gap-x-2.5 border-t border-line py-2.5 min-[940px]:grid-cols-[20px_minmax(0,1fr)_330px_30px]">
        <Mark vendor={agent.vendor} size={20} className={agent.enabled ? undefined : 'grayscale'} />
        <h2 className={cn('truncate font-[600]', !agent.enabled && 'text-faint')}>{agent.name}</h2>
        <div className="-ml-2.5 flex flex-wrap max-[940px]:col-span-full max-[940px]:col-start-2 max-[940px]:row-start-3 min-[940px]:ml-0">
          <ModelPicker agent={agent} provider={provider} onPick={pick} open={choosing} onOpenChange={setChoosing} />
          <EffortPicker agent={agent} provider={provider} onPick={(effort) => patch.mutate({ id: agent.id, effort })} />
        </div>
        <Switch
          className="max-[940px]:col-start-4 max-[940px]:row-start-1"
          label={t('turnOn', { name: agent.name })}
          checked={agent.enabled}
          onCheckedChange={(enabled) => patch.mutate({ id: agent.id, enabled })}
        />
        <IconButton
          label={t('removeNamed', { name: agent.name })}
          className="focus-visible:z-10 max-[940px]:relative max-[940px]:col-start-3 max-[940px]:row-start-1 min-[940px]:absolute min-[940px]:top-2.5 min-[940px]:-right-9"
          onClick={() => setRemoving(true)}
        >
          <TrashIcon size={16} weight="fill" />
        </IconButton>
        <div className="col-span-3 col-start-2 row-start-2 text-[13px]">
          {agent.enabled ? (
            <State agent={agent} provider={provider} onChoose={() => setChoosing(true)} onSignIn={onSignIn} />
          ) : (
            <p className="text-soft">{t('state.off')}</p>
          )}
          {connected && (
            <div className="mt-1 -ml-2.5 flex flex-wrap">
              {/* What does not answer has its own button to look again. */}
              {(provider.state === 'ok' || !agent.enabled) && <Reload provider={provider} />}
              <Disconnect provider={provider} agents={agents} />
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('removeTitle', { name: agent.name })}
        text={[
          t('removeText'),
          lastOfKey && t(provider.baseUrl ? 'removeServerText' : 'removeKeyText', { key: provider.label }),
        ]
          .filter(Boolean)
          .join(' ')}
        action={t('remove')}
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(agent.id, {
            onSuccess: () => lastOfKey && forget.mutate(provider.id),
            onSettled: () => setRemoving(false),
          })
        }
      />
    </Row>
  );
}

/** Two lists on each line, that nobody has to touch: no frame. */
const PLACE = 'max-w-full min-[940px]:w-[165px]';

function ModelPicker({
  agent: { name, model },
  provider,
  onPick,
  open,
  onOpenChange,
}: {
  agent: Agent;
  provider: Provider;
  onPick: (model: string | null) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT('settings');
  const usual = provider.defaultModel;
  const listed = modelGroups(provider.models).map(({ company, models }) => ({
    title: company === '' ? undefined : (company ?? t('older')),
    options: models.map((m) => ({
      value: m.id,
      label: m.name,
      detail: m.id === usual ? t('recommended') : undefined,
    })),
  }));
  // A tool knows its own model, even when it does not say which. A model typed by hand is not in the list either.
  const first = [
    ...(!modelOf(provider, null) && provider.access !== 'api_key'
      ? [{ value: usual ?? '', label: usual ?? t('defaultModel') }]
      : []),
    ...(model && !modelOf(provider, model) ? [{ value: model, label: model }] : []),
  ];
  return (
    <div className={PLACE}>
      <Picker
        quiet
        label={t('modelOf', { name })}
        value={model ?? usual ?? (provider.access === 'api_key' ? null : '')}
        empty={t('chooseModel')}
        groups={first.length ? [{ options: first }, ...listed] : listed}
        // The recommended model is `null`: when its company recommends another one, it follows.
        onPick={(id) => onPick(id === (usual ?? '') ? null : id)}
        // Companies ship models before the lists know them.
        custom={(typed) => t('useTyped', { model: typed })}
        open={open}
        onOpenChange={onOpenChange}
      />
    </div>
  );
}

/** A tool can name a level that we do not know: it is shown as it is. */
function useLevel() {
  const t = useT('settings');
  return (id: string) => (t.has(`level.${id as 'low'}`) ? t(`level.${id as 'low'}`) : id);
}

/** Nothing when the tool or the API lists no level for this model. */
function EffortPicker({
  agent: { name, model, effort },
  provider,
  onPick,
}: {
  agent: Agent;
  provider: Provider;
  onPick: (effort: string | null) => void;
}) {
  const t = useT('settings');
  const level = useLevel();
  const { efforts, defaultEffort } = modelOf(provider, model) ?? { efforts: [], defaultEffort: null };
  if (!efforts.length) return null;
  return (
    <div className={PLACE}>
      <Picker
        quiet
        label={t('effortOf', { name })}
        value={effort ?? defaultEffort ?? ''}
        groups={[
          {
            options: [
              ...(defaultEffort ? [] : [{ value: '', label: t('defaultLevel') }]),
              ...efforts.map((e) => ({
                value: e,
                label: level(e),
                detail: e === defaultEffort ? t('recommendedLevel') : undefined,
              })),
            ],
          },
        ]}
        onPick={(id) => onPick(id === (defaultEffort ?? '') ? null : id)}
      />
    </div>
  );
}

/** Whether this model can take part, in plain words. When it cannot: why, and the one thing that repairs it. */
function State({
  agent,
  provider,
  onChoose,
  onSignIn,
}: {
  agent: Agent;
  provider: Provider;
  onChoose: () => void;
  onSignIn: () => void;
}) {
  const t = useT('settings');
  const trouble = useTrouble();
  const [replacing, setReplacing] = useState(false);
  const { state, access, label, limits, baseUrl } = provider;

  if (state === 'unchecked') return <p className="text-soft">{t('state.unchecked')}</p>;
  if (state === 'ok') {
    if (agent.unavailable?.code === 'agent_no_model')
      return (
        <Problem text={t(provider.models.length ? 'state.noModel' : 'state.noList')}>
          <Button onClick={onChoose}>{t('chooseModel')}</Button>
        </Problem>
      );
    const limit = tightest(limits);
    return (
      <p className="text-soft">
        <span role="status">
          {access === 'api_key'
            ? t('state.key', { key: baseUrl ?? label, own: baseUrl ? 'yes' : 'no' })
            : t('state.plan', { plan: planName(provider) })}{' '}
          {limit && t('used', { used: limit.usedPercent / 100, ...windowOf(limit.windowMinutes) })}
        </span>
      </p>
    );
  }
  if (state === 'signed_out' && access === 'subscription')
    return (
      <Problem text={trouble(provider)}>
        <Button onClick={onSignIn}>{t('signIn')}</Button>
      </Problem>
    );
  if (state === 'signed_out')
    return (
      <Problem text={trouble(provider)}>
        <Button onClick={() => setReplacing(true)}>{t('replaceKey')}</Button>
        <Dialog open={replacing} onOpenChange={setReplacing} title={t('replaceKey')}>
          <KeyForm provider={provider} onSaved={() => setReplacing(false)} />
        </Dialog>
      </Problem>
    );
  const missing = state === 'missing';
  return (
    <Problem text={`${trouble(provider)} ${missing ? t('terminal') : ''}`} long={missing}>
      <Repair provider={provider} />
    </Problem>
  );
}

const Problem = ({ text, long, children }: { text: string; long?: boolean; children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-2 pb-1">
    <p role="status" className={long ? 'basis-full' : 'flex-1 basis-44'}>
      {text}
    </p>
    {children}
  </div>
);
