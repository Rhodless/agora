'use client';

import { CaretRightIcon, CheckIcon, XIcon } from '@phosphor-icons/react';
import { AlertDialog, DropdownMenu, Dialog as RDialog, Popover as RPopover, Tooltip } from 'radix-ui';
import { type ReactNode, useId, useRef, useState } from 'react';
import { useMedia } from '@/lib/client/use-media';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Button, HIT } from './controls';

const POP =
  'z-50 rounded-lg bg-paper shadow-pop outline-none origin-(--radix-popper-transform-origin) data-[state=open]:animate-pop data-[state=closed]:animate-pop-out';

/**
 * A menu leaves the page after its fade, and gives the focus back to its button without scrolling to it: the choice may
 * have moved its row to the other end of the list. If the focus went elsewhere (a field or a dialog it opened, a click
 * outside), it stays there.
 */
function useKeptFocus() {
  const left = useRef(false);
  return {
    onInteractOutside: () => void (left.current = true),
    onCloseAutoFocus: (e: Event) => {
      e.preventDefault();
      if (!left.current && focusLost()) buttonOf(e.currentTarget as HTMLElement)?.focus({ preventScroll: true });
      left.current = false;
    },
  };
}
/** Menus and pickers are named by the button that opens them. */
const buttonOf = (pop: Element) => document.getElementById(pop.getAttribute('aria-labelledby') ?? '');
export const focusLost = () => !document.activeElement || document.activeElement === document.body;

/**
 * For a window opened by a state: Radix only gives the focus back to a trigger, and it has none.
 * The origin is read during the render that opens it, before an `autoFocus` replaces it. Pass it to `onCloseAutoFocus`.
 */
export function useReturnFocus(open: boolean) {
  const [last, setLast] = useState<{ open: boolean; origin: (HTMLElement | null | undefined)[] }>({
    open: false,
    origin: [],
  });
  if (open !== last.open) setLast({ open, origin: open ? focusOrigin() : last.origin });
  return (e: Event) => {
    e.preventDefault();
    for (const el of last.origin) if (focusLost()) el?.focus({ preventScroll: true });
  };
}

/**
 * The focused element, or the button of the menu or picker that holds it; then the row around it, in case it is gone.
 */
function focusOrigin() {
  const focused = document.activeElement as HTMLElement | null;
  const pop = focused?.closest('[data-radix-popper-content-wrapper]')?.firstElementChild;
  const from = pop ? buttonOf(pop) : focused;
  return [from, from?.parentElement?.closest<HTMLElement>('[tabindex]')];
}

/** Dark tooltip. `<TooltipProvider>` is mounted once, in providers.tsx. */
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

