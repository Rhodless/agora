'use client';

import { CaretDownIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type ComponentProps, type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { Combo } from '@/components/problems/combo';
import { Button, Field, HIT, Input, Switch } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { Menu, MenuItem, Popover } from '@/components/ui/overlay';
import { keys, useAgents, useCheckAgent, useMe, useModels, usePatchAgent } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { agoInSentence, effortLabel } from '@/lib/labels';
import { type Agent, type AgentId, MODEL_ID, type ModelOption } from '@/lib/types';
import { AutoField, LoadError, PageHead, ReadOnlyNote, Row, SaveMark, useSave } from './parts';

const DEFAULT_MODEL = 'Par défaut du CLI';
const EXACT: Record<AgentId, string> = { claude: 'claude-opus-5-6', codex: 'gpt-6.2-sol', muse: 'muse-spark-1.3', gemini: 'gemini-helium-high' };
const TIMEOUTS = [60, 120, 180, 300, 600, 900];
const duration = (s: number) => (s % 60 ? `${s} s` : `${s / 60} min`);

/** Vérification en cours (depuis quand) ou dernier résultat obtenu sur cette page, avec le réglage essayé. */
type Check = { since: number } | { ok: boolean; ms: number; text: string; tried: string };
const setup = (a: Agent) => `${a.model} ${a.effort}`;
const FIELDS = 'mt-3 grid gap-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,200px)_auto] @lg:items-end @lg:pl-11';

export function AgentsSettings() {
  const me = useMe();
  const agents = useAgents();
  const models = useModels();
  const checkAgent = useCheckAgent();
  const [checks, setChecks] = useState<Partial<Record<AgentId, Check>>>({});
  const admin = me.data?.role === 'admin';
  const ready = agents.data && me.data;
  const error = agents.error ?? me.error;
  const busy = Object.values(checks).some((c) => 'since' in c);

  const check = async (agent: Agent) => {
    const { id } = agent;
    setChecks((c) => ({ ...c, [id]: { since: Date.now() } }));
    // Un échec de la requête elle-même est déjà dit par un toast : la ligne reprend son dernier état connu.
    const result = await checkAgent.mutateAsync(id).catch(() => undefined);
    setChecks(({ [id]: _, ...rest }) => (result ? { ...rest, [id]: { ...result, tried: setup(agent) } } : rest));
  };
  const checkAll = () => {
    for (const a of agents.data ?? []) if (!checks[a.id] || !('since' in checks[a.id]!)) void check(a);
  };

  return (
    <>
      <PageHead title="Agents" action={admin && <Button loading={busy} disabled={!ready} onClick={checkAll}>Tout vérifier</Button>}>
        Chaque agent répond avec l’abonnement connecté sur la machine qui héberge Agora. Vérifier lui envoie une courte question.
      </PageHead>
      {me.data && !admin && <ReadOnlyNote>Vous consultez ces réglages. Seul un administrateur peut les modifier.</ReadOnlyNote>}
      {models.error && (
        <p className="mb-4 flex items-center gap-3 text-sm text-red">
          La liste des modèles ne se charge pas. {models.error.message}
          <Button size="sm" loading={models.isFetching} onClick={() => void models.refetch()}>Réessayer</Button>
        </p>
      )}
      {ready ? (
        <ul className="border-t border-line">
          {agents.data.map((a) => (
            <AgentRow key={a.id} agent={a} models={models.isPending ? undefined : (models.data?.[a.id] ?? [])} admin={admin} check={checks[a.id]} onCheck={() => void check(a)} />
          ))}
        </ul>
      ) : error ? (
        <LoadError error={error} retry={() => void Promise.all([agents.refetch(), me.refetch()])} busy={agents.isFetching || me.isFetching} />
      ) : (
        <div className="border-t border-line" aria-busy>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="border-b border-line py-4">
              <div className="flex items-center gap-3">
                <Skeleton className="size-8 shrink-0" />
                <div className="flex-1 space-y-1.5 py-[1.5px]">
                  <Skeleton className="w-20" />
                  <Skeleton className="h-3.5 w-52 max-w-full" />
                  <Skeleton className="h-3.5 w-36" />
                </div>
                <Skeleton className="h-7 w-16.5" />
                <Skeleton className="h-[18px] w-[30px] rounded-full" />
              </div>
              <div className={FIELDS}>
                {['w-14', 'w-16'].map((w) => (
                  <div key={w}>
                    <Skeleton className={cn('mt-[3px] mb-[6.5px] h-3.5', w)} />
                    <Skeleton className="h-8 w-full pointer-coarse:h-10" />
                  </div>
                ))}
                <Skeleton className="h-8 w-28 pointer-coarse:h-10" />
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

type AgentPatch = Partial<Pick<Agent, 'enabled' | 'model' | 'effort' | 'timeoutS' | 'instructions'>>;

function useAgentField(agent: Agent) {
  const qc = useQueryClient();
  const patch = usePatchAgent();
  const { state, run } = useSave();
  const save = async (v: AgentPatch) => {
    // Un autre modèle ou une autre réflexion n'ont pas encore été essayés : le serveur oublie aussi la dernière vérification.
    const next: Partial<Agent> = v.model === undefined && v.effort === undefined ? v : { ...v, lastCheckAt: null, lastCheckOk: null, lastCheckError: null };
    const before = Object.fromEntries(Object.keys(next).map((k) => [k, agent[k as keyof Agent]])) as Partial<Agent>;
    const write = (p: Partial<Agent>) => qc.setQueryData<Agent[]>(keys.agents, (l) => l?.map((a) => (a.id === agent.id ? { ...a, ...p } : a)));
    // Une relecture déjà partie rapporterait l'ancienne valeur par-dessus la nouvelle.
    await qc.cancelQueries({ queryKey: keys.agents });
    return run(() => write(next), () => write(before), () => patch.mutateAsync({ id: agent.id, ...v }));
  };
  return { state, save };
}

function AgentRow({ agent, models, admin, check, onCheck }: {
  agent: Agent;
  /** Absent tant que le catalogue charge. */
  models: ModelOption[] | undefined;
  admin: boolean;
  check?: Check;
  onCheck: () => void;
}) {
  const [open, setOpen] = useState(false);
  /** Dit que le changement de modèle a aussi changé la réflexion, jusqu'au prochain choix. */
  const [note, setNote] = useState('');
  const panel = useId();
  const { state, save } = useAgentField(agent);
  const running = !!check && 'since' in check;
  const model = models?.find((m) => m.id === agent.model);
  const modelName = model?.name ?? (agent.model || DEFAULT_MODEL);
  const usual = model?.defaultEffort;
  const effortName = !agent.effort && usual ? `Par défaut (${effortLabel(usual).toLowerCase()})` : effortLabel(agent.effort);

  const pickModel = async (id: string) => {
    if (id === agent.model) return;
    setNote('');
    const next = models?.find((m) => m.id === id);
    const lost = !!agent.effort && !(next?.efforts ?? agent.efforts).includes(agent.effort);
    if ((await save(lost ? { model: id, effort: '' } : { model: id })) && lost)
      setNote(`${next?.name ?? id} n’accepte pas la réflexion « ${effortLabel(agent.effort)} ». Elle revient à « Par défaut ».`);
  };

  return (
    <li className="border-b border-line py-4">
      <div className="flex items-center gap-3">
        <ActorAvatar kind="agent" id={agent.id} size={32} />
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-sm font-[550]">{agent.name}<SaveMark state={state} /></h2>
          <p className="truncate text-[13px] text-soft">{agent.vendor}</p>
          <CheckStatus agent={agent} admin={admin} check={check} />
        </div>
        {admin ? (
          <>
            <Button size="sm" variant={!agent.lastCheckAt && agent.enabled ? 'primary' : 'secondary'} loading={running} onClick={onCheck} aria-label={`Vérifier ${agent.name}`}>Vérifier</Button>
            <Switch label={`${agent.name} actif`} checked={agent.enabled} onCheckedChange={(on) => void save({ enabled: on })} />
          </>
        ) : (
          <span className="text-sm text-soft">{agent.enabled ? 'Actif' : 'Inactif'}</span>
        )}
      </div>
      <div className={FIELDS}>
        <Labelled label="Modèle">
          {admin ? (
            <ModelPicker agent={agent} models={models} name={modelName} onPick={(id) => void pickModel(id)} />
          ) : (
            <Value ready={!!models}>{modelName}</Value>
          )}
        </Labelled>
        <Labelled label="Réflexion">
          {admin ? (
            <Menu align="start" className="w-(--radix-dropdown-menu-trigger-width)" trigger={<Select label={`Réflexion de ${agent.name}`} ready={!!models}>{effortName}</Select>}>
              {['', ...(model?.efforts ?? agent.efforts)].map((e) => (
                <MenuItem key={e} checked={e === agent.effort} hint={!e && usual ? effortLabel(usual) : undefined} onSelect={() => (setNote(''), e !== agent.effort && void save({ effort: e }))}>{effortLabel(e)}</MenuItem>
              ))}
            </Menu>
          ) : (
            <Value ready={!!models}>{effortName}</Value>
          )}
        </Labelled>
        <Button variant="ghost" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)} className="-ml-2 justify-self-start px-2 font-[400] @lg:ml-0 text-soft pointer-coarse:h-10">
          Délai et rôle
          <CaretDownIcon size={12} weight="bold" className={cn('text-faint transition-transform duration-200 ease-out', open && 'rotate-180')} />
        </Button>
      </div>
      <p role="status" className={cn('text-[13px] text-soft @lg:pl-11', note && 'mt-2')}>{note}</p>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panel}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 0.8, 0.24, 1] }}
            // 4 px de marge de chaque côté : le halo de focus des champs n'est pas coupé.
            className="-mx-1 -mb-4 overflow-hidden px-1"
          >
            <div className="mt-4 border-t border-line @lg:ml-11">
              <AgentFields agent={agent} admin={admin} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

const Labelled = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <p className="mb-1 text-[13px] text-soft">{label}</p>
    {children}
  </div>
);

