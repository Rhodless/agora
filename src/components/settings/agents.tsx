'use client';

import { CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useId, useState } from 'react';
import { Button, IconButton, Switch } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/overlay';
import { keys, useAgents, useCheckAgent, useMe, usePatchAgent } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { formatAgo } from '@/lib/labels';
import type { Agent, AgentId } from '@/lib/types';
import { AutoField, LoadError, PageHead, ReadOnlyNote, Row, SaveMark, useSave } from './parts';

const MODELS: Record<AgentId, string[]> = {
  claude: ['opus', 'sonnet', 'haiku', 'fable'],
  codex: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-luna'],
  muse: ['muse-spark-1.2', 'muse-spark-1.1'],
  gemini: ['gemini-helium-high', 'gemini-helium-medium', 'gemini-helium-low', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-low'],
};
const DEFAULT_MODEL = 'Modèle par défaut du CLI';
const EFFORT: Record<string, string> = {
  none: 'Aucun', minimal: 'Minimal', low: 'Faible', medium: 'Moyen', high: 'Élevé', xhigh: 'Très élevé', max: 'Maximal', ultra: 'Ultra',
};
const effortLabel = (e: string) => (e ? (EFFORT[e] ?? e) : 'Par défaut');
const TIMEOUTS = [60, 120, 180, 300, 600, 900];
const duration = (s: number) => (s % 60 ? `${s} s` : `${s / 60} min`);

/** Vérification en cours (depuis quand) ou dernier résultat obtenu sur cette page. */
type Check = { since: number } | { ok: boolean; ms: number; text: string };

export function AgentsSettings() {
  const me = useMe();
  const agents = useAgents();
  const checkAgent = useCheckAgent();
  const [checks, setChecks] = useState<Partial<Record<AgentId, Check>>>({});
  const admin = me.data?.role === 'admin';
  const ready = agents.data && me.data;
  const error = agents.error ?? me.error;
  const busy = Object.values(checks).some((c) => 'since' in c);

  const check = async (id: AgentId) => {
    setChecks((c) => ({ ...c, [id]: { since: Date.now() } }));
    // Un échec de la requête elle-même est déjà dit par un toast : la ligne reprend son dernier état connu.
    const result = await checkAgent.mutateAsync(id).catch(() => undefined);
    setChecks(({ [id]: _, ...rest }) => (result ? { ...rest, [id]: result } : rest));
  };
  const checkAll = () => {
    for (const a of agents.data ?? []) if (!checks[a.id] || !('since' in checks[a.id]!)) void check(a.id);
  };

  return (
    <>
      <PageHead title="Agents" action={admin && <Button loading={busy} disabled={!ready} onClick={checkAll}>Tout vérifier</Button>}>
        Chaque agent répond avec l’abonnement connecté sur la machine qui héberge Agora. Vérifier lui envoie une courte question.
      </PageHead>
      {me.data && !admin && <ReadOnlyNote>Vous consultez ces réglages. Seul un administrateur peut les modifier.</ReadOnlyNote>}
      {ready ? (
        <ul className="border-t border-line">
          {agents.data.map((a) => (
            <AgentRow key={a.id} agent={a} admin={admin} check={checks[a.id]} onCheck={() => void check(a.id)} />
          ))}
        </ul>
      ) : error ? (
        <LoadError error={error} retry={() => void Promise.all([agents.refetch(), me.refetch()])} busy={agents.isFetching || me.isFetching} />
      ) : (
        <div className="border-t border-line" aria-busy>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3 border-b border-line py-3 pl-7">
              <Skeleton className="size-8 shrink-0" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="w-20" />
                <Skeleton className="h-3.5 w-52 max-w-full" />
                <Skeleton className="h-3.5 w-36" />
              </div>
              <Skeleton className="h-7 w-18" />
              <Skeleton className="h-[18px] w-[30px] rounded-full" />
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
    const before = Object.fromEntries(Object.keys(v).map((k) => [k, agent[k as keyof AgentPatch]])) as AgentPatch;
    const write = (p: AgentPatch) => qc.setQueryData<Agent[]>(keys.agents, (l) => l?.map((a) => (a.id === agent.id ? { ...a, ...p } : a)));
    // Une relecture déjà partie rapporterait l'ancienne valeur par-dessus la nouvelle.
    await qc.cancelQueries({ queryKey: keys.agents });
    return run(() => write(v), () => write(before), () => patch.mutateAsync({ id: agent.id, ...v }));
  };
  return { state, save };
}

function AgentRow({ agent, admin, check, onCheck }: { agent: Agent; admin: boolean; check?: Check; onCheck: () => void }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const enabled = useAgentField(agent);
  const running = !!check && 'since' in check;
  return (
    <li className="border-b border-line">
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen(!open)}
          className="my-1.5 flex min-w-0 flex-1 items-center gap-3 rounded-md py-1.5 pr-2 pl-1.5 text-left transition-colors duration-100 hover:bg-hover"
        >
          <CaretRightIcon size={12} weight="bold" className={cn('shrink-0 text-faint transition-transform duration-200 ease-out', open && 'rotate-90')} />
          <ActorAvatar kind="agent" id={agent.id} size={32} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-sm font-[550]">{agent.name}<SaveMark state={enabled.state} /></span>
            <span className="block truncate text-[13px] text-soft">{agent.vendor}</span>
            <CheckStatus agent={agent} check={check} />
          </span>
        </button>
        {admin ? (
          <>
            <Button size="sm" loading={running} onClick={onCheck} aria-label={`Vérifier ${agent.name}`}>Vérifier</Button>
            <Switch label={`${agent.name} actif`} checked={agent.enabled} onCheckedChange={(on) => void enabled.save({ enabled: on })} />
          </>
        ) : (
          <span className="text-sm text-soft">{agent.enabled ? 'Actif' : 'Inactif'}</span>
        )}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panel}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 0.8, 0.24, 1] }}
            className="overflow-hidden"
          >
            <div className="border-t border-line pr-1 pl-1 @lg:pl-[62px]">
              <AgentFields agent={agent} admin={admin} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

