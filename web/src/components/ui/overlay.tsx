'use client';

import { CheckIcon, XIcon } from '@phosphor-icons/react';
import { AlertDialog, Dialog as RDialog, DropdownMenu, Popover as RPopover, Tooltip } from 'radix-ui';
import { type ReactNode, useState } from 'react';
import { cn } from '@/lib/cn';
import { Button, HIT } from './controls';

const POP =
  'z-50 rounded-lg bg-paper shadow-pop outline-none origin-(--radix-popper-transform-origin) data-[state=open]:animate-pop data-[state=closed]:animate-pop-out';

/** Le menu quitte la page après son fondu : si le focus est déjà parti ailleurs (champ ouvert par le menu, dialogue), il ne le reprend pas. */
const keepFocus = (e: Event) => {
  if (!focusLost()) e.preventDefault();
};
const focusLost = () => !document.activeElement || document.activeElement === document.body;

/**
 * Pour une fenêtre ouverte par un état : Radix ne rend le focus qu'à un déclencheur, et elle n'en a pas.
 * L'origine se lit pendant le rendu d'ouverture, avant qu'un `autoFocus` ne la remplace. À passer à `onCloseAutoFocus`.
 */
export function useReturnFocus(open: boolean) {
  const [last, setLast] = useState<{ open: boolean; origin: (HTMLElement | null | undefined)[] }>({ open: false, origin: [] });
  if (open !== last.open) setLast({ open, origin: open ? focusOrigin() : last.origin });
  return (e: Event) => {
    e.preventDefault();
    for (const el of last.origin) if (focusLost()) el?.focus({ preventScroll: true });
  };
}

/** L'élément qui a le focus, ou le bouton du menu ou du sélecteur qui le contient ; puis la ligne qui le contient, au cas où il aurait disparu. */
function focusOrigin() {
  const focused = document.activeElement as HTMLElement | null;
  const pop = focused?.closest('[data-radix-popper-content-wrapper]')?.firstElementChild;
  // Un menu nomme son bouton ; un sélecteur est seulement désigné par le sien.
  const from = pop ? (document.getElementById(pop.getAttribute('aria-labelledby') ?? '') ?? document.querySelector<HTMLElement>(`[aria-controls="${pop.id}"]`)) : focused;
  return [from, from?.parentElement?.closest<HTMLElement>('[tabindex]')];
}