/** Named by its trigger, which must therefore pass its `id` on to a button. */
export function Popover({
  trigger,
  children,
  open,
  onOpenChange,
  align = 'start',
  side = 'bottom',
  className,
}: {
  trigger: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom' | 'left' | 'right';
  className?: string;
}) {
  const id = useId();
  const keptFocus = useKeptFocus();
  return (
    <RPopover.Root open={open} onOpenChange={onOpenChange}>
      <RPopover.Trigger id={id} asChild>
        {trigger}
      </RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content
          aria-labelledby={id}
          align={align}
          side={side}
          sideOffset={5}
          collisionPadding={10}
          {...keptFocus}
          className={cn(POP, 'p-1', className)}
        >
          {children}
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

/** Look of a menu, for the few that are not a `Menu`. */
export const MENU = cn(POP, 'max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto p-1');

/** Dropdown menu: `<Menu trigger={<IconButton …/>}><MenuItem onSelect>…</MenuItem></Menu>` */
export function Menu({
  trigger,
  children,
  align = 'start',
  className,
}: {
  trigger: ReactNode;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  className?: string;
}) {
  const keptFocus = useKeptFocus();
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          loop
          align={align}
          sideOffset={5}
          collisionPadding={10}
          {...keptFocus}
          className={cn(MENU, className)}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const ITEM =
  'flex min-h-7 items-center gap-2 rounded-md px-2 py-1 text-sm outline-none pointer-coarse:min-h-10 select-none data-[disabled]:text-faint data-[highlighted]:bg-hover data-[state=open]:bg-hover';
const ItemIcon = ({ children, danger }: { children: ReactNode; danger?: boolean }) => (
  <span className={cn('flex w-4 shrink-0 justify-center', danger ? 'text-red' : 'text-soft')}>{children}</span>
);

/** `checked` makes it one choice among several: say `false` on the others, so that a screen reader knows. */
export function MenuItem({
  icon,
  children,
  hint,
  checked,
  danger,
  onSelect,
  disabled,
}: {
  icon?: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  checked?: boolean;
  danger?: boolean;
  onSelect?: (e: Event) => void;
  disabled?: boolean;
}) {
  const p = { disabled, onSelect, className: cn(ITEM, danger && 'text-red data-[highlighted]:bg-red-wash') };
  const inside = (
    <>
      {icon && <ItemIcon danger={danger}>{icon}</ItemIcon>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="text-xs text-faint">{hint}</span>}
      {checked && <CheckIcon size={14} weight="bold" className="shrink-0 text-ink" />}
    </>
  );
  return checked === undefined ? (
    <DropdownMenu.Item {...p}>{inside}</DropdownMenu.Item>
  ) : (
    <DropdownMenu.CheckboxItem checked={checked} {...p}>
      {inside}
    </DropdownMenu.CheckboxItem>
  );
}

/** Item that opens a second menu beside the first, or over it on a phone, where there is no room beside. */
export function SubMenu({
  icon,
  label,
  hint,
  children,
}: {
  icon?: ReactNode;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const narrow = useMedia('(max-width: 767px)');
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={ITEM}>
        {icon && <ItemIcon>{icon}</ItemIcon>}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {hint && <span className="text-xs text-faint">{hint}</span>}
        <CaretRightIcon size={12} weight="bold" className="shrink-0 text-icon" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          loop
          sideOffset={narrow ? -120 : 4}
          alignOffset={-4}
          collisionPadding={10}
          className={cn(POP, 'max-h-(--radix-dropdown-menu-content-available-height) min-w-40 overflow-y-auto p-1')}
        >
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}
export const MenuSeparator = () => <DropdownMenu.Separator className="mx-2 my-1 h-px bg-line" />;
export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <DropdownMenu.Label className="px-2 pt-1.5 pb-1 text-xs font-[550] text-faint">{children}</DropdownMenu.Label>
);

/**
 * A dialog opens on its first control, not on the cross that closes it. An `autoFocus` inside wins: Radix does not ask
 * then.
 */
const focusInside = (e: Event) => {
  const first = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(
    ':scope > :not(header) :is(button, input, textarea, select, a[href], [tabindex="0"]):not(:disabled)',
  );
  if (!first) return;
  e.preventDefault();
  first.focus();
};

const OVERLAY = 'fixed inset-0 z-50 bg-[#0f0f0f66] data-[state=open]:animate-fade data-[state=closed]:animate-fade-out';
const PANEL =
  'fixed inset-x-0 top-[14vh] z-50 mx-auto flex max-h-[76vh] w-[calc(100vw-24px)] flex-col rounded-xl bg-paper shadow-dialog outline-none data-[state=open]:animate-dialog data-[state=closed]:animate-dialog-out';

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const t = useT('common');
  const returnFocus = useReturnFocus(open);
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className={OVERLAY} />
        <RDialog.Content
          onOpenAutoFocus={focusInside}
          onCloseAutoFocus={returnFocus}
          className={cn(PANEL, 'max-w-[480px]', className)}
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <header className="flex items-start gap-3 px-5 pt-4 pb-1">
            <div className="min-w-0 flex-1">
              <RDialog.Title className="text-base font-semibold">{title}</RDialog.Title>
              {description && (
                <RDialog.Description className="mt-0.5 text-sm text-soft">{description}</RDialog.Description>
              )}
            </div>
            <RDialog.Close
              aria-label={t('close')}
              className={cn(
                HIT,
                '-mr-1.5 inline-flex size-7 items-center justify-center rounded-md text-soft hover:bg-hover hover:text-ink',
              )}
            >
              <XIcon size={14} weight="bold" />
            </RDialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">{children}</div>
          {footer && <footer className="flex flex-wrap justify-end gap-2 px-5 pt-1 pb-4">{footer}</footer>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

/** Confirmation of an action. `action` names the effect: "Delete", "Stop the debate". Never window.confirm. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  action,
  danger = true,
  loading,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: ReactNode;
  action: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  /** A choice to make before confirming. */
  children?: ReactNode;
}) {
  const t = useT('common');
  const returnFocus = useReturnFocus(open);
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={OVERLAY} />
        <AlertDialog.Content onCloseAutoFocus={returnFocus} className={cn(PANEL, 'top-[26vh] max-w-[400px] p-5')}>
          <AlertDialog.Title className="text-base font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-1 text-sm text-soft">{description}</AlertDialog.Description>
          {children}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>{t('cancel')}</Button>
            </AlertDialog.Cancel>
            <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
              {action}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
