'use client';

import { CheckIcon, CopyIcon, PlusIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { Tabs } from 'radix-ui';
import { type FormEvent, useRef, useState } from 'react';
import { Button, Field, Input } from '@/components/ui/controls';
import { Empty, Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Dialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { keys, useCreateToken, useDeleteToken, useTokens } from '@/lib/client/api';
import { agoInSentence, formatAgo } from '@/lib/labels';
import type { ApiToken } from '@/lib/types';
import { LoadError, PageHead } from './parts';

const EXAMPLES = [
  'Ajoute dans Agora le problème : la recherche met dix secondes à répondre.',
  'Propose une solution au problème 12 : garder les résultats fréquents en mémoire.',
  'Lance un débat des agents sur le problème 12.',
  'Donne-moi le consensus du dernier débat sur le problème 12.',
];

export function ConnectionsSettings() {
  const qc = useQueryClient();
  const tokens = useTokens();
  const remove = useDeleteToken();
  const [creating, setCreating] = useState(false);
  // `open` est séparé de la cible pour que le nom reste en place pendant l'animation de fermeture.
  const [target, setTarget] = useState<ApiToken | null>(null);
  const [open, setOpen] = useState(false);
  const list = tokens.data;
  const add = <Button variant="primary" onClick={() => setCreating(true)}><PlusIcon size={14} weight="bold" />Nouvelle connexion</Button>;

  const confirm = () =>
    target &&
    remove.mutate(target.id, {
      onSuccess: () => {
        // La ligne part avant que la fenêtre ne rende le focus : il va alors à la liste, pas à un bouton sur le point de disparaître.
        qc.setQueryData<ApiToken[]>(keys.tokens, (l) => l?.filter((t) => t.id !== target.id));
        setOpen(false);
        toast.ok('Connexion supprimée');
      },
    });

  return (
    <>
      {/* `tabIndex` : reçoit le focus quand le bouton qui a ouvert une fenêtre n'existe plus. */}
      <div tabIndex={-1} className="outline-none">
        <PageHead title="Connexions" action={list?.length !== 0 && add}>
          Ajoutez des problèmes et lancez des débats depuis Claude Code ou un autre outil, sous votre nom.
        </PageHead>
        {!list && tokens.error ? (
          <LoadError error={tokens.error} retry={() => void tokens.refetch()} busy={tokens.isFetching} />
        ) : list && !list.length ? (
          <div className="border-y border-line">
            <Empty title="Aucune connexion" action={add}>Créez-en une par outil : vous pourrez la supprimer sans toucher aux autres.</Empty>
          </div>
        ) : (
          <table className="w-full text-left text-sm" aria-busy={!list}>
            <thead>
              <tr className="border-b border-line text-[13px] text-soft [&>th]:py-2 [&>th]:pr-3 [&>th]:font-[400] [&>th]:whitespace-nowrap">
                <th>Nom</th>
                <th className="hidden pr-8! @xl:table-cell">Créée</th>
                <th className="hidden pr-8! @xl:table-cell">Dernière utilisation</th>
                <th className="w-px pr-0!"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {list
                ? list.map((t) => <ConnectionRow key={t.id} token={t} onRemove={() => { setTarget(t); setOpen(true); }} />)
                : [0, 1].map((i) => <SkeletonRow key={i} />)}
            </tbody>
          </table>
        )}
      </div>

      <section className="mt-10">
        <h2 className="text-[15px] font-semibold">Ce que l’outil peut faire</h2>
        <p className="mt-1 text-sm text-soft">Une fois connecté, demandez-lui par exemple :</p>
        <ul className="mt-2">
          {EXAMPLES.map((e) => <li key={e} className="border-b border-line py-2.5 text-sm text-pretty">{`«\u00a0${e}\u00a0»`}</li>)}
        </ul>
        <p className="mt-3 text-[13px] text-soft">Il ne peut ni gérer les membres ni changer les réglages.</p>
      </section>

      <NewConnection open={creating} onOpenChange={setCreating} taken={list?.map((t) => t.name) ?? []} />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Supprimer « ${target?.name} » ?`}
        description="L’outil perd l’accès aussitôt. Ce qu’il a déjà ajouté dans Agora reste."
        action="Supprimer"
        loading={remove.isPending}
        onConfirm={confirm}
      />
    </>
  );
}

const ConnectionRow = ({ token: t, onRemove }: { token: ApiToken; onRemove: () => void }) => (
  <tr className="border-b border-line [&>td]:py-2 [&>td]:pr-3">
    <td className="w-full max-w-0">
      <p className="truncate font-[550]" title={t.name}>{t.name}</p>
      <p className="text-[13px] text-soft @xl:hidden">
        Créée {agoInSentence(t.createdAt)}, {t.lastUsedAt ? `utilisée ${agoInSentence(t.lastUsedAt)}` : 'jamais utilisée'}
      </p>
    </td>
    <td className="hidden pr-8! whitespace-nowrap text-soft @xl:table-cell">{formatAgo(t.createdAt)}</td>
    <td className="hidden pr-8! whitespace-nowrap text-soft @xl:table-cell">{t.lastUsedAt ? formatAgo(t.lastUsedAt) : 'Jamais utilisée'}</td>
    <td className="pr-0!"><Button size="sm" aria-label={`Supprimer ${t.name}`} onClick={onRemove}>Supprimer</Button></td>
  </tr>
);

const SkeletonRow = () => (
  <tr className="border-b border-line [&>td]:py-2 [&>td]:pr-3">
    <td className="w-full">
      <Skeleton className="my-0.5 w-48 max-w-full" />
      <Skeleton className="mt-1.5 mb-0.5 h-3.5 w-40 @xl:hidden" />
    </td>
    <td className="hidden pr-8! @xl:table-cell"><Skeleton className="w-16" /></td>
    <td className="hidden pr-8! @xl:table-cell"><Skeleton className="w-28" /></td>
    <td className="pr-0!"><Skeleton className="h-7 w-[86px]" /></td>
  </tr>
);

/** « Claude Code sur mon Mac », numéroté si ce nom est déjà pris. */
function suggestName(taken: string[]) {
  const ua = navigator.userAgent;
  // Un iPhone se dit aussi « like Mac OS X », et l'outil n'y tourne pas.
  const device = /iPhone|iPad|Android/.test(ua) ? 'ordinateur' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'PC' : 'ordinateur';
  const base = `Claude Code sur mon ${device}`;
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`;
  return name;
}

function NewConnection({ open, onOpenChange, taken }: { open: boolean; onOpenChange: (o: boolean) => void; taken: string[] }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSecret(null); // à l'ouverture et non à la fermeture : la commande reste affichée pendant l'animation de sortie
  }
  const close = () => onOpenChange(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={secret ? 'Connexion créée' : 'Nouvelle connexion'}
      description={secret ? <span className="text-ink">Copiez la clé maintenant : elle n’est montrée qu’une fois.</span> : 'Agora crée une clé pour cet outil. Il agira en votre nom.'}
      className={secret ? 'max-w-[560px]' : undefined}
      footer={secret && <Button onClick={close}>Fermer</Button>}
    >
      {secret ? <Setup secret={secret} /> : <NameForm taken={taken} onCancel={close} onDone={setSecret} />}
    </Dialog>
  );
}

function NameForm({ taken, onCancel, onDone }: { taken: string[]; onCancel: () => void; onDone: (secret: string) => void }) {
  const create = useCreateToken();
  const [name, setName] = useState(() => suggestName(taken));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ name: name.trim() }, { onSuccess: (r) => onDone(r.secret) });
  };
  return (
    <form onSubmit={submit} className="space-y-4 pb-1">
      <Field label="Nom" hint="Il sert à reconnaître l’outil dans votre liste.">
        <Input autoFocus autoComplete="off" maxLength={60} placeholder="Claude Code sur mon Mac" value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant="primary" loading={create.isPending} disabled={!name.trim()}>Créer la connexion</Button>
      </div>
    </form>
  );
}

