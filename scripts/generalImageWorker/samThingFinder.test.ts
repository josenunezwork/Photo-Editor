import { expect, it, vi } from 'vitest';

import type { Sam31Request, Sam31Response } from '@/lib/segmentation/sam31Protocol';

import { samThingFinder } from './samThingFinder';

const part = { width: 4, height: 2, data: new Uint8ClampedArray(32).fill(200) }, box = { left: 1, top: -1, right: 3, bottom: 2 };

it('asks in the box as shares of the part, and hands the outlines on', async () => {
  const segment = vi.fn((_request: Sam31Request, _signal: AbortSignal) => Promise.resolve({ masks: [{ alpha8Base64: Buffer.from([255, 0, 0, 0, 0, 0, 0, 255]).toString('base64'), score: 0.9 }] } as unknown as Sam31Response));
  const finds = await samThingFinder({ segment }).inBox(part, box, new AbortController().signal);
  expect(segment.mock.calls[0]![0]).toMatchObject({ mode: 'interactive', source: { width: 4, height: 2 }, prompts: { box: [[0.25, 0], [0.75, 1]] } });
  expect(finds).toEqual({ outlines: [{ alpha: Uint8Array.from([255, 0, 0, 0, 0, 0, 0, 255]), score: 0.9 }] });
});

it('takes a runner that broke off for no answer, but stops when it was told to stop', async () => {
  const sam = samThingFinder({ segment: () => Promise.reject(new Error('gone')) }), stop = new AbortController();
  expect(await sam.inBox(part, box, stop.signal)).toBeNull();
  expect(await sam.byName(part, 'jar', stop.signal)).toBeNull();
  stop.abort();
  await expect(sam.inBox(part, box, stop.signal)).rejects.toThrow();
});

it('lets cuts that run side by side wait for each other, also after one that broke off', async () => {
  let open = 0, most = 0, asked = 0;
  const runner = { segment: async () => { asked += 1; open += 1; most = Math.max(most, open); const isFirst = asked === 1; await new Promise((done) => { setTimeout(done, 5); }); open -= 1; if (isFirst) throw new Error('gone'); return { masks: [] } as unknown as Sam31Response; } }, { signal } = new AbortController();
  const all = await Promise.all([samThingFinder(runner).inBox(part, box, signal), samThingFinder(runner).byName(part, 'jar', signal), samThingFinder(runner).inBox(part, box, signal)]);
  expect(most).toBe(1);
  expect(all.map((one) => one?.outlines.length ?? null)).toEqual([null, 0, 0]);
});
