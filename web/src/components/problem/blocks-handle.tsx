'use client';

import { DotsSixVerticalIcon, PlusIcon } from '@phosphor-icons/react';
import { Selection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Editor } from '@tiptap/react';
import { DropdownMenu } from 'radix-ui';
import { type PointerEvent, useEffect, useEffectEvent, useRef, useState } from 'react';
import { MENU, Tip } from '@/components/ui/overlay';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { addWithMenu, BlockItems } from './blocks';
import { blocksAt, isItem, isList, lastPlace, move, type Range } from './blocks-move';
import { FORMATTING } from './toolbar';

const boxOf = (view: EditorView, pos: number) => (view.nodeDOM(pos) as HTMLElement).getBoundingClientRect();

/** The block at a height of the screen: the closest one when it falls between two. */
function blockAt(view: EditorView, y: number, start = 0): Range {
  const $start = view.state.doc.resolve(start);
  const { parent } = $start;
  let [low, high] = [0, parent.childCount - 1];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (y > (boxOf(view, $start.posAtIndex(mid)).bottom + boxOf(view, $start.posAtIndex(mid + 1)).top) / 2)
      low = mid + 1;
    else high = mid;
  }
  const [node, from] = [parent.child(low), $start.posAtIndex(low)];
  if (isList(node)) return blockAt(view, y, from + 1);
  if (isItem(node)) {
    let inner: Range | null = null;
    node.forEach((child, offset) => {
      const pos = from + 1 + offset;
      if (isList(child) && y >= boxOf(view, pos).top && y <= boxOf(view, pos).bottom) inner = blockAt(view, y, pos + 1);
    });
    if (inner) return inner;
  }
  return { from, to: from + node.nodeSize };
}

/** Where a block is drawn: its box, its left edge with the bullet, and the middle of its first line. */
function measure(view: EditorView, { from, to }: Range) {
  const { doc } = view.state;
  const $from = doc.resolve(from);
  const first = boxOf(view, from);
  const left = isList($from.parent) ? boxOf(view, $from.before()).left : first.left;
  const last = doc.resolve(to);
  const { right, bottom } = boxOf(view, to - last.nodeBefore!.nodeSize);
  let [node, pos] = [doc.nodeAt(from)!, from];
  while (!node.isTextblock && node.firstChild) [node, pos] = [node.firstChild, pos + 1];
  const line = view.nodeDOM(pos) as HTMLElement;
  const style = getComputedStyle(line);
  const box = line.getBoundingClientRect();
  const middle = node.isTextblock
    ? box.top + parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2
    : (box.top + box.bottom) / 2;
  return { left, right, top: first.top, bottom, middle };
}

/** Where blocks dropped at a height would go, and where to draw the line. */
function placeAt(view: EditorView, y: number) {
  const { doc } = view.state;
  const block = blockAt(view, y);
  const node = doc.nodeAt(block.from)!;
  const box = measure(view, block);
  // Under the first line of an item come the items nested in it.
  let nested: number | null = null;
  if (isItem(node)) node.forEach((child, offset) => void (isList(child) && (nested ??= block.from + 1 + offset)));
  const bottom = nested === null ? box.bottom : boxOf(view, nested).top;
  if (y < (box.top + bottom) / 2) {
    const before = doc.resolve(block.from).nodeBefore;
    const gap = before ? (box.top + boxOf(view, block.from - before.nodeSize).bottom) / 2 : box.top - 2;
    return { pos: block.from, left: box.left, right: box.right, y: gap };
  }
  if (nested !== null) return { pos: nested + 1, left: boxOf(view, nested).left, right: box.right, y: bottom };
  const top = doc.resolve(block.to);
  const pos = top.depth ? block.to : Math.min(block.to, lastPlace(doc));
  const after = pos === block.to ? top.nodeAfter : null;
  return {
    pos,
    left: box.left,
    right: box.right,
    y: pos < block.to ? box.top - 2 : after ? (bottom + boxOf(view, block.to).top) / 2 : bottom + 2,
  };
}

interface Shown {
  range: Range;
  left: number;
  middle: number;
  box: { left: number; top: number; width: number; height: number };
}