const TOOLS = [['claude', 'Claude Code'], ['other', 'Autre outil']] as const;

function Setup({ secret }: { secret: string }) {
  const url = `${location.origin}/api/mcp`;
  const bearer = `Bearer ${secret}`;
  const config = { mcpServers: { agora: { type: 'http', url, headers: { Authorization: bearer } } } };
  // Les deux volets restent montés : `autoFocus` ne joue qu'à l'arrivée, pas à chaque changement d'onglet.
  const panel = 'space-y-4 pt-4 outline-none data-[state=inactive]:hidden';
  return (
    <Tabs.Root defaultValue="claude" className="animate-fade">
      <Tabs.List aria-label="Outil à connecter" className="flex gap-1 border-b border-line">
        {TOOLS.map(([id, label]) => (
          <Tabs.Trigger
            key={id}
            value={id}
            className="relative mb-1 flex h-7 items-center rounded-md px-2 text-sm text-soft transition-colors duration-100 hover:bg-hover hover:text-ink pointer-coarse:h-10 data-[state=active]:font-[550] data-[state=active]:text-ink data-[state=active]:after:absolute data-[state=active]:after:inset-x-2 data-[state=active]:after:-bottom-[5px] data-[state=active]:after:h-0.5 data-[state=active]:after:bg-ink"
          >
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <Tabs.Content value="claude" forceMount className={panel}>
        <Copyable
          primary
          label="À coller dans votre terminal"
          what="la commande"
          done="Commande copiée"
          text={`claude mcp add --scope user --transport http agora ${url} --header "Authorization: ${bearer}"`}
        />
      </Tabs.Content>
      <Tabs.Content value="other" forceMount className={panel}>
        <Copyable label="Adresse" what="l’adresse" done="Adresse copiée" text={url} />
        <Copyable label="En-tête" what="l’en-tête" done="En-tête copié" text={`Authorization: ${bearer}`} />
        <Copyable label="Configuration JSON" what="la configuration" done="Configuration copiée" text={JSON.stringify(config, null, 2)} />
      </Tabs.Content>
      <ul className="mt-4 list-disc space-y-1 pl-5 text-[13px] text-soft">
        <li>La clé agit en votre nom : ne la transmettez à personne.</li>
        <li>Si vous la perdez, supprimez cette connexion et créez-en une autre.</li>
      </ul>
    </Tabs.Root>
  );
}

function Copyable({ label, what, done, text, primary }: { label: string; what: string; done: string; text: string; primary?: boolean }) {
  const code = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    // Pas `copyText` : hors https, son repli sélectionne un champ hors de la fenêtre, qui reprend aussitôt le focus. Ici, c'est le texte affiché.
    getSelection()?.selectAllChildren(code.current!);
    const ok = navigator.clipboard ? await navigator.clipboard.writeText(text).then(() => true, () => false) : document.execCommand('copy');
    setCopied(ok);
    if (!ok) return toast.error('Le navigateur refuse la copie. Le texte est sélectionné, copiez-le au clavier.');
    getSelection()?.removeAllRanges();
    toast.ok(done);
  };
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <p className="text-[13px] font-[550]">{label}</p>
        <Button size="sm" variant={primary ? 'primary' : 'secondary'} autoFocus={primary} aria-label={`Copier ${what}`} onClick={() => void copy()} className="min-w-[82px]">
          {copied ? <CheckIcon size={14} weight="bold" /> : <CopyIcon size={14} weight="fill" />}
          {copied ? 'Copié' : 'Copier'}
        </Button>
      </div>
      <pre className="rounded-md bg-wash px-3 py-2 font-mono text-[13px] leading-relaxed wrap-anywhere whitespace-pre-wrap select-all"><code ref={code}>{text}</code></pre>
    </div>
  );
}
