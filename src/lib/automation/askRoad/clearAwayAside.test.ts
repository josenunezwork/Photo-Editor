import { expect, it, vi } from 'vitest';

import type { Aside, FromAside, ToAside } from './aside';
import { clearAwayAside } from './clearAwayAside';
import type { ClearAsk, ToolPorts } from './contract';
import { lookAside } from './overLookAside';

const photo = { width: 2, height: 1, data: new Uint8ClampedArray(8) }, ask: ClearAsk = { photo, places: [[0, 0, 1, 1]], things: [], keep: [] };
const ports = { cutout: vi.fn(() => Promise.resolve(new Uint8Array(2))), fill: vi.fn(() => Promise.resolve(null)) } as unknown as ToolPorts;
const played = (answer: (said: ToAside, tell: (said: FromAside) => void) => void): Aside & { terminate: ReturnType<typeof vi.fn> } => {
  const worker: Aside & { terminate: ReturnType<typeof vi.fn> } = { onmessage: null, onerror: null, terminate: vi.fn(), postMessage: (said: ToAside) => { answer(said, (data) => { (worker.onmessage as ((event: { data: FromAside }) => void) | null)?.({ data }); }); } };
  return worker;
};

it('hands the finder and the fill to the worker, and ends it when it is done', async () => {
  const worker = played((said, tell) => { if ('start' in said) tell({ call: 1, what: 'fill', given: [photo, new Uint8Array(2)] }); else tell({ done: { ok: false, say: `got ${JSON.stringify(said)}`, usd: 0 } }); });
  const done = await clearAwayAside(() => worker)(ask, ports, new AbortController().signal);
  expect([!done.ok && done.say, worker.terminate.mock.calls.length]).toEqual(['got {"answers":1,"value":null}', 1]);
});

it('asks the steps of the fill on the page too, and tells the worker whether there are any', async () => {
  const grounds = vi.fn(() => Promise.resolve(null)), starts: unknown[] = [], roles = new Uint8Array(2), { signal } = new AbortController();
  const worker = (): Aside => played((said, tell) => { if ('start' in said) { starts.push((said.start as { hasSteps: boolean }).hasSteps); tell({ call: 1, what: 'grounds', given: [photo, roles, null] }); } else tell({ done: { ok: false, say: JSON.stringify(said), usd: 0 } }); });
  const done = await clearAwayAside(worker)(ask, { ...ports, fill: Object.assign(() => Promise.resolve(null), { steps: { grounds, smooth: grounds } }) }, signal);
  expect([!done.ok && done.say, grounds.mock.calls]).toEqual(['{"answers":1,"value":null}', [[photo, roles, null, signal]]]);
  await clearAwayAside(() => played((said, tell) => { if ('start' in said) starts.push((said.start as { hasSteps: boolean }).hasSteps); tell({ done: { ok: false, say: '', usd: 0 } }); }))(ask, ports, signal);
  expect(starts).toEqual([true, false]);
});

it('stops at once, and the worker with it', async () => {
  const worker = played(() => undefined), stop = new AbortController(), run = clearAwayAside(() => worker)(ask, ports, stop.signal);
  stop.abort(new Error('stopped'));
  await expect(run).rejects.toThrow('stopped');
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});

it('looks over a finished picture aside too, and asks the same two models through the page', async () => {
  const small = vi.fn(() => Promise.resolve('small says')), large = vi.fn(() => Promise.resolve(null)), looked = { name: 'a.png', doubts: [], close: { places: [], isPair: false, ground: null } }, one = { name: 'a.png', now: photo, before: null, given: null, known: '' };
  const worker = played((said, tell) => { if ('start' in said) tell({ call: 1, what: 'small', given: [{ words: 'q' }] }); else if (said.answers === 1) tell({ call: 2, what: 'large', given: [{ words: 'q' }] }); else tell({ done: { looked, now: null } }); });
  const done = await lookAside(() => worker).over({ wish: 'w', one, known: '', pictures: 1, given: [], canMend: false }, small, large, new AbortController().signal);
  expect([done.looked, small.mock.calls.length, large.mock.calls.length, worker.terminate.mock.calls.length]).toEqual([looked, 1, 1, 1]);
});
