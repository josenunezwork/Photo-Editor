import { expect, it } from 'vitest';

import { edgeFromPhoto } from './inFrontEdge';

it('leaves no pale rim where the found shape reaches past a dark thing on a light wall', async () => {
  const size = 400, radius = 100, reach = 5;
  const data = new Uint8Array(size * size * 4), found = new Float32Array(size * size);
  const from = (at: number) => Math.hypot(at % size - size / 2, Math.floor(at / size) - size / 2);
  for (let at = 0; at < found.length; at += 1) {
    const inside = Math.max(0, Math.min(1, radius - from(at) + 0.5));
    [30, 50, 110].forEach((dark, c) => { data[at * 4 + c] = Math.round(dark * inside + 235 * (1 - inside)); });
    data[at * 4 + 3] = 255;
    found[at] = Math.max(0, Math.min(1, (radius + reach - from(at)) / 4 + 0.5));
  }
  const edge = await edgeFromPhoto(found, { width: size, height: size, data }, [0, 0, 0], new AbortController().signal);
  let rim = 0, thing = 1;
  for (let at = 0; at < edge.length; at += 1) {
    if (from(at) > radius + 2) rim = Math.max(rim, edge[at]!);
    if (from(at) < radius - 2) thing = Math.min(thing, edge[at]!);
  }
  expect(rim).toBeLessThan(0.05);
  expect(thing).toBeGreaterThan(0.95);
});

it('stops promptly when aborted mid-run', async () => {
  const size = 240, data = new Uint8Array(size * size * 4).fill(220), found = new Float32Array(size * size);
  for (let y = 40; y < 200; y += 1) for (let x = 40; x < 200; x += 1) {
    found[y * size + x] = 1;
    const p = (y * size + x) * 4;
    data[p] = 40; data[p + 1] = 60; data[p + 2] = 90;
  }
  const abort = new AbortController();
  const promise = edgeFromPhoto(found, { width: size, height: size, data }, null, abort.signal);
  abort.abort(new DOMException('Cancelled', 'AbortError'));
  await expect(promise).rejects.toThrow();
});