/** Infobulle sombre. `<TooltipProvider>` est posé une fois, dans providers.tsx. */
export function Tip({ label, keys, side = 'bottom', children }: { label: string; keys?: string; side?: 'top' | 'bottom' | 'left' | 'right'; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side={side} sideOffset={6} collisionPadding={8} className="z-[60] max-w-60 rounded-md bg-ink px-2 py-1 text-xs font-[500] text-white data-[state=closed]:animate-fade-out data-[state=delayed-open]:animate-fade">
          {label}
          {keys && <span className="ml-1.5 text-[#b5b3ad]">{keys}</span>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
export const TooltipProvider = Tooltip.Provider;

export function Popover({
  trigger, children, open, onOpenChange, align = 'start', side = 'bottom', className,
}: { trigger: ReactNode; children: ReactNode; open?: boolean; onOpenChange?: (o: boolean) => void; align?: 'start' | 'center' | 'end'; side?: 'top' | 'bottom' | 'left' | 'right'; className?: string }) {
  return (
    <RPopover.Root open={open} onOpenChange={onOpenChange}>
      <RPopover.Trigger asChild>{trigger}</RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content align={align} side={side} sideOffset={5} collisionPadding={10} onCloseAutoFocus={keepFocus} className={cn(POP, 'p-1', className)}>{children}</RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

/** Menu déroulant : `<Menu trigger={<IconButton …/>}><MenuItem onSelect>…</MenuItem></Menu>` */
export function Menu({
  trigger, children, align = 'start', className,
}: { trigger: ReactNode; children: ReactNode; align?: 'start' | 'center' | 'end'; className?: string }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align={align} sideOffset={5} collisionPadding={10} onCloseAutoFocus={keepFocus} className={cn(POP, 'max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto p-1', className)}>
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function MenuItem({ icon, children, hint, checked, danger, onSelect, disabled }: { icon?: ReactNode; children: ReactNode; hint?: ReactNode; checked?: boolean; danger?: boolean; onSelect?: (e: Event) => void; disabled?: boolean }) {
  return (
    <DropdownMenu.Item
      disabled={disabled}
      onSelect={onSelect}
      className={cn(
        'flex min-h-7 items-center gap-2 rounded-md px-2 py-1 text-sm outline-none pointer-coarse:min-h-10 select-none data-[disabled]:text-faint data-[highlighted]:bg-hover',
        danger && 'text-red data-[highlighted]:bg-red-wash',
      )}
    >
      {icon && <span className={cn('flex w-4 shrink-0 justify-center', danger ? 'text-red' : 'text-soft')}>{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="text-xs text-faint">{hint}</span>}
      {checked && <CheckIcon size={14} weight="bold" className="text-ink" />}
    </DropdownMenu.Item>
  );
}
export const MenuSeparator = () => <DropdownMenu.Separator className="mx-2 my-1 h-px bg-line" />;
export const MenuLabel = ({ children }: { children: ReactNode }) => <DropdownMenu.Label className="px-2 pt-1.5 pb-1 text-xs font-[550] text-faint">{children}</DropdownMenu.Label>;

const OVERLAY = 'fixed inset-0 z-50 bg-[#0f0f0f66] data-[state=open]:animate-fade data-[state=closed]:animate-fade-out';
const PANEL =
  'fixed inset-x-0 top-[14vh] z-50 mx-auto flex max-h-[76vh] w-[calc(100vw-24px)] flex-col rounded-xl bg-paper shadow-dialog outline-none data-[state=open]:animate-dialog data-[state=closed]:animate-dialog-out';

export function Dialog({ open, onOpenChange, title, description, children, footer, className }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; children?: ReactNode; footer?: ReactNode; className?: string }) {
  const returnFocus = useReturnFocus(open);
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className={OVERLAY} />
        <RDialog.Content onCloseAutoFocus={returnFocus} className={cn(PANEL, 'max-w-[480px]', className)} {...(description ? {} : { 'aria-describedby': undefined })}>
          <header className="flex items-start gap-3 px-5 pt-4 pb-1">
            <div className="min-w-0 flex-1">
              <RDialog.Title className="text-base font-semibold">{title}</RDialog.Title>
              {description && <RDialog.Description className="mt-0.5 text-sm text-soft">{description}</RDialog.Description>}
            </div>
            <RDialog.Close aria-label="Fermer" className={cn(HIT, '-mr-1.5 inline-flex size-7 items-center justify-center rounded-md text-soft hover:bg-hover hover:text-ink')}><XIcon size={14} weight="bold" /></RDialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">{children}</div>
          {footer && <footer className="flex justify-end gap-2 px-5 pt-1 pb-4">{footer}</footer>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

/** Confirmation d'une action. `action` nomme l'effet : « Supprimer », « Arrêter le débat ». Jamais window.confirm. */
export function ConfirmDialog({ open, onOpenChange, title, description, action, danger = true, loading, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description: ReactNode; action: string; danger?: boolean; loading?: boolean; onConfirm: () => void }) {
  const returnFocus = useReturnFocus(open);
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={OVERLAY} />
        <AlertDialog.Content onCloseAutoFocus={returnFocus} className={cn(PANEL, 'top-[26vh] max-w-[400px] p-5')}>
          <AlertDialog.Title className="text-base font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-1 text-sm text-soft">{description}</AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild><Button>Annuler</Button></AlertDialog.Cancel>
            <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>{action}</Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
