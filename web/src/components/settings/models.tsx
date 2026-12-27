import { PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { type ComponentProps, type ReactNode, useRef, useState } from 'react';
import { Button, Field, IconButton, Input, Select, Switch } from '@/components/ui/controls';
import { Mark, Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Dialog } from '@/components/ui/overlay';
import { useAgents, useDeleteAgent, useDeleteProvider, usePatchAgent, useProviders } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useDates, useT } from '@/lib/i18n';
import type { Agent, Provider } from '@/lib/types';
import { AddModel, KeyForm } from './add';
import { Repair } from './command';
import { backAt, modelGroups, modelOf, tightest, windowOf, withModel } from './rules';

/** Who debates: each model, on or off, and what keeps it from answering. */
export function Models() {
  const t = useT('settings');
  const { data: everyone } = useAgents();
  const { data: providers } = useProviders();
  const [adding, setAdding] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  if (!everyone || !providers) return <Loading />;

  const agents = everyone.filter((a) => !a.deleted);
  const ready = agents.filter((a) => a.available).length;
  // On a first start, the server looks at the tools of this computer, then adds a model for each plan that answers.
  const looking = !everyone.length && (!providers.length || providers.some((p) => p.state === 'unchecked'));
  return (
    <section>
      <h1 className="text-[34px] leading-[1.2] font-semibold tracking-[-0.022em] text-balance max-md:text-[27px]">
        {looking ? t('looking') : t('takePart', { count: ready })}
      </h1>
      {!looking && ready < 2 && <p className="mt-2.5 text-pretty text-soft">{t(agents.length ? 'needTwo' : 'none')}</p>}
      {looking ? (
        <Lines />
      ) : (
        <ul className="mt-6">
          {/* The button that removed a model leaves with it: the focus goes to the one that adds another. */}
          <AnimatePresence
            initial={false}
            onExitComplete={() => document.activeElement === document.body && add.current?.focus()}
          >
            {agents.map((a) => {
              const provider = providers.find((p) => p.id === a.providerId);
              return provider && <Row key={a.id} agent={a} provider={provider} agents={agents} />;
            })}
          </AnimatePresence>
        </ul>
      )}
      <Button
        ref={add}
        variant={agents.length || looking ? 'secondary' : 'primary'}
        className="mt-4"
        onClick={() => setAdding(true)}
      >
        <PlusIcon size={16} weight="bold" />
        {t('add')}
      </Button>
      <AddModel open={adding} onOpenChange={setAdding} providers={providers} agents={agents} />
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
      <div key={i} className="grid grid-cols-[24px_1fr] gap-x-3 border-t border-line py-3">
        <Skeleton className="my-2.5 size-6" />
        <Skeleton className="my-3 w-24" />
        <Skeleton className="col-start-2 my-[3px] h-4 w-72 max-w-full" />
      </div>
    ))}
  </div>
);

const CLOSED = { height: 0, opacity: 0 };

