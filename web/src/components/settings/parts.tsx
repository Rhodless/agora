'use client';

import { CheckIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, Input, Textarea } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';
import { cn } from '@/lib/cn';

export const PageHead = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <header className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
    <div className="min-w-0 flex-1 basis-64">
      <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.01em]">{title}</h1>
      {children && <p className="mt-1 max-w-[60ch] text-sm text-soft">{children}</p>}
    </div>
    {action}
  </header>
);

export const ReadOnlyNote = ({ children }: { children: ReactNode }) => (
  <p className="mb-4 rounded-md bg-wash px-3 py-2 text-sm text-soft">{children}</p>
);

/** Libellé et explication à gauche, contrôle à droite. `stack` : le contrôle passe dessous, sur toute la largeur. */
export const Row = ({ label, hint, stack, mark, children }: { label: string; hint?: ReactNode; stack?: boolean; mark?: ReactNode; children: ReactNode }) => (
  <div className={cn('flex flex-col gap-2 border-b border-line py-4 last:border-b-0', !stack && '@lg:flex-row @lg:items-center @lg:justify-between @lg:gap-8')}>
    <div className="min-w-0 @lg:flex-1">
      <p className="flex min-h-5 items-center gap-2 text-sm font-[550]">
        {label}
        {mark}
      </p>
      {hint && <p className="mt-0.5 max-w-[60ch] text-[13px] text-soft">{hint}</p>}
    </div>
    <div className={cn('min-w-0', stack ? 'w-full' : '@lg:max-w-[60%] @lg:shrink-0')}>{children}</div>
  </div>
);

export const LoadError = ({ error, retry, busy }: { error: Error; retry: () => void; busy: boolean }) => (
  <Empty title="Ces réglages ne se chargent pas" action={<Button loading={busy} onClick={retry}>Réessayer</Button>}>
    {error.message}
  </Empty>
);

export type SaveState = 'saving' | 'saved' | null;

/** Montre la valeur tout de suite, puis enregistre. En cas d'échec, l'ancienne revient, l'API affiche son erreur en toast et `run` rend `false`. */
export function useSave() {
  const [state, setState] = useState<SaveState>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = async (apply: () => void, undo: () => void, send: () => Promise<unknown>) => {
    clearTimeout(timer.current);
    apply();
    setState('saving');
    try {
      await send();
      setState('saved');
      timer.current = setTimeout(() => setState(null), 2200);
      return true;
    } catch {
      undo();
      setState(null);
      return false;
    }
  };
  return { state, run };
}

export const SaveMark = ({ state }: { state: SaveState }) => (
  <span role="status" className="inline-flex text-xs font-[400] text-soft">
    <AnimatePresence mode="wait" initial={false}>
      {state && (
        <motion.span key={state} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }} className="inline-flex items-center gap-1">
          {state === 'saved' && <CheckIcon size={12} weight="bold" className="text-green" />}
          {state === 'saved' ? 'Enregistré' : 'Enregistrement…'}
        </motion.span>
      )}
    </AnimatePresence>
  </span>
);

/** Champ enregistré à la perte de focus ou avec Entrée ; Échap abandonne la saisie. Si l'enregistrement échoue, un texte long reste dans le champ, marqué en rouge. */
export function AutoField({
  value, onSave, multiline, required, ...p
}: { value: string; onSave: (v: string) => Promise<boolean>; multiline?: boolean; required?: boolean } & Pick<ComponentProps<'input'>, 'aria-label' | 'placeholder' | 'maxLength' | 'className' | 'spellCheck' | 'autoComplete'>) {
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const cancelled = useRef(false);
  const commit = async () => {
    const next = draft?.trim();
    if (cancelled.current || next === undefined || next === value || (required && !next)) {
      cancelled.current = false;
      setFailed(false);
      return setDraft(null);
    }
    const kept = !(await onSave(next)) && !!multiline;
    setFailed(kept);
    if (kept) return;
    // Une saisie reprise pendant l'enregistrement ne doit pas être effacée.
    setDraft((d) => (d === draft ? null : d));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') cancelled.current = true;
    if (e.key === 'Escape' || (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey))) e.currentTarget.blur();
  };
  const shared = { ...p, 'aria-invalid': failed || undefined, value: draft ?? value, onBlur: () => void commit(), onKeyDown };
  return multiline ? (
    <Textarea {...(shared as ComponentProps<'textarea'>)} onChange={(e) => setDraft(e.target.value)} />
  ) : (
    <Input {...shared} onChange={(e) => setDraft(e.target.value)} />
  );
}
