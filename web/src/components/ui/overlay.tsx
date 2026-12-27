'use client';

import { XIcon } from '@phosphor-icons/react';
import { AlertDialog, DropdownMenu, Dialog as RDialog } from 'radix-ui';
import { type ReactNode, useRef } from 'react';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Button, IconButton } from './controls';

/** `<Menu trigger={<IconButton …/>}><MenuItem onSelect={…}>…</MenuItem></Menu>` */
export const Menu = ({ trigger, children }: { trigger: ReactNode; children: ReactNode }) => (
  <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        loop
        align="end"
        sideOffset={4}
        collisionPadding={12}
        // The focus goes back to the button, unless the choice has opened a window, which has taken it.
        onCloseAutoFocus={(e) => document.querySelector('[role$=dialog]') && e.preventDefault()}
        className="z-50 min-w-52 origin-(--radix-popper-transform-origin) rounded-[10px] bg-paper p-1 shadow-pop outline-none data-[state=closed]:animate-fade-out data-[state=open]:animate-pop"
      >
        {children}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>
);

/** `href`: the item is a link that saves a file. */
export function MenuItem({
  icon,
  danger,
  href,
  onSelect,
  children,
}: {
  icon: ReactNode;
  danger?: boolean;
  href?: string;
  onSelect?: () => void;
  children: ReactNode;
}) {
  const inside = (
    <>
      <span className={danger ? undefined : 'text-soft'}>{icon}</span>
      {children}
    </>
  );
  return (
    <DropdownMenu.Item
      asChild={!!href}
      onSelect={onSelect}
      className={cn(
        'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 text-[16px] outline-none select-none data-[highlighted]:bg-hover',
        danger && 'text-red data-[highlighted]:bg-red-wash',
      )}
    >
      {href ? (
        <a href={href} download>
          {inside}
        </a>
      ) : (
        inside
      )}
    </DropdownMenu.Item>
  );
}

const OVERLAY = 'fixed inset-0 z-50 bg-[#0f0f0f66] data-[state=closed]:animate-fade-out data-[state=open]:animate-fade';
const PANEL =
  'fixed inset-x-0 z-50 mx-auto w-[calc(100vw-24px)] rounded-[14px] bg-paper shadow-dialog outline-none data-[state=closed]:animate-fade-out data-[state=open]:animate-pop';

/** Our windows open from a state, not from a trigger, so Radix does not know where the focus was: it goes back there. */
function useFocusBack() {
  const from = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      const focused = document.activeElement as HTMLElement | null;
      // The item of a menu leaves with it: the button that opens the menu is still there.
      const menu = focused?.closest('[role=menu]');
      from.current = menu ? document.getElementById(menu.getAttribute('aria-labelledby') ?? '') : focused;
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

/** A window for a short form. Its first control takes the focus: no `autoFocus` inside. */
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
            const first = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(
              ':scope > div :is(input, select, textarea, button)',
            );
            if (first) e.preventDefault(), first.focus();
          }}
          onCloseAutoFocus={focus.onCloseAutoFocus}
          aria-describedby={undefined}
          className={cn(PANEL, 'top-[8vh] flex max-h-[84vh] max-w-[520px] flex-col')}
        >
          <header className="flex items-center justify-between gap-3 py-3 pr-3 pl-6">
            <RDialog.Title className="text-[20px] font-semibold">{title}</RDialog.Title>
            <RDialog.Close asChild>
              <IconButton label={t('close')}>
                <XIcon size={18} weight="bold" />
              </IconButton>
            </RDialog.Close>
          </header>
          <div className="min-h-0 overflow-y-auto px-6 pt-1 pb-6">{children}</div>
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
        <AlertDialog.Content {...focus} className={cn(PANEL, 'top-[24vh] max-w-[440px] p-6')}>
          <AlertDialog.Title className="text-[20px] font-semibold wrap-anywhere">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-soft wrap-anywhere">{text}</AlertDialog.Description>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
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