function Row({ agent, provider, agents }: { agent: Agent; provider: Provider; agents: Agent[] }) {
  const t = useT('settings');
  const patch = usePatchAgent();
  const remove = useDeleteAgent();
  const forget = useDeleteProvider();
  const [removing, setRemoving] = useState(false);
  const [typing, setTyping] = useState(false);
  // A key that no model uses any more is not kept.
  const lastOfKey = provider.access === 'api_key' && agents.filter((a) => a.providerId === provider.id).length === 1;
  const pick = (model: string | null) =>
    patch.mutate({ id: agent.id, ...withModel(agent, provider, model, agents) }, { onSuccess: () => setTyping(false) });

  return (
    <motion.li
      initial={CLOSED}
      animate={{ height: 'auto', opacity: 1 }}
      exit={CLOSED}
      transition={{ duration: 0.2 }}
      // The margins leave room for the focus rings, and on the right for the button that removes the line.
      className="group -mx-1.5 overflow-hidden px-1.5 min-[940px]:-mr-12 min-[940px]:pr-12"
    >
      <div className="relative grid grid-cols-[24px_minmax(0,1fr)_auto_40px] items-center gap-x-3 border-t border-line py-3 min-[940px]:grid-cols-[24px_minmax(0,1fr)_432px_40px]">
        <Mark vendor={agent.vendor} size={24} className={agent.enabled ? undefined : 'grayscale'} />
        <h2 className={cn('truncate text-[17px] font-[550]', !agent.enabled && 'text-faint')}>{agent.name}</h2>
        <div className="-ml-3 flex flex-wrap max-[940px]:col-span-full max-[940px]:col-start-2 max-[940px]:row-start-3 min-[940px]:ml-0">
          <ModelSelect agent={agent} provider={provider} onPick={pick} onOther={() => setTyping(true)} />
          <EffortSelect agent={agent} provider={provider} onPick={(effort) => patch.mutate({ id: agent.id, effort })} />
        </div>
        <Switch
          className="max-[940px]:col-start-4 max-[940px]:row-start-1"
          label={t('turnOn', { name: agent.name })}
          checked={agent.enabled}
          onCheckedChange={(enabled) => patch.mutate({ id: agent.id, enabled })}
        />
        <IconButton
          label={t('removeNamed', { name: agent.name })}
          className="focus-visible:z-10 max-[940px]:relative max-[940px]:col-start-3 max-[940px]:row-start-1 min-[940px]:absolute min-[940px]:top-3 min-[940px]:-right-12 min-[940px]:opacity-0 min-[940px]:group-hover:opacity-100 min-[940px]:focus-visible:opacity-100"
          onClick={() => setRemoving(true)}
        >
          <TrashIcon size={18} weight="fill" />
        </IconButton>
        <div className="col-span-3 col-start-2 row-start-2 text-[15px]">
          {agent.enabled ? (
            <State agent={agent} provider={provider} onType={() => setTyping(true)} />
          ) : (
            <p className="text-soft">{t('state.off')}</p>
          )}
        </div>
      </div>
      <TypeModel open={typing} onOpenChange={setTyping} provider={provider} saving={patch.isPending} onPick={pick} />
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
    </motion.li>
  );
}

/** A list as wide as its choice, without a border: there are two on each line, and nobody has to touch them. */
const QuietSelect = (p: ComponentProps<typeof Select>) => (
  <div className="max-w-full min-[940px]:w-54">
    <Select
      {...p}
      className="max-w-full [&>select]:field-sizing-content [&>select]:border-transparent [&>select]:pr-8 [&>select]:hover:bg-hover"
    />
  </div>
);

/** Stands for the model that is typed by hand. No model can have this id. */
const OTHER = '?';

function ModelSelect({
  agent: { name, model },
  provider,
  onPick,
  onOther,
}: {
  agent: Agent;
  provider: Provider;
  onPick: (model: string | null) => void;
  onOther: () => void;
}) {
  const t = useT('settings');
  const usual = provider.defaultModel;
  return (
    <QuietSelect
      aria-label={t('modelOf', { name })}
      // The recommended model is `null`: when its company recommends another one, it follows.
      value={model === usual ? '' : (model ?? '')}
      onChange={(e) => (e.target.value === OTHER ? onOther() : onPick(e.target.value || null))}
    >
      {!modelOf(provider, null) && (
        // A tool knows its own model. An API that lists none has to be told one.
        <option value="" disabled={provider.access === 'api_key'}>
          {usual ?? t(provider.access === 'api_key' ? 'chooseModel' : 'defaultModel')}
        </option>
      )}
      {model && !modelOf(provider, model) && <option value={model}>{model}</option>}
      {modelGroups(provider.models).map(({ company, models }) => {
        const options = models.map((m) => (
          <option key={m.id} value={m.id === usual ? '' : m.id}>
            {m.name}
          </option>
        ));
        if (company === '') return options;
        return (
          <optgroup key={company} label={company ?? t('older')}>
            {options}
          </optgroup>
        );
      })}
      <option value={OTHER}>{t('otherModel')}</option>
    </QuietSelect>
  );
}