/** Réglage en lecture seule, à la place exacte du sélecteur. */
const Value = ({ ready, children }: { ready: boolean; children: ReactNode }) =>
  ready ? <p className="flex items-center text-sm break-all @lg:min-h-8">{children}</p> : <Skeleton className="my-0.5 w-28 @lg:my-2" />;

/** Déclencheur d'une liste de choix : un champ qui montre sa valeur. Le nom lu comprend la valeur. */
const Select = ({ label, ready, className, children, ...p }: ComponentProps<'button'> & { label: string; ready: boolean }) => (
  <button
    type="button"
    disabled={!ready}
    aria-busy={!ready || undefined}
    aria-label={ready ? `${label} : ${children}` : `${label}, chargement`}
    className={cn(
      HIT,
      'flex h-8 w-full items-center justify-between gap-2 rounded-md bg-paper pr-2.5 pl-3 text-left text-sm shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-colors duration-100 hover:bg-hover data-[state=open]:bg-hover pointer-coarse:h-10',
      className,
    )}
    {...p}
  >
    {ready ? <span className="min-w-0 truncate">{children}</span> : <Skeleton className="w-28" />}
    <CaretDownIcon size={12} weight="bold" className="shrink-0 text-faint" />
  </button>
);

function ModelPicker({ agent, models, name, onPick }: { agent: Agent; models: ModelOption[] | undefined; name: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  /** Saisie d'un identifiant exact, à la place de la liste. */
  const [exact, setExact] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pick = (id: string) => {
    setOpen(false);
    onPick(id);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = exact!.trim();
    if (!id) return setError('Indiquez un identifiant.');
    if (!MODEL_ID.test(id)) return setError('Lettres, chiffres et . _ : / - seulement, 80 caractères au plus.');
    pick(id);
  };
  const rows = [
    { id: '', name: DEFAULT_MODEL, description: 'Celui que le CLI choisit de lui-même.' },
    ...(agent.model && !models?.some((m) => m.id === agent.model) ? [{ id: agent.model, name: agent.model, description: 'Identifiant saisi à la main.' }] : []),
    ...(models ?? []),
  ];
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setExact(null);
      }}
      className="w-(--radix-popover-trigger-width) min-w-72"
      trigger={<Select label={`Modèle de ${agent.name}`} ready={!!models}>{name}</Select>}
    >
      {exact === null ? (
        <Combo
          placeholder={`Chercher un modèle de ${agent.name}`}
          search={!!models && models.length > 6}
          start={Math.max(0, rows.findIndex((m) => m.id === agent.model))}
          options={rows.map((m) => ({
            id: m.id,
            label: [m.name, m.id !== m.name && m.id, m.description].filter(Boolean).join(', '),
            checked: m.id === agent.model,
            node: (
              <span className="min-w-0 py-0.5">
                <span className="block truncate">{m.name}</span>
                <span className="block truncate text-[13px] text-soft">{m.description || m.id}</span>
              </span>
            ),
          }))}
          onPick={pick}
          last={{ label: 'Autre modèle…', onPick: (text) => (setExact(text), setError(null)) }}
        />
      ) : (
        <form onSubmit={submit} className="p-2">
          <Field label="Identifiant exact du modèle" error={error} hint={agent.id === 'gemini' ? 'Réflexion comprise, tel que « agy models » l’écrit.' : 'Tel que le CLI l’attend. « Vérifier » dira s’il répond.'}>
            <Input autoFocus value={exact} onChange={(e) => (setExact(e.target.value), setError(null))} placeholder={`Ex. ${EXACT[agent.id]}`} aria-invalid={!!error || undefined} spellCheck={false} autoCapitalize="none" autoComplete="off" />
          </Field>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setExact(null)}>Revenir à la liste</Button>
            <Button type="submit" variant="primary">Utiliser</Button>
          </div>
        </form>
      )}
    </Popover>
  );
}