/** In the margin of the block under the mouse: "+" adds one below, the grip moves it and opens its menu. */
export function Handle({ editor }: { editor: Editor }) {
  const t = useT('problem');
  const root = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Read by the listeners, which live as long as the editor.
  const now = useRef({ shown, busy: false });
  now.current = { shown, busy: open || dragging };
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);

  const show = useEffectEvent((range: Range | null) => {
    if (!range) return setShown(null);
    const { left, top, right, bottom, middle } = measure(editor.view, range);
    const frame = root.current!.parentElement!.getBoundingClientRect();
    const x = left - frame.left;
    const y = top - frame.top;
    const next = {
      range,
      left: x,
      middle: middle - frame.top,
      box: { left: x, top: y, width: right - left, height: bottom - top },
    };
    setShown((s) => (JSON.stringify(s) === JSON.stringify(next) ? s : next));
  });

  /** The blocks selected together move together. */
  const target = (range: Range) => {
    const { selection } = editor.state;
    const all = selection.empty ? null : blocksAt(selection);
    return all && all.from <= range.from && all.to >= range.to ? all : range;
  };

  useEffect(() => {
    const frame = root.current!.parentElement!;
    const onMove = (e: globalThis.PointerEvent) => {
      // A pressed button is a selection in progress.
      if (now.current.busy || e.pointerType !== 'mouse' || e.buttons || root.current!.contains(e.target as Element))
        return;
      const { top, bottom } = editor.view.dom.getBoundingClientRect();
      show(e.clientY < top || e.clientY > bottom ? null : blockAt(editor.view, e.clientY));
    };
    const onLeave = () => now.current.busy || setShown(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || !(e.metaKey || e.ctrlKey) || e.altKey) return;
      const range = blocksAt(editor.state.selection);
      if (!range) return;
      e.preventDefault();
      show(range);
      setOpen(true);
    };
    const onChange = ({ transaction: { docChanged, mapping } }: { transaction: Transaction }) => {
      const range = now.current.shown?.range;
      if (!docChanged || !range) return;
      const moved = { from: mapping.map(range.from, 1), to: mapping.map(range.to, -1) };
      const { busy } = now.current;
      // While someone types here, the margin stays quiet until the mouse moves again. Under the mouse, it waits for a click.
      if (moved.from >= moved.to || (!busy && editor.isFocused && !root.current!.matches(':hover'))) {
        stop.current?.();
        setOpen(false);
        setShown(null);
      } else show(moved);
    };
    const { dom } = editor.view;
    frame.addEventListener('pointermove', onMove);
    frame.addEventListener('pointerleave', onLeave);
    dom.addEventListener('keydown', onKey);
    editor.on('transaction', onChange);
    // The column changes width with the chat: the lines wrap elsewhere.
    const size = new ResizeObserver(() => now.current.shown && !now.current.busy && setShown(null));
    size.observe(dom);
    return () => {
      stop.current?.();
      size.disconnect();
      frame.removeEventListener('pointermove', onMove);
      frame.removeEventListener('pointerleave', onLeave);
      dom.removeEventListener('keydown', onKey);
      editor.off('transaction', onChange);
    };
  }, [editor]);

  const add = () => {
    addWithMenu(editor, now.current.shown!.range);
    setShown(null);
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    // The text keeps its focus and its selection; the menu opens on click, once we know this is not a drag.
    e.preventDefault();
    dragged.current = false;
    if (e.button || !shown || open) return;
    const { view } = editor;
    const grip = e.currentTarget;
    const frame = root.current!.parentElement!;
    let pane: HTMLElement = frame;
    while (pane.parentElement && !/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    const start = { x: e.clientX, y: e.clientY };
    let last = start;
    let ghost: HTMLElement | null = null;
    let pos: number | null = null;
    let tick = 0;
    const moving = () => target(now.current.shown!.range);

    const draw = () => {
      ghost!.style.transform = `translate(${last.x - start.x}px, ${last.y - start.y}px)`;
      const range = moving();
      const place = placeAt(view, last.y);
      const still = place.pos >= range.from && place.pos <= range.to;
      pos = still ? null : place.pos;
      const box = frame.getBoundingClientRect();
      Object.assign(line.current!.style, {
        display: still ? 'none' : 'block',
        left: `${place.left - box.left}px`,
        width: `${place.right - place.left}px`,
        top: `${place.y - box.top - 1.5}px`,
      });
    };
    const lift = () => {
      dragged.current = true;
      const range = moving();
      const box = measure(view, range);
      ghost = document.createElement('div');
      ghost.className = 'prose page-body pointer-events-none fixed z-50 opacity-40';
      ghost.setAttribute('aria-hidden', 'true');
      Object.assign(ghost.style, {
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.right - box.left}px`,
        minHeight: '0',
      });
      const { parent } = view.state.doc.resolve(range.from);
      const inside = isList(parent)
        ? (view.nodeDOM(view.state.doc.resolve(range.from).before()) as HTMLElement).cloneNode(false)
        : ghost;
      if (inside !== ghost) ghost.append(inside);
      view.state.doc.nodesBetween(range.from, range.to, (_, at, up) => {
        if (up === parent && at >= range.from) inside.appendChild(view.nodeDOM(at)!.cloneNode(true));
        return at < range.from;
      });
      document.body.append(ghost);
      view.dispatch(view.state.tr.setMeta(FORMATTING, 'hide'));
      setDragging(true);
      tick = requestAnimationFrame(scroll);
    };
    /** Close to an edge, the page scrolls under the block. */
    const scroll = () => {
      const { top, bottom } = pane.getBoundingClientRect();
      const by = Math.min(0, last.y - top - 60) || Math.max(0, last.y - bottom + 60);
      if (by) {
        const was = pane.scrollTop;
        pane.scrollTop += Math.sign(by) * Math.min(18, Math.ceil(Math.abs(by) / 4));
        if (pane.scrollTop !== was) draw();
      }
      tick = requestAnimationFrame(scroll);
    };
    const onMove = (m: globalThis.PointerEvent) => {
      last = { x: m.clientX, y: m.clientY };
      if (!ghost && Math.hypot(last.x - start.x, last.y - start.y) < 4) return;
      if (!ghost) lift();
      draw();
    };
    const end = () => {
      if (!stop.current) return;
      stop.current = null;
      cancelAnimationFrame(tick);
      ghost?.remove();
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', drop);
      grip.removeEventListener('lostpointercapture', end);
      window.removeEventListener('keydown', onKey, true);
      setDragging(false);
      if (dragged.current) setShown(null);
    };
    const drop = () => {
      const range = moving();
      const to = pos;
      end();
      if (to === null) return;
      const { tr } = view.state;
      // The keyboard goes with the block: an undo works at once.
      if (!view.hasFocus()) tr.setSelection(Selection.near(tr.doc.resolve(range.from)));
      view.dispatch(move(tr, range, to));
      view.focus();
    };
    const onKey = (k: KeyboardEvent) => {
      if (k.key !== 'Escape' || !ghost) return;
      k.preventDefault();
      k.stopPropagation();
      end();
    };
    stop.current = end;
    grip.setPointerCapture(e.pointerId);
    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', drop);
    grip.addEventListener('lostpointercapture', end);
    window.addEventListener('keydown', onKey, true);
  };

  const button =
    'flex h-6 items-center justify-center rounded-md text-faint transition-colors duration-100 hover:bg-hover hover:text-soft';
  return (
    <>
      {shown && open && (
        <div
          aria-hidden
          className="absolute -z-10 animate-fade rounded-md bg-blue-wash"
          style={{
            left: shown.box.left - 4,
            top: shown.box.top - 2,
            width: shown.box.width + 8,
            height: shown.box.height + 4,
          }}
        />
      )}
      <div
        ref={line}
        aria-hidden
        className="pointer-events-none absolute z-10 h-[3px] rounded-full bg-blue"
        style={{ display: dragging ? undefined : 'none' }}
      />
      <div
        ref={root}
        contentEditable={false}
        // The keyboard has its own ways: the shortcuts, and ⌘/ for the menu.
        className={cn(
          'absolute z-10 flex items-center pointer-coarse:invisible max-sm:invisible',
          shown && !dragging ? 'animate-fade' : 'pointer-events-none opacity-0',
        )}
        style={{ left: (shown?.left ?? 0) - 46, top: (shown?.middle ?? 12) - 12 }}
      >
        <Tip label={t('block.add')} side="top">
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('block.add')}
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={add}
            className={cn(button, 'w-6')}
          >
            <PlusIcon size={16} weight="bold" />
          </button>
        </Tip>
        <DropdownMenu.Root
          modal={false}
          open={open && !!shown}
          onOpenChange={(o) => (setOpen(o), o || editor.view.focus())}
        >
          <Tip label={shown && !dragging ? t('block.grip') : ''} side="top">
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                tabIndex={-1}
                aria-label={t('block.actions')}
                onPointerDown={onPointerDown}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => dragged.current || setOpen((o) => !o)}
                className={cn(
                  button,
                  'w-[18px] cursor-grab touch-none active:cursor-grabbing',
                  open && 'bg-hover text-soft',
                )}
              >
                <DotsSixVerticalIcon size={16} weight="bold" />
              </button>
            </DropdownMenu.Trigger>
          </Tip>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              side="left"
              align="start"
              sideOffset={6}
              collisionPadding={10}
              onCloseAutoFocus={(e) => e.preventDefault()}
              className={MENU}
            >
              {shown && <BlockItems editor={editor} range={target(shown.range)} />}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </>
  );
}