/** Nothing when the tool or the API lists no level for this model. */
function EffortSelect({
  agent: { name, model, effort },
  provider,
  onPick,
}: {
  agent: Agent;
  provider: Provider;
  onPick: (effort: string | null) => void;
}) {
  const t = useT('settings');
  const { efforts, defaultEffort } = modelOf(provider, model) ?? { efforts: [], defaultEffort: null };
  if (!efforts.length) return null;
  // A tool can name a level that we do not know: it is shown as it is.
  const level = (id: string) => (t.has(`level.${id as 'low'}`) ? t(`level.${id as 'low'}`) : id);
  return (
    <QuietSelect
      aria-label={t('effortOf', { name })}
      value={effort === defaultEffort ? '' : (effort ?? '')}
      onChange={(e) => onPick(e.target.value || null)}
    >
      {!defaultEffort && <option value="">{t('defaultLevel')}</option>}
      {efforts.map((e) => (
        <option key={e} value={e === defaultEffort ? '' : e}>
          {level(e)}
        </option>
      ))}
    </QuietSelect>
  );
}

/** Whether this model can take part, in plain words. When it cannot: why, and the one thing that repairs it. */
function State({ agent, provider, onType }: { agent: Agent; provider: Provider; onType: () => void }) {
  const t = useT('settings');
  const dates = useDates();
  const [replacing, setReplacing] = useState(false);
  const { state, access, label, plan, limits, baseUrl } = provider;

  if (state === 'unchecked') return <p className="text-soft">{t('state.unchecked')}</p>;
  if (state === 'ok') {
    if (agent.unavailable?.code === 'agent_no_model')
      return (
        <Problem text={t(provider.models.length ? 'state.noModel' : 'state.noList')}>
          <Button onClick={onType}>{t('typeModel')}</Button>
        </Problem>
      );
    const limit = tightest(limits);
    return (
      <p role="status" className="text-soft">
        {access === 'api_key'
          ? t('state.key', { key: baseUrl ?? label, own: baseUrl ? 'yes' : 'no' })
          : t('state.plan', { plan: plan ?? 'none' })}{' '}
        {limit && t('used', { used: limit.usedPercent / 100, ...windowOf(limit.windowMinutes) })}
      </p>
    );
  }
  if (state === 'signed_out' && access === 'api_key')
    return (
      <Problem
        text={
          provider.keyHint ? t('state.keyRefused', { key: label, own: baseUrl ? 'yes' : 'no' }) : t('state.keyNeeded')
        }
      >
        <Button onClick={() => setReplacing(true)}>{t('replaceKey')}</Button>
        <Dialog open={replacing} onOpenChange={setReplacing} title={t('replaceKey')}>
          <KeyForm provider={provider} onSaved={() => setReplacing(false)} />
        </Dialog>
      </Problem>
    );

  const now = Date.now();
  const back = backAt(limits, now);
  const today = back && new Date(back).toDateString() === new Date(now).toDateString();
  const text = {
    limited: !back
      ? t('state.limited')
      : today
        ? t('state.limitedToday', { time: dates.time(back) })
        : t('state.limitedUntil', { date: dates.date(back) }),
    signed_out: `${t('state.signedOut', { tool: label })} ${t('terminal')}`,
    missing: `${t('state.missing', { tool: label })} ${t('terminal')}`,
    unreachable: noteText(provider.detail ?? { code: 'agent_unreachable', params: {} }),
  }[state];
  return (
    <Problem text={text} long={state === 'signed_out' || state === 'missing'}>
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

/** Any model by its exact id: companies ship them before the lists know them. The list is searched while typing. */
function TypeModel({
  open,
  onOpenChange,
  provider,
  saving,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: Provider;
  saving: boolean;
  onPick: (model: string) => void;
}) {
  const t = useT('settings');
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('typeModel')}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!saving) onPick(String(new FormData(e.currentTarget).get('model')).trim());
        }}
      >
        <Field label={t('modelId')} hint={t('modelIdHint')}>
          {(control) => (
            <>
              <Input
                {...control}
                name="model"
                required
                list={`${control.id}-list`}
                className="[&::-webkit-calendar-picker-indicator]:hidden!"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
              <datalist id={`${control.id}-list`}>
                {provider.models.map((m) => (
                  <option key={m.id} value={m.id} label={m.name} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Button type="submit" variant="primary" loading={saving}>
          {t('useModel')}
        </Button>
      </form>
    </Dialog>
  );
}
