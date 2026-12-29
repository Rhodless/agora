'use client';

import { XIcon } from '@phosphor-icons/react';
import { AlertDialog, DropdownMenu, Dialog as RDialog, Popover as RPopover, Tooltip } from 'radix-ui';
import { type ReactNode, useId, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Button, IconButton } from './controls';

/** Dark tooltip. `<TooltipProvider>` is mounted once, in root.tsx. */
export function Tip({
  label,
  keys,
  side = 'bottom',
  children,
}: {
  /** Empty: nothing shows, for as long as the control is dragged. */
  label: string;
  keys?: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
  children: ReactNode;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      {label && (
        <Tooltip.Portal>
          <Tooltip.Content
            side={side}
            sideOffset={6}
            collisionPadding={8}
            className="z-[60] max-w-60 rounded-md bg-ink px-2 py-1 text-xs font-[500] text-white data-[state=closed]:animate-fade-out data-[state=delayed-open]:animate-fade"
          >
            {label}
            {keys && <span className="ml-1.5 text-[#b5b3ad]">{keys}</span>}
          </Tooltip.Content>
        </Tooltip.Portal>
      )}
    </Tooltip.Root>
  );
}
export const TooltipProvider = Tooltip.Provider;

/** A small window under or above its button, named by it. */
export function Popover({
  trigger,
  children,
  open,
  onOpenChange,
  side = 'bottom',
  className,
}: {
  trigger: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  side?: 'top' | 'bottom';
  className?: string;
}) {
  const id = useId();
  return (
    <RPopover.Root open={open} onOpenChange={onOpenChange}>
      <RPopover.Trigger id={id} asChild>
        {trigger}
      </RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content
          aria-labelledby={id}
          align="start"
          side={side}
          sideOffset={5}
          collisionPadding={10}
          className={cn(
            'z-50 origin-(--radix-popper-transform-origin) rounded-lg bg-paper p-1 shadow-pop outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop',
            className,
          )}
        >
          {children}
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

/** A few actions under or above their button, named by it. */
export function Menu({
  trigger,
  children,
  side = 'bottom',
  align = 'start',
  within,
}: {
  trigger: ReactNode;
  children: ReactNode;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  /** Id of the element that holds it. On a phone, the sidebar is above the page: its menu has to be inside. */
  within?: string;
}) {
  const [holder, setHolder] = useState<HTMLElement | null>(null);
  return (
    <DropdownMenu.Root modal={false} onOpenChange={() => setHolder(within ? document.getElementById(within) : null)}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal container={holder}>
        <DropdownMenu.Content
          loop
          side={side}
          align={align}
          sideOffset={5}
          collisionPadding={10}
          // The focus goes back to the button, unless a window that the menu opened has it.
          onCloseAutoFocus={(e) => document.activeElement?.closest('[role$=dialog]') && e.preventDefault()}
          className={cn(
            'z-50 min-w-48 origin-(--radix-popper-transform-origin) rounded-lg bg-paper p-1 shadow-pop outline-none data-[state=open]:animate-pop',
            // The sidebar of a phone closes with its menu: hidden, an exit would never end.
            within ? 'md:data-[state=closed]:animate-pop-out' : 'data-[state=closed]:animate-pop-out',
          )}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
const buttonOf = (menu: Element) => document.getElementById(menu.getAttribute('aria-labelledby') ?? '');

export const MenuItem = ({
  icon,
  danger,
  children,
  onSelect,
}: {
  icon: ReactNode;
  danger?: boolean;
  children: ReactNode;
  onSelect: () => void;
}) => (
  <DropdownMenu.Item
    onSelect={onSelect}
    className={cn(
      'flex min-h-[30px] cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm outline-none select-none data-[highlighted]:bg-hover pointer-coarse:min-h-10',
      danger && 'text-red',
    )}
  >
    <span className={cn('flex shrink-0', !danger && 'text-soft')}>{icon}</span>
    {children}
  </DropdownMenu.Item>
);

const OVERLAY = 'fixed inset-0 z-50 bg-[#0f0f0f66] data-[state=closed]:animate-fade-out data-[state=open]:animate-fade';
const PANEL =
  'fixed inset-x-0 z-50 mx-auto w-[calc(100vw-24px)] rounded-xl bg-paper shadow-dialog data-[state=closed]:animate-dialog-out data-[state=open]:animate-dialog';

/** Our windows open from a state, not from a trigger, so Radix does not know where the focus was: it goes back there. */
function useFocusBack() {
  const from = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      const at = document.activeElement as HTMLElement | null;
      // An action of a menu, which is closing: its button stays.
      const menu = at?.closest('[role=menu]');
      from.current = menu ? buttonOf(menu) : at;
    },
    onCloseAutoFocus: (e: Event) => {
      e.preventDefault();
      from.current?.focus({ preventScroll: true });
    },
  };
}

interface WindowProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
}

/** A window for a short form. Its first control takes the focus, or the window itself: no `autoFocus` inside. */
export function Dialog({ open, onOpenChange, title, children }: WindowProps & { children: ReactNode }) {
  const t = useT('common');
  const focus = useFocusBack();
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className={OVERLAY} />
        <RDialog.Content
          onOpenAutoFocus={(e) => {
            focus.onOpenAutoFocus();
            e.preventDefault();
            const panel = e.currentTarget as HTMLElement;
            const first = panel.querySelector<HTMLElement>(':scope > div :is(input, select, textarea, button)');
            (first ?? panel).focus();
          }}
          onCloseAutoFocus={focus.onCloseAutoFocus}
          aria-describedby={undefined}
          className={cn(PANEL, 'top-[8vh] flex max-h-[84vh] max-w-[520px] flex-col')}
        >
          <header className="flex items-center justify-between gap-3 py-2.5 pr-2.5 pl-5">
            <RDialog.Title className="heading">{title}</RDialog.Title>
            <RDialog.Close asChild>
              <IconButton label={t('close')}>
                <XIcon size={16} weight="bold" />
              </IconButton>
            </RDialog.Close>
          </header>
          <div className="min-h-0 overflow-y-auto px-5 pt-1 pb-5">{children}</div>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

/** Before what cannot be undone. `action` names the effect: "Erase", "Remove". */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  text,
  action,
  loading,
  onConfirm,
}: WindowProps & { text: string; action: string; loading?: boolean; onConfirm: () => void }) {
  const t = useT('common');
  const focus = useFocusBack();
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={OVERLAY} />
        <AlertDialog.Content {...focus} className={cn(PANEL, 'top-[24vh] max-w-[400px] p-5')}>
          <AlertDialog.Title className="heading wrap-anywhere">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-soft wrap-anywhere">{text}</AlertDialog.Description>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>{t('cancel')}</Button>
            </AlertDialog.Cancel>
            <Button variant="danger" loading={loading} onClick={onConfirm}>
              {action}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
