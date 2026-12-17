// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let workers: FakeWorker[];
let scripts: string[];
class FakeWorker extends EventTarget {
  terminated = 0;
  constructor() { super(); workers.push(this); }
  // As in a browser, an assigned handler runs in the order it was assigned.
  set onmessage(handler: (event: Event) => void) { this.addEventListener('message', handler); }
  terminate() { this.terminated++; }
}
/** A fresh page: the choice to give up on threads lasts as long as the module. */
const page = async () => { vi.resetModules(); return (await import('./createLiteRtWorker')).createLiteRtWorker; };
const threaded = (index: number) => scripts[index]!.startsWith('self.gimpshopLiteRtThreads = true;');

beforeEach(() => {
  workers = []; scripts = [];
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('crossOriginIsolated', true);
  // jsdom has neither.
  vi.stubGlobal('Blob', class { constructor(parts: string[]) { scripts.push(parts.join('')); } });
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const say = (worker: Worker, data: unknown) => worker.dispatchEvent(new MessageEvent('message', { data }));
/** The worker's script loaded, so its start is no longer timed (createLiteRtWorker.start.test.ts). */
const started = (...each: Worker[]) => { for (const worker of each) say(worker, { liteRtStart: 'ready' }); };

it('asks for threads only where they were requested, on an isolated page', async () => {
  const create = await page();
  create('/w.js'); create('/w.js', { threads: true });
  vi.stubGlobal('crossOriginIsolated', false);
  create('/w.js', { threads: true });
  expect([0, 1, 2].map(threaded)).toEqual([false, true, false]);
});

it('ends a worker whose threads are stuck for a minute, and starts the next one on one thread', async () => {
  const create = await page();
  const worker = create('/w.js', { threads: true }), failed = vi.fn();
  worker.onmessage = vi.fn(); worker.addEventListener('error', failed);
  started(worker);
  say(worker, { liteRtThreads: 'busy' });
  vi.advanceTimersByTime(59_000);
  expect(failed).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1_000);
  expect(failed).toHaveBeenCalledOnce();
  create('/w.js', { threads: true });
  expect(threaded(1)).toBe(false);
});

it('leaves a worker alone that answers, is idle, or was ended by its owner', async () => {
  const create = await page();
  const worker = create('/w.js', { threads: true }), other = create('/w.js', { threads: true }), failed = vi.fn(), heard = vi.fn();
  worker.onmessage = heard;
  for (const each of [worker, other]) each.addEventListener('error', failed);
  started(worker, other);
  say(worker, { liteRtThreads: 'busy' }); vi.advanceTimersByTime(40_000);
  say(worker, { liteRtThreads: 'idle' }); vi.advanceTimersByTime(90_000);
  say(worker, { id: 1 }); say(worker, null);
  say(other, { liteRtThreads: 'busy' }); other.terminate(); vi.advanceTimersByTime(90_000);
  expect(failed).not.toHaveBeenCalled();
  expect(heard).toHaveBeenCalledTimes(2);
  expect((other as unknown as FakeWorker).terminated).toBe(1);
});

it('gives up on threads when a run on them fails', async () => {
  const create = await page();
  const worker = create('/w.js', { threads: true }), failed = vi.fn();
  worker.addEventListener('error', failed);
  say(worker, { liteRtThreads: 'failed' });
  expect(failed).toHaveBeenCalledOnce();
  create('/w.js', { threads: true });
  expect(threaded(1)).toBe(false);
});