function CheckStatus({ agent, admin, check }: { agent: Agent; admin: boolean; check?: Check }) {
  const [now, setNow] = useState(() => Date.now());
  const since = check && 'since' in check ? check.since : null;
  // Chaque seconde pendant l'attente, sinon chaque minute pour garder « il y a 3 min » juste.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), since ? 1000 : 30_000);
    return () => clearInterval(t);
  }, [since]);

  if (since) return <span className="block text-[13px] text-soft">Vérification en cours, {Math.max(0, Math.floor((now - since) / 1000))} s</span>;
  if (check && 'ok' in check && check.tried === setup(agent)) {
    const time = `${(check.ms / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s`;
    return (
      <span role="status" className={cn('line-clamp-3 text-[13px] break-words', check.ok ? 'text-green' : 'text-red')}>
        {check.ok ? `Répond en ${time} : « ${check.text.trim()} »` : `Ne répond pas (${time}) : ${check.text.trim()}`}
      </span>
    );
  }
  if (!agent.lastCheckAt) return <span className={cn('block text-[13px]', admin ? 'text-ink' : 'text-soft')}>{admin ? 'À vérifier avec ce modèle' : 'Pas encore vérifié avec ce modèle'}</span>;
  const ago = agoInSentence(agent.lastCheckAt, Math.max(now, agent.lastCheckAt));
  return agent.lastCheckOk ? (
    <span className="block text-[13px] text-green">Répond, vérifié {ago}</span>
  ) : (
    <span className="line-clamp-3 text-[13px] break-words text-red">{agent.lastCheckError || 'La dernière vérification a échoué.'}</span>
  );
}

