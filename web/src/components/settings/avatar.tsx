'use client';

import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/controls';
import { ActorAvatar } from '@/components/ui/display';
import { Dialog, focusLost } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useDeleteAvatar, useSetAvatar } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useT } from '@/lib/i18n';
import type { User } from '@/lib/types';
import { type Crop, centered, drag, MAX_ZOOM, move, type Point, type Size, zoomOf, zoomTo } from './crop';

/** Side of what is sent: the largest tile is 64 px, on a screen that has three pixels for one. */
const SIDE = 256;

interface Picture extends Size {
  /** Address of the file inside this tab. */
  url: string;
  image: HTMLImageElement;
}

/** `null` when the browser cannot read it as a picture. Its sizes already follow the orientation the camera wrote. */
async function read(file: File): Promise<Picture | null> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  const readable = await image.decode().then(
    () => image.naturalWidth > 0,
    () => false,
  );
  if (readable) return { url, image, width: image.naturalWidth, height: image.naturalHeight };
  URL.revokeObjectURL(url);
  return null;
}

/** Drawn again from its pixels: small, and without what the file says of the place and the camera. */
async function cut({ image }: Picture, { x, y, side }: Crop): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#ffffff';
  pen.fillRect(0, 0, SIDE, SIDE);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(image, x, y, side, side, 0, 0, SIDE, SIDE);
  const as = (type: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9));
  // A browser that cannot write WebP gives a PNG instead.
  const webp = await as('image/webp');
  const blob = webp?.type === 'image/webp' ? webp : await as('image/jpeg');
  if (!blob) throw new Error('the picture could not be encoded');
  return blob;
}

/** The picture of a person and what they can do with it. `children`: the choice of a color, for those who have none. */
export function AvatarField({ me, children }: { me: User; children: ReactNode }) {
  const t = useT('settings.account');
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const refusal = useRef<() => void>(undefined);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const [over, setOver] = useState(false);
  const remove = useDeleteAvatar();

  const take = async (file: File) => {
    setReading(true);
    const next = await read(file);
    setReading(false);
    refusal.current?.();
    if (!next) {
      refusal.current = toast.error(noteText({ code: 'picture_unsupported', params: {} }));
      return;
    }
    // A dropped or pasted file comes from nowhere, and Safari does not focus a button that is clicked: the dialog gives
    // the focus back to where it was.
    if (focusLost()) button.current?.focus({ preventScroll: true });
    setPicture(next);
    setOpen(true);
  };
  useEffect(() => () => void (picture && URL.revokeObjectURL(picture.url)), [picture]);

  // On the whole page: a file dropped beside the tile would otherwise replace the app in this tab.
  const receive = useEffectEvent((e: Event, data: DataTransfer | null) => {
    const file = data?.files[0];
    const typing =
      e.type === 'paste' &&
      e.target instanceof Element &&
      e.target.closest('input, textarea') &&
      data?.types.includes('text/plain');
    if (!file || typing) return;
    e.preventDefault();
    // Another window is in front, such as the one for the password.
    if (open || !document.querySelector('[role=dialog]')) void take(file);
  });
  useEffect(() => {
    const paste = (e: ClipboardEvent) => receive(e, e.clipboardData);
    const drop = (e: DragEvent) => {
      setOver(false);
      receive(e, e.dataTransfer);
    };
    const hover = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      setOver(true);
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setOver(false);
    const gone = new AbortController();
    const { signal } = gone;
    window.addEventListener('paste', paste, { signal });
    window.addEventListener('drop', drop, { signal });
    window.addEventListener('dragover', hover, { signal });
    window.addEventListener('dragleave', leave, { signal });
    return () => gone.abort();
  }, []);

  return (
    <div className="flex items-center gap-4">
      <ActorAvatar
        kind="user"
        id={me.id}
        size={64}
        className={cn('transition-colors duration-150', over && 'outline-2 outline-offset-2 outline-blue')}
      />
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap gap-2">
          <Button ref={button} loading={reading} onClick={() => input.current?.click()}>
            {me.avatar ? t('avatarReplace') : t('avatarUpload')}
          </Button>
          {me.avatar && (
            <Button
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => {
                    toast.ok(t('avatarRemoved'));
                    // This button is about to go.
                    button.current?.focus();
                  },
                })
              }
            >
              {t('avatarRemove')}
            </Button>
          )}
        </div>
        {!me.avatar && children}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // Choosing the same file again must count.
          if (file) void take(file);
        }}
      />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('avatarFrame')}
        description={t('avatarFrameHint')}
        className="max-w-[400px]"
      >
        {picture && <Framing key={picture.url} picture={picture} onDone={() => setOpen(false)} />}
      </Dialog>
    </div>
  );
}

