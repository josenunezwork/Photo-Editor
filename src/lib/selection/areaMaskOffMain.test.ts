import { afterEach, describe, expect, it } from 'vitest';
import { areaMaskSelectionGeometry, ensureFeatheredAreaMask, markEdgeDistance, type AreaMaskSelectionGeometryJob } from './areaMaskFeather';
import {
  areaMaskSelectionGeometryOffMain,
  createLatestAreaMaskGeometry,
  setAreaMaskWorkerFactoryForTests,
  type AreaMaskWorkerLike,
} from './areaMaskOffMain';

/** A synthetic selection wash: a hard rectangle, a hard ellipse and a soft ramp. */
function syntheticJob(washW: number, washH: number, geomW: number, geomH: number, alreadyFeathered = false): AreaMaskSelectionGeometryJob {
  const small = new Float32Array(washW * washH);
  for (let y = 0; y < washH; y += 1) {
    for (let x = 0; x < washW; x += 1) {
      const inRect = x > washW * 0.1 && x < washW * 0.4 && y > washH * 0.2 && y < washH * 0.7;
      const dx = (x - washW * 0.7) / (washW * 0.15), dy = (y - washH * 0.5) / (washH * 0.3);
      const inEllipse = dx * dx + dy * dy < 1;
      const ramp = y > washH * 0.85 ? Math.min(1, x / washW) : 0;
      small[y * washW + x] = inRect || inEllipse ? 1 : ramp;
    }
  }
  return { small, washW, washH, alreadyFeathered, geomW, geomH };
}

/** The overlay's path before this change, step by step: feather the wash, resample it to the outline canvas, measure. */
function inThreadReference(job: AreaMaskSelectionGeometryJob) {
  const feathered = ensureFeatheredAreaMask(job.small, job.washW, job.washH, { alreadyFeathered: job.alreadyFeathered });
  const weights = new Float32Array(job.geomW * job.geomH);
  for (let y = 0; y < job.geomH; y += 1) {
    const srcRow = Math.min(job.washH - 1, Math.floor(((y + 0.5) * job.washH) / job.geomH)) * job.washW;
    for (let x = 0; x < job.geomW; x += 1) {
      weights[y * job.geomW + x] = feathered[srcRow + Math.min(job.washW - 1, Math.floor(((x + 0.5) * job.washW) / job.geomW))]!;
    }
  }
  return { feathered, weights, dist: markEdgeDistance(weights, job.geomW, job.geomH) };
}

const bytes = (array: Float32Array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength);

/**
 * Runs the real `areaMask.worker.ts` in this thread behind a Worker-shaped fake: messages are structured-cloned with
 * their transfer lists, as a browser does, and answered after `delayMs`.
 */
const scope = {
  onmessage: null as ((event: MessageEvent) => void) | null,
  postMessage: (_message: unknown, _transfer?: Transferable[]) => {},
};
(globalThis as { self?: unknown }).self = scope;
await import('./areaMask.worker');

function realWorkerFake(log: { posted: number; delays: number[]; answered: number }): () => AreaMaskWorkerLike {
  return () => {
    const fake: AreaMaskWorkerLike = {
      onmessage: null,
      onerror: null,
      terminate: () => {},
      postMessage(message, transfer) {
        log.posted += 1;
        const delay = log.delays.shift() ?? 0;
        const cloned = structuredClone(message, { transfer });
        scope.postMessage = (reply: unknown, replyTransfer?: Transferable[]) => {
          const back = structuredClone(reply, { transfer: replyTransfer ?? [] });
          setTimeout(() => { log.answered += 1; fake.onmessage?.({ data: back } as MessageEvent); }, delay);
        };
        scope.onmessage!({ data: cloned } as MessageEvent);
      },
    };
    return fake;
  };
}

afterEach(() => setAreaMaskWorkerFactoryForTests(null));

describe('areaMaskSelectionGeometry', () => {
  it('is byte-equal to the in-thread feather, resample and chamfer it replaces', () => {
    for (const [washW, washH, geomW, geomH, soft] of [[256, 171, 384, 256, false], [200, 300, 200, 300, false], [97, 61, 150, 94, true]] as const) {
      const job = syntheticJob(washW, washH, geomW, geomH, soft);
      const off = areaMaskSelectionGeometry(job);
      const reference = inThreadReference(job);
      expect(bytes(off.feathered).equals(bytes(reference.feathered))).toBe(true);
      expect(bytes(off.weights).equals(bytes(reference.weights))).toBe(true);
      expect(bytes(off.dist).equals(bytes(reference.dist))).toBe(true);
    }
  });
});

describe('areaMaskSelectionGeometryOffMain', () => {
  it('runs in the worker with the wash transferred, and the answer is byte-equal to in-thread', async () => {
    const log = { posted: 0, delays: [] as number[], answered: 0 };
    setAreaMaskWorkerFactoryForTests(realWorkerFake(log));
    let sent = null as AreaMaskSelectionGeometryJob | null;
    const result = await areaMaskSelectionGeometryOffMain(() => (sent = syntheticJob(256, 171, 384, 256)));
    expect(log.posted).toBe(1);
    expect(log.answered).toBe(1);
    expect(sent!.small.byteLength).toBe(0); // transferred, not copied
    const reference = inThreadReference(syntheticJob(256, 171, 384, 256));
    expect(bytes(result.feathered).equals(bytes(reference.feathered))).toBe(true);
    expect(bytes(result.dist).equals(bytes(reference.dist))).toBe(true);
  });

  it('falls back to this thread after the next paint when no worker can start', async () => {
    setAreaMaskWorkerFactoryForTests(() => null);
    let builds = 0;
    const result = await areaMaskSelectionGeometryOffMain(() => { builds += 1; return syntheticJob(120, 80, 120, 80); });
    expect(builds).toBe(1);
    expect(bytes(result.dist).equals(bytes(inThreadReference(syntheticJob(120, 80, 120, 80)).dist))).toBe(true);
  });

  it('rebuilds the job and answers in this thread when the worker fails', async () => {
    let fake = null as AreaMaskWorkerLike | null;
    setAreaMaskWorkerFactoryForTests(() => (fake = {
      onmessage: null, onerror: null, terminate: () => {},
      postMessage: () => { setTimeout(() => fake!.onerror?.({} as ErrorEvent), 0); },
    }));
    let builds = 0;
    const result = await areaMaskSelectionGeometryOffMain(() => { builds += 1; return syntheticJob(120, 80, 120, 80); });
    expect(builds).toBe(2);
    expect(bytes(result.feathered).equals(bytes(inThreadReference(syntheticJob(120, 80, 120, 80)).feathered))).toBe(true);
  });
});

describe('createLatestAreaMaskGeometry', () => {
  it('drops the answer for a selection released before the next one, even when it arrives last', async () => {
    // The first job's answer is held back 30 ms, the second's comes at once: the stale answer arrives last.
    const log = { posted: 0, delays: [30, 0], answered: 0 };
    setAreaMaskWorkerFactoryForTests(realWorkerFake(log));
    const latest = createLatestAreaMaskGeometry();
    const order: string[] = [];
    const first = latest(() => syntheticJob(64, 48, 64, 48)).then((r) => { order.push('first'); return r; });
    const second = latest(() => syntheticJob(80, 60, 80, 60)).then((r) => { order.push('second'); return r; });
    const [stale, fresh] = await Promise.all([first, second]);
    expect(log.posted).toBe(2);
    expect(log.answered).toBe(2);
    expect(order).toEqual(['second', 'first']);
    expect(stale).toBeNull();
    expect(fresh?.feathered.length).toBe(80 * 60);
  });
});
