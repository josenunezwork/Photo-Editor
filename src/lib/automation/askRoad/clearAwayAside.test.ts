import { expect, it, vi } from 'vitest';

import type { ClearAsk, ToolPorts } from './contract';
import { clearAwayAside, type ClearWorker, type ToClearPage, type ToClearWorker } from './clearAwayAside';

const photo = { width: 2, height: 1, data: new Uint8ClampedArray(8) }, ask: ClearAsk = { photo, places: [[0, 0, 1, 1]], things: [], keep: [] };
const ports = { cutout: vi.fn(() => Promise.resolve(new Uint8Array(2))), fill: vi.fn(() => Promise.resolve(null)) } as unknown as ToolPorts;
const played = (answer: (said: ToClearWorker, tell: (said: ToClearPage) => void) => void): ClearWorker & { terminate: ReturnType<typeof vi.fn> } => {
  const worker: ClearWorker & { terminate: ReturnType<typeof vi.fn> } = { onmessage: null, onerror: null, terminate: vi.fn(), postMessage: (said: ToClearWorker) => { answer(said, (data) => { (worker.onmessage as ((event: { data: ToClearPage }) => void) | null)?.({ data }); }); } };
  return worker;
};

it('hands the finder and the fill to the worker, and ends it when it is done', async () => {
  const worker = played((said, tell) => { if ('start' in said) tell({ call: 1, what: 'fill', given: [photo, new Uint8Array(2)] }); else tell({ done: { ok: false, say: `got ${JSON.stringify(said)}`, usd: 0 } }); });
  const done = await clearAwayAside(() => worker)(ask, ports, new AbortController().signal);
  expect([!done.ok && done.say, worker.terminate.mock.calls.length]).toEqual(['got {"answers":1,"value":null}', 1]);
});

it('stops at once, and the worker with it', async () => {
  const worker = played(() => undefined), stop = new AbortController(), run = clearAwayAside(() => worker)(ask, ports, stop.signal);
  stop.abort(new Error('stopped'));
  await expect(run).rejects.toThrow('stopped');
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});