const STEP = 0.05;
const KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
  ArrowDown: [0, STEP],
};

function Framing({ picture, onDone }: { picture: Picture; onDone: () => void }) {
  const t = useT('settings.account');
  const c = useT('common');
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const hands = useRef(new Map<number, Point>());
  const [crop, setCrop] = useState(() => centered(picture));
  const send = useSetAvatar();

  const at = (e: { clientX: number; clientY: number }): Point => {
    const box = frame.current!.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  };

  const wheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault();
    const point = at(e);
    // Two fingers on a trackpad arrive as a wheel with Ctrl, in smaller steps. Firefox counts a mouse wheel in lines.
    const turn = e.deltaY * (e.deltaMode ? 16 : 1) * (e.ctrlKey ? 0.01 : 0.002);
    setCrop((now) => zoomTo(picture, now, zoomOf(picture, now) * Math.exp(-turn), point));
  });
  useEffect(() => {
    const el = stage.current!;
    el.focus({ preventScroll: true });
    // Not `onWheel`: React listens without the right to keep the page still.
    const turn = (e: WheelEvent) => wheel(e);
    el.addEventListener('wheel', turn, { passive: false });
    return () => el.removeEventListener('wheel', turn);
  }, []);

  const onPointerMove = (e: PointerEvent) => {
    if (!hands.current.has(e.pointerId)) return;
    const from = [...hands.current.values()];
    hands.current.set(e.pointerId, at(e));
    const to = [...hands.current.values()];
    setCrop((now) => drag(picture, now, from, to));
  };
  const release = (e: PointerEvent) => void hands.current.delete(e.pointerId);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = KEYS[e.key];
    const zoom = { '+': 1.1, '=': 1.1, '-': 1 / 1.1 }[e.key];
    if ((!step && !zoom) || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    setCrop((now) => (step ? move(picture, now, ...step) : zoomTo(picture, now, zoomOf(picture, now) * zoom!)));
  };

  // In sides of the frame, so that the drawing does not depend on its size in pixels.
  const size = (v: number) => `${(v / crop.side) * 100}%`;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate(cut(picture, crop), {
          onSuccess: () => {
            toast.ok(t('avatarSaved'));
            onDone();
          },
        });
      }}
      className="space-y-4 pb-1"
    >
      <div
        ref={stage}
        role="application"
        aria-label={t('avatarFrameLabel')}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrows move the picture.
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          hands.current.set(e.pointerId, at(e));
        }}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        className="flex h-72 cursor-grab touch-none items-center justify-center overflow-hidden rounded-lg bg-wash select-none active:cursor-grabbing"
      >
        {/* White, as `cut` paints under a picture with holes. */}
        <div ref={frame} className="relative size-60 bg-paper">
          <img
            src={picture.url}
            alt=""
            draggable={false}
            className="absolute max-w-none"
            style={{
              width: size(picture.width),
              height: size(picture.height),
              left: size(-crop.x),
              top: size(-crop.y),
            }}
          />
          {/* The corners of the tile, and what stays out of it under one veil. */}
          <div className="absolute inset-0 rounded-[20%] shadow-[0_0_0_2px_var(--color-paper),0_0_0_400px_#f4f4f2cc]" />
        </div>
      </div>
      <label className="flex items-center gap-3 text-[13px] font-[550]">
        {t('avatarZoom')}
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          // By ratios: from 1 to 2 is as long as from 3 to 6.
          value={Math.log(zoomOf(picture, crop)) / Math.log(MAX_ZOOM)}
          aria-valuetext={`${Math.round(zoomOf(picture, crop) * 100)} %`}
          onChange={(e) => {
            const zoom = MAX_ZOOM ** e.target.valueAsNumber;
            setCrop((now) => zoomTo(picture, now, zoom));
          }}
          className="h-8 min-w-0 flex-1 cursor-pointer rounded accent-blue focus-visible:outline-2 focus-visible:outline-blue pointer-coarse:h-10"
        />
      </label>
      <div className="flex justify-end gap-2 pt-1">
        <Button onClick={onDone}>{c('cancel')}</Button>
        <Button type="submit" variant="primary" loading={send.isPending}>
          {t('avatarSave')}
        </Button>
      </div>
    </form>
  );
}