function CheckStatus({ agent, check }: { agent: Agent; check?: Check }) {
  const [now, setNow] = useState(() => Date.now());
  const since = check && 'since' in check ? check.since : null;
  // Chaque seconde pendant l'attente, sinon chaque minute pour garder « il y a 3 min » juste.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), since ? 1000 : 30_000);
    return () => clearInterval(t);
  }, [since]);

  if (since) return <span className="block text-[13px] text-soft">Vérification en cours, {Math.max(0, Math.floor((now - since) / 1000))} s</span>;
  if (check && 'ok' in check) {
    const time = `${(check.ms / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s`;
    return (
      <span role="status" className={cn('line-clamp-3 text-[13px] break-words', check.ok ? 'text-green' : 'text-red')}>
        {check.ok ? `Répond en ${time} : « ${check.text.trim()} »` : `Ne répond pas (${time}) : ${check.text.trim()}`}
      </span>
    );
  }
  if (!agent.lastCheckAt) return <span className="block text-[13px] text-soft">Jamais vérifié</span>;
  const ago = formatAgo(agent.lastCheckAt, Math.max(now, agent.lastCheckAt));
  return agent.lastCheckOk ? (
    <span className="block text-[13px] text-green">Répond, vérifié {/^\d+:/.test(ago) ? `à ${ago}` : /^\d/.test(ago) ? `le ${ago}` : ago}</span>
  ) : (
    <span className="line-clamp-3 text-[13px] break-words text-red">{agent.lastCheckError || 'La dernière vérification a échoué.'}</span>
  );
}

function AgentFields({ agent, admin }: { agent: Agent; admin: boolean }) {
  const model = useAgentField(agent);
  const effort = useAgentField(agent);
  const timeout = useAgentField(agent);
  const role = useAgentField(agent);
  const times = [...new Set([...TIMEOUTS, agent.timeoutS])].sort((a, b) => a - b);

  if (!admin) {
    return (
      <>
        <Row label="Modèle"><p className="text-sm break-all text-soft">{agent.model || DEFAULT_MODEL}</p></Row>
        <Row label="Effort de réflexion"><p className="text-sm text-soft">{effortLabel(agent.effort)}</p></Row>
        <Row label="Délai maximal"><p className="text-sm text-soft">{duration(agent.timeoutS)}</p></Row>
        <Row label="Son rôle dans les débats" stack><p className="text-sm whitespace-pre-wrap text-soft">{agent.instructions || 'Aucune consigne propre.'}</p></Row>
      </>
    );
  }
  return (
    <>
      <Row label="Modèle" hint="Le nom exact attendu par le CLI. Laissez vide pour suivre son réglage." mark={<SaveMark state={model.state} />}>
        <div className="relative @lg:w-64">
          <AutoField aria-label={`Modèle de ${agent.name}`} placeholder={DEFAULT_MODEL} spellCheck={false} autoComplete="off" maxLength={80} value={agent.model} onSave={(v) => model.save({ model: v })} className="pr-9" />
          <Menu
            align="end"
            className="min-w-64"
            trigger={<IconButton label="Modèles suggérés" size={24} className="absolute top-1 right-1"><CaretDownIcon size={12} weight="bold" /></IconButton>}
          >
            <MenuItem checked={!agent.model} onSelect={() => void model.save({ model: '' })}>{DEFAULT_MODEL}</MenuItem>
            <MenuSeparator />
            {MODELS[agent.id].map((m) => <MenuItem key={m} checked={agent.model === m} onSelect={() => void model.save({ model: m })}>{m}</MenuItem>)}
          </Menu>
        </div>
      </Row>
      <Row label="Effort de réflexion" hint="Plus il est élevé, plus la réponse est longue à venir." mark={<SaveMark state={effort.state} />}>
        <Choice label={`Effort de ${agent.name}`} value={agent.effort} options={['', ...agent.efforts]} format={effortLabel} onChange={(v) => void effort.save({ effort: v })} />
      </Row>
      <Row label="Délai maximal" hint="Passé ce délai, la réponse est abandonnée et le débat continue sans elle." mark={<SaveMark state={timeout.state} />}>
        <Choice label={`Délai maximal de ${agent.name}`} value={agent.timeoutS} options={times} format={duration} onChange={(v) => void timeout.save({ timeoutS: v })} />
      </Row>
      <Row label="Son rôle dans les débats" hint="Une consigne pour lui seul, ajoutée au contexte commun." mark={<SaveMark state={role.state} />} stack>
        <AutoField multiline aria-label={`Rôle de ${agent.name} dans les débats`} placeholder="Ex. Tu défends la version la plus simple." maxLength={4000} value={agent.instructions} onSave={(v) => role.save({ instructions: v })} />
      </Row>
    </>
  );
}

function Choice<T extends string | number>({ label, value, options, format, onChange }: { label: string; value: T; options: T[]; format: (v: T) => string; onChange: (v: T) => void }) {
  return (
    <Menu
      align="end"
      trigger={
        <Button aria-label={`${label} : ${format(value)}`} className="font-normal">
          {format(value)}
          <CaretDownIcon size={12} weight="bold" className="text-faint" />
        </Button>
      }
    >
      {options.map((o) => <MenuItem key={o} checked={o === value} onSelect={() => o !== value && onChange(o)}>{format(o)}</MenuItem>)}
    </Menu>
  );
}
