/** Framing a picture: which square of it becomes the avatar. */

export interface Size {
  width: number;
  height: number;
}
/** In pixels of the picture. */
export interface Crop {
  x: number;
  y: number;
  side: number;
}
/** On the frame, as a fraction of its side: 0 is its left or its top, 1 the opposite edge. */
export interface Point {
  x: number;
  y: number;
}

export const MAX_ZOOM = 6;

const between = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);
const widest = (p: Size) => Math.min(p.width, p.height);

/** A frame never leaves the picture: an avatar has no empty band. */
const inside = (p: Size, { x, y, side }: Crop): Crop => ({
  x: between(x, 0, p.width - side),
  y: between(y, 0, p.height - side),
  side,
});

export function centered(p: Size): Crop {
  const side = widest(p);
  return { x: (p.width - side) / 2, y: (p.height - side) / 2, side };
}

/** 1 when the frame is as large as the picture allows. */
export const zoomOf = (p: Size, c: Crop) => widest(p) / c.side;

/** The picture follows the hand: to the right, the frame goes to the left of it. */
export const move = (p: Size, c: Crop, dx: number, dy: number) =>
  inside(p, { ...c, x: c.x - dx * c.side, y: c.y - dy * c.side });

/** What is under `at` stays there. */
export function zoomTo(p: Size, c: Crop, zoom: number, at: Point = { x: 0.5, y: 0.5 }): Crop {
  const side = widest(p) / between(zoom, 1, MAX_ZOOM);
  return inside(p, { x: c.x + at.x * (c.side - side), y: c.y + at.y * (c.side - side), side });
}

/** The mouse or a finger moves the picture; two fingers also zoom. Same fingers in `from` and `to`. */
export function drag(p: Size, c: Crop, from: Point[], to: Point[]): Crop {
  const [a, b] = [middle(from), middle(to)];
  const moved = move(p, c, b.x - a.x, b.y - a.y);
  return from.length < 2 ? moved : zoomTo(p, moved, (zoomOf(p, c) * spread(to)) / (spread(from) || 1), b);
}

const middle = (l: Point[]): Point => ({
  x: l.reduce((s, q) => s + q.x, 0) / l.length,
  y: l.reduce((s, q) => s + q.y, 0) / l.length,
});
const spread = ([a, b]: Point[]) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);
