import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readHandPlan } from '@/lib/hand/contract';
import type { HandPushAnswer, HandPushAsk, HandWorkerAnswer, HandWorkerAsk } from './handWorkerProtocol';

const state = vi.hoisted(() => {
  class FakeWorker<In, Out> {
    onmessage: ((event: MessageEvent<Out>) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    onmessageerror: ((event: MessageEvent) => void) | null = null;
    readonly posted: In[] = [];
    terminated = false;
    postMessage(data: In): void { this.posted.push(data); }
    terminate(): void { this.terminated = true; }
    emit(data: Out): void { this.onmessage?.({ data } as MessageEvent<Out>); }
  }
  return {
    FakeWorker,
    handWorkers: [] as FakeWorker<HandWorkerAsk, HandWorkerAnswer>[],
    pushWorkers: [] as FakeWorker<HandPushAsk, HandPushAnswer>[],
  };
});

vi.mock('./hand.worker?worker', () => ({
  default: class extends state.FakeWorker<HandWorkerAsk, HandWorkerAnswer> {
    constructor() { super(); state.handWorkers.push(this); }
  },
}));
vi.mock('./handLook.worker?worker', () => ({ default: state.FakeWorker }));

import { handCanvasPorts } from './handCanvasPorts';

const photo = () => ({ width: 40, height: 40, data: new Uint8ClampedArray(40 * 40 * 4).fill(180) });
const pushPlan = () => {
  const read = readHandPlan({ strokes: [{ tool: 'push', path: [[5, 20], [35, 20]], to: [[5, 18], [35, 18]] }] }, { width: 40, height: 40 });
  if ('wrong' in read) throw new Error(read.wrong);
  return read.plan;
};

describe('handCanvasPorts push worker lifecycle', () => {
  const origWorker = globalThis.Worker;

  beforeEach(() => {
    state.handWorkers.length = 0;
    state.pushWorkers.length = 0;
    globalThis.Worker = class extends state.FakeWorker<HandPushAsk, HandPushAnswer> {
      constructor() { super(); state.pushWorkers.push(this); }
    } as unknown as typeof Worker;
  });

  afterEach(() => {
    handCanvasPorts.release?.();
    globalThis.Worker = origWorker;
  });

  it('does not send a stale cancelled push reply to a newly restarted hand worker', async () => {
    const p1 = pushPlan(), c1 = new AbortController();
    const run1 = handCanvasPorts.play(photo(), p1, [], c1.signal);
    const w1 = state.handWorkers[0]!;
    const req1 = (w1.posted[0] as Extract<HandWorkerAsk, { kind: 'play' }>).req;
    w1.emit({ kind: 'push', id: 0, req: req1, photo: photo(), stroke: p1.strokes[0]!, scale: 1 });
    expect(state.pushWorkers).toHaveLength(1);

    // Abort job 1 (terminates w1 and pushWorker 1, queuing stale runPush resolution) and immediately start job 2.
    c1.abort();
    const p2 = pushPlan(), c2 = new AbortController();
    const run2 = handCanvasPorts.play(photo(), p2, [], c2.signal);
    const w2 = state.handWorkers[1]!;
    expect(w1.terminated).toBe(true);
    expect(state.pushWorkers[0]!.terminated).toBe(true);

    const req2 = (w2.posted[0] as Extract<HandWorkerAsk, { kind: 'play' }>).req;
    w2.emit({ kind: 'push', id: 0, req: req2, photo: photo(), stroke: p2.strokes[0]!, scale: 1 });
    await Promise.resolve();
    await Promise.resolve();

    // Job 1's stale null reply must never reach w2's live RPC #0.
    expect(w2.posted.filter((m) => m.kind === 'pushed')).toHaveLength(0);

    const done = { say: 'Made it straight.', patch: null, path: p2.strokes[0]!.path };
    state.pushWorkers[1]!.emit({ done });
    await Promise.resolve();
    expect(w2.posted.filter((m) => m.kind === 'pushed')).toEqual([{ kind: 'pushed', id: 0, done }]);
    w2.emit({ kind: 'played', req: req2, works: [{ patch: null, report: { tool: 'push', done: false, say: done.say, path: done.path, numbers: {} } }] });

    expect(await run1).toBeNull();
    expect((await run2)?.[0]?.report.say).toBe('Made it straight.');
  });

  it('reuses one idle push worker across strokes and terminates it on release', async () => {
    const p = pushPlan(), c = new AbortController();
    const run = handCanvasPorts.play(photo(), p, [], c.signal);
    const w = state.handWorkers[0]!;
    const req = (w.posted[0] as Extract<HandWorkerAsk, { kind: 'play' }>).req;
    const done = { say: 'Made it straight.', patch: null, path: p.strokes[0]!.path };

    w.emit({ kind: 'push', id: 0, req, photo: photo(), stroke: p.strokes[0]!, scale: 1 });
    state.pushWorkers[0]!.emit({ done });
    await Promise.resolve();

    w.emit({ kind: 'push', id: 1, req, photo: photo(), stroke: p.strokes[0]!, scale: 1 });
    expect(state.pushWorkers).toHaveLength(1);
    expect(state.pushWorkers[0]!.terminated).toBe(false);
    state.pushWorkers[0]!.emit({ done });
    await Promise.resolve();

    w.emit({ kind: 'played', req, works: [] });
    await run;
    handCanvasPorts.release?.();
    expect(state.pushWorkers[0]!.terminated).toBe(true);
  });
});