function AgentFields({ agent, admin }: { agent: Agent; admin: boolean }) {
  const timeout = useAgentField(agent);
  const role = useAgentField(agent);
  const times = [...new Set([...TIMEOUTS, agent.timeoutS])].sort((a, b) => a - b);

  if (!admin) {
    return (
      <>
        <Row label="Délai maximal"><p className="text-sm text-soft">{duration(agent.timeoutS)}</p></Row>
        <Row label="Son rôle dans les débats" stack><p className="text-sm whitespace-pre-wrap text-soft">{agent.instructions || 'Aucune consigne propre.'}</p></Row>
      </>
    );
  }
  return (
    <>
      <Row label="Délai maximal" hint="Passé ce délai, la réponse est abandonnée et le débat continue sans elle." mark={<SaveMark state={timeout.state} />}>
        <Choice label={`Délai maximal de ${agent.name}`} value={agent.timeoutS} options={times} format={duration} onChange={(v) => void timeout.save({ timeoutS: v })} />
      </Row>
      <Row label="Son rôle dans les débats" hint="Une consigne pour lui seul, ajoutée au contexte commun." mark={<SaveMark state={role.state} />} stack>
        <AutoField multiline aria-label={`Rôle de ${agent.name} dans les débats`} placeholder="Ex. Vous défendez la version la plus simple." maxLength={4000} value={agent.instructions} onSave={(v) => role.save({ instructions: v })} />
      </Row>
    </>
  );
}

function Choice<T extends string | number>({ label, value, options, format, onChange }: { label: string; value: T; options: T[]; format: (v: T) => string; onChange: (v: T) => void }) {
  return (
    <Menu
      align="end"
      trigger={
        <Button aria-label={`${label} : ${format(value)}`} className="font-[400]">
          {format(value)}
          <CaretDownIcon size={12} weight="bold" className="text-faint" />
        </Button>
      }
    >
      {options.map((o) => <MenuItem key={o} checked={o === value} onSelect={() => o !== value && onChange(o)}>{format(o)}</MenuItem>)}
    </Menu>
  );
}
