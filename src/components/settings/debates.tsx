'use client';

import { CaretDownIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Textarea } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { Menu, MenuItem } from '@/components/ui/overlay';
import { keys, useAgents, useMe, usePatchSettings, useSettings } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import type { Agent, Settings } from '@/lib/types';
import { LoadError, PageHead, ReadOnlyNote, Row, SaveMark, useSave } from './parts';

const CONTEXT_MAX = 8000;
/** Contexte modifié mais pas enregistré : gardé ici pour survivre à un changement de page. */
let unsaved: string | null = null;
const ROUNDS: Record<number, string> = {
  1: 'Chaque agent donne sa position sans lire les autres, puis le consensus est rédigé.',
  2: 'Chacun donne sa position, puis répond à celles des autres.',
  3: 'Chacun donne sa position, critique celles des autres, puis dit ce qu’il cède et ce qu’il garde.',
  4: 'Une position, deux tours de critique, puis ce que chacun cède et garde.',
  5: 'Une position, trois tours de critique, puis ce que chacun cède et garde. Comptez une longue attente.',
  6: 'Une position, quatre tours de critique, puis ce que chacun cède et garde. À réserver aux sujets lourds.',
};

export function DebatesSettings() {
  const me = useMe();
  const settings = useSettings();
  const agents = useAgents();
  const all = [me, settings, agents];
  const error = all.find((q) => q.error && !q.data)?.error;
  const admin = me.data?.role === 'admin';
  return (
    <>
      <PageHead title="Débats">Un débat s’ouvre quand un message mentionne @Agents, ou au moins deux agents.</PageHead>
      {me.data && !admin && <ReadOnlyNote>Vous consultez ces réglages. Seul un administrateur peut les modifier.</ReadOnlyNote>}
      {me.data && settings.data && agents.data ? (
        <Debates settings={settings.data} agents={agents.data} admin={admin} />
      ) : error ? (
        <LoadError error={error} retry={() => all.forEach((q) => void q.refetch())} busy={all.some((q) => q.isFetching)} />
      ) : (
        <DebatesSkeleton />
      )}
    </>
  );
}

function useSettingField(settings: Settings) {
  const qc = useQueryClient();
  const patch = usePatchSettings();
  const { state, run } = useSave();
  const save = async <K extends keyof Settings>(key: K, value: Settings[K]) => {
    const write = (v: Settings[K]) => qc.setQueryData<Settings>(keys.settings, (s) => s && { ...s, [key]: v });
    await qc.cancelQueries({ queryKey: keys.settings });
    return run(() => write(value), () => write(settings[key]), () => patch.mutateAsync({ [key]: value }));
  };
  return { state, save };
}

function Debates({ settings, agents, admin }: { settings: Settings; agents: Agent[]; admin: boolean }) {
  const rounds = useSettingField(settings);
  const writer = useSettingField(settings);
  const active = agents.filter((a) => a.enabled);
  const current = agents.find((a) => a.id === settings.synthesizer);
  const off = current && !current.enabled;

  return (
    <>
      <Row
        label="Nombre de tours"
        mark={<SaveMark state={rounds.state} />}
        // Hauteur réservée pour deux lignes : la page ne bouge pas quand la phrase change.
        hint={<span aria-live="polite" className="block @lg:min-h-10">{ROUNDS[settings.debateRounds]}</span>}
      >
        {admin ? (
          <div role="radiogroup" aria-label="Nombre de tours" className="inline-flex rounded-md bg-hover p-0.5">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <label key={n} className="relative cursor-pointer">
                <input type="radio" name="rounds" checked={settings.debateRounds === n} onChange={() => void rounds.save('debateRounds', n)} className="peer sr-only" aria-label={n === 1 ? '1 tour' : `${n} tours`} />
                <span className="flex h-7 w-9 items-center justify-center rounded-[5px] text-sm text-soft tabular-nums transition-colors duration-150 hover:text-ink peer-checked:bg-paper peer-checked:font-[550] peer-checked:text-ink peer-checked:shadow-[0_0_0_1px_var(--color-line-strong)] peer-focus-visible:outline-2 peer-focus-visible:outline-blue">
                  {n}
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="text-sm text-soft">{settings.debateRounds === 1 ? '1 tour' : `${settings.debateRounds} tours`}</p>
        )}
      </Row>

      <Row
        label="Rédacteur du consensus"
        mark={<SaveMark state={writer.state} />}
        hint={off ? <span className="text-red">{current.name} est désactivé. {admin ? 'Choisissez un agent actif.' : 'Un administrateur doit choisir un agent actif.'}</span> : 'L’agent qui lit tout le débat et écrit la réponse publiée dans la conversation.'}
      >
        {admin ? (
          <Menu
            align="end"
            trigger={
              <Button aria-label={`Rédacteur du consensus : ${current?.name ?? 'aucun'}`} className="font-[400]">
                {current && <ActorAvatar kind="agent" id={current.id} size={18} />}
                {current?.name ?? 'Choisir un agent'}
                <CaretDownIcon size={12} weight="bold" className="text-faint" />
              </Button>
            }
          >
            {active.map((a) => (
              <MenuItem key={a.id} icon={<ActorAvatar kind="agent" id={a.id} size={18} />} checked={a.id === settings.synthesizer} onSelect={() => a.id !== settings.synthesizer && void writer.save('synthesizer', a.id)}>
                {a.name}
              </MenuItem>
            ))}
          </Menu>
        ) : (
          <p className="flex items-center gap-2 text-sm text-soft">
            {current && <ActorAvatar kind="agent" id={current.id} size={18} />}
            {current?.name ?? 'Aucun'}
          </p>
        )}
      </Row>

      <ContextRow settings={settings} admin={admin} />
    </>
  );
}

