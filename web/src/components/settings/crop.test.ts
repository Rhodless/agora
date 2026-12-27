import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Crop, centered, drag, MAX_ZOOM, move, type Size, zoomOf, zoomTo } from './crop.ts';

const wide = { width: 4000, height: 3000 };
const near = (got: Crop, want: Crop) =>
  (['x', 'y', 'side'] as const).forEach((k) =>
    assert.ok(Math.abs(got[k] - want[k]) < 1e-6, `${k}: ${got[k]}, not ${want[k]}`),
  );
const fits = (p: Size, c: Crop) =>
  c.x >= 0 && c.y >= 0 && c.x + c.side <= p.width + 1e-6 && c.y + c.side <= p.height + 1e-6;

test('a picture starts centered, as large as it can be', () => {
  assert.deepEqual(centered(wide), { x: 500, y: 0, side: 3000 });
  assert.deepEqual(centered({ width: 30, height: 90 }), { x: 0, y: 30, side: 30 });
  assert.equal(zoomOf(wide, centered(wide)), 1);
});

test('the picture follows the hand and stops at its edges', () => {
  near(move(wide, centered(wide), 0.1, 0), { x: 200, y: 0, side: 3000 });
  near(move(wide, centered(wide), 1, 1), { x: 0, y: 0, side: 3000 });
  near(move(wide, centered(wide), -1, -1), { x: 1000, y: 0, side: 3000 });
});

test('zooming keeps the point under the pointer, within limits', () => {
  near(zoomTo(wide, centered(wide), 2), { x: 1250, y: 750, side: 1500 });
  const at = { x: 0.25, y: 0.75 };
  const before = zoomTo(wide, centered(wide), 2);
  const after = zoomTo(wide, before, 3, at);
  assert.ok(Math.abs(before.x + at.x * before.side - (after.x + at.x * after.side)) < 1e-6);
  assert.ok(Math.abs(before.y + at.y * before.side - (after.y + at.y * after.side)) < 1e-6);
  assert.equal(zoomOf(wide, zoomTo(wide, before, 100)), MAX_ZOOM);
  near(zoomTo(wide, before, 0), centered(wide));
});

test('one finger moves, two fingers zoom', () => {
  const start = zoomTo(wide, centered(wide), 2);
  near(drag(wide, start, [{ x: 0.5, y: 0.5 }], [{ x: 0.6, y: 0.5 }]), move(wide, start, 0.1, 0));
  const pinch = drag(
    wide,
    start,
    [
      { x: 0.4, y: 0.5 },
      { x: 0.6, y: 0.5 },
    ],
    [
      { x: 0.3, y: 0.5 },
      { x: 0.7, y: 0.5 },
    ],
  );
  near(pinch, zoomTo(wide, start, 4));
  const together = [
    { x: 0.5, y: 0.5 },
    { x: 0.5, y: 0.5 },
  ];
  assert.ok(fits(wide, drag(wide, start, together, together)), 'two fingers on the same point');
});

test('whatever the gesture, the frame stays in the picture', () => {
  for (const p of [wide, { width: 1, height: 1 }, { width: 5000, height: 2 }, { width: 333, height: 777 }]) {
    let c = centered(p);
    for (let i = 0; i < 200; i++) {
      c =
        i % 3
          ? move(p, c, Math.sin(i), Math.cos(i * 7))
          : zoomTo(p, c, 1 + ((i * 13) % 80) / 10, { x: (i % 5) / 4, y: (i % 7) / 6 });
      assert.ok(fits(p, c), JSON.stringify({ p, c }));
    }
  }
});