function ContextRow({ settings, admin }: { settings: Settings; admin: boolean }) {
  const patch = usePatchSettings();
  const { state, run } = useSave();
  const [draft, show] = useState(unsaved);
  const setDraft = (d: string | null) => show((unsaved = d));
  const text = draft ?? settings.context;
  const dirty = text !== settings.context;
  const tooLong = text.length > CONTEXT_MAX;

  // Pas d'écriture anticipée ici : si l'enregistrement échoue, le texte saisi doit rester dans le champ.
  const save = () => run(() => {}, () => {}, async () => {
    await patch.mutateAsync({ context: text });
    if (unsaved === text) setDraft(null);
  });

  return (
    <Row
      stack
      label="Contexte commun"
      mark={<SaveMark state={state} />}
      hint={
        <>
          Donné à tous les agents, à chaque réponse : qui vous êtes, où vous en êtes, ce qui est déjà décidé.
          <span className="mt-1 block font-[550] text-ink">Ce texte part chez Anthropic, OpenAI, Meta et Google. N’y mettez aucune donnée client.</span>
        </>
      }
    >
      {admin ? (
        <>
          <Textarea
            aria-label="Contexte commun donné aux agents"
            aria-invalid={tooLong || undefined}
            value={text}
            onChange={(e) => setDraft(e.target.value === settings.context ? null : e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && dirty && !tooLong && !patch.isPending) void save();
            }}
            className="min-h-40 px-3 py-2.5"
          />
          <div className="mt-2 flex items-center gap-2">
            <p className={cn('flex-1 text-[13px] tabular-nums', tooLong ? 'text-red' : 'text-soft')}>
              {text.length.toLocaleString('fr-FR')} / {CONTEXT_MAX.toLocaleString('fr-FR')} caractères
            </p>
            {dirty && <Button variant="ghost" disabled={patch.isPending} onClick={() => setDraft(null)}>Annuler</Button>}
            <Button variant="primary" disabled={!dirty || tooLong} loading={patch.isPending} onClick={() => void save()}>Enregistrer</Button>
          </div>
        </>
      ) : (
        <p className="text-sm whitespace-pre-wrap text-soft">{settings.context || 'Aucun contexte.'}</p>
      )}
    </Row>
  );
}

const DebatesSkeleton = () => (
  <div aria-busy>
    {[['h-8 w-56', '@lg:min-h-[95px]'], ['h-8 w-28', '@lg:min-h-[75px]']].map(([c, row]) => (
      <div key={c} className={cn('flex flex-col gap-2 border-b border-line py-4 @lg:flex-row @lg:items-center @lg:justify-between', row)}>
        <div className="space-y-2">
          <Skeleton className="w-36" />
          <Skeleton className="h-3.5 w-72 max-w-full" />
        </div>
        <Skeleton className={c} />
      </div>
    ))}
    <div className="space-y-2 py-4">
      <Skeleton className="w-36" />
      {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-3.5 w-80 max-w-full" />)}
      <Skeleton className="h-40 w-full" />
      <div className="flex h-8 items-center justify-between">
        <Skeleton className="w-40" />
        <Skeleton className="h-8 w-24" />
      </div>
    </div>
  </div>
);
