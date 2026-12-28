import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMatchColorCube, type ColorImage } from '@/lib/matchColor';
import { createSceneLightCube } from '@/lib/sceneLight';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import {
  handleMatchColorCubeRequest,
  type MatchColorCubeRequest,
  type MatchColorCubeResponse,
} from '@/ui/canvas/overlay/matchColorCube.worker';
import { computeMatchColorCubeAsync } from '@/ui/canvas/overlay/matchColorCubeWorkerClient';
import { readLookOfPhotoBelow, readMatchColorLook } from './matchColorLook';
import { matchColorReferences, photosBelow, type MatchColorReference, type MatchColorReview } from './matchColorReference';

const workerHarness = vi.hoisted(() => ({
  mode: 'reply' as 'reply' | 'hang' | 'error-reply' | 'onerror',
  posted: [] as Array<{ msg: MatchColorCubeRequest; transfer: Transferable[] | undefined }>,
  terminated: 0,
  instances: [] as Array<{
    onmessage: ((event: MessageEvent<MatchColorCubeResponse>) => void) | null;
    onerror: ((event: Event) => void) | null;
    onmessageerror: ((event: Event) => void) | null;
    postMessage: (msg: MatchColorCubeRequest, transfer?: Transferable[]) => void;
    terminate: () => void;
  }>,
}));

vi.mock('@/ui/canvas/overlay/matchColorCube.worker?worker', () => ({
  default: class FakeMatchColorCubeWorker {
    onmessage: ((event: MessageEvent<MatchColorCubeResponse>) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    onmessageerror: ((event: Event) => void) | null = null;
    constructor() {
      workerHarness.instances.push(this);
    }
    postMessage(msg: MatchColorCubeRequest, transfer?: Transferable[]) {
      workerHarness.posted.push({ msg, transfer });
      if (workerHarness.mode === 'hang') return;
      queueMicrotask(() => {
        if (workerHarness.mode === 'onerror') {
          this.onerror?.(new Event('error'));
          return;
        }
        if (workerHarness.mode === 'error-reply') {
          this.onmessage?.({ data: { kind: 'error', message: 'boom' } } as MessageEvent<MatchColorCubeResponse>);
          return;
        }
        const cube = handleMatchColorCubeRequest(msg);
        this.onmessage?.({ data: { kind: 'ok', cube } } as MessageEvent<MatchColorCubeResponse>);
      });
    }
    terminate() {
      workerHarness.terminated += 1;
    }
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  workerHarness.mode = 'reply';
  workerHarness.posted.length = 0;
  workerHarness.terminated = 0;
  workerHarness.instances.length = 0;
});

const layer = (id: string, side: number) => ({ id, name: id, type: 'raster', visible: true, parentId: null, size: { w: side, h: side } }) as Layer;
/** A sample of one color; a cut-out shows only its left half. */
function sampleOf(color: readonly [number, number, number], cutOut: boolean): ColorImage {
  const data = new Uint8ClampedArray(16 * 16 * 4);
  for (let at = 0; at < data.length; at += 4) data.set([...color, cutOut && (at / 4) % 16 > 7 ? 0 : 255], at);
  return { width: 16, height: 16, data };
}
const samples: Record<string, ColorImage> = {
  room: sampleOf([150, 120, 80], false), bag: sampleOf([20, 30, 80], true), mug: sampleOf([200, 90, 60], true), poster: sampleOf([200, 90, 60], false),
};
const sample = (review: MatchColorReview, reference: MatchColorReference) =>
  Promise.resolve({ target: samples[review.target.id]!, reference: samples[reference.name]! });

function review(targetId: string, side: number): MatchColorReview {
  const target = layer(targetId, side);
  const source = { id: 'doc', width: 100, height: 100, layers: [layer('room', 100), layer('bag', 40), target], activeLayerId: targetId } as unknown as Document;
  return { source, target, references: matchColorReferences(source, [], null) };
}

describe('the look of the photo below', () => {
  it('takes a thing\'s light from the scene, and not from another thing standing in it', async () => {
    const placed = review('mug', 40);
    const below = photosBelow(placed);
    expect(below.map(({ name }) => name)).toEqual(['bag', 'room']);
    const look = await readLookOfPhotoBelow(placed, below, sample);
    expect(look?.reference.name).toBe('room');
    // The Reference command, given the room, makes the same look.
    const chosen = await readMatchColorLook(placed, below[1]!, sample, new AbortController().signal);
    expect(look?.asset.digest).toBe(chosen?.asset.digest);
    // Two steps a side only change the light; a photo that fills the canvas takes on all colors of the other.
    expect(look?.asset.size).toBe(2);
    const whole = review('poster', 100);
    expect((await readLookOfPhotoBelow(whole, photosBelow(whole), sample))?.asset.size).toBe(32);
  });

  it('computes byte-identical LUT bytes in the fallback path and returns null when cancelled', async () => {
    const syncMatch = createMatchColorCube(samples.poster!, samples.room!, 'Room');
    const asyncMatch = await computeMatchColorCubeAsync(
      { kind: 'match', target: samples.poster!, reference: samples.room!, title: 'Room' },
      new AbortController().signal,
    );
    expect(asyncMatch?.size).toBe(syncMatch.size);
    expect(asyncMatch?.title).toBe(syncMatch.title);
    expect(Buffer.compare(Buffer.from(asyncMatch!.data.buffer), Buffer.from(syncMatch.data.buffer))).toBe(0);

    const syncLight = createSceneLightCube(samples.room!, 'Room');
    const asyncLight = await computeMatchColorCubeAsync(
      { kind: 'scene-light', reference: samples.room!, title: 'Room' },
      new AbortController().signal,
    );
    expect(Buffer.compare(Buffer.from(asyncLight!.data.buffer), Buffer.from(syncLight.data.buffer))).toBe(0);

    const aborted = new AbortController();
    aborted.abort();
    expect(await computeMatchColorCubeAsync(
      { kind: 'match', target: samples.poster!, reference: samples.room!, title: 'Room' },
      aborted.signal,
    )).toBeNull();
  });

  it('runs through the Web Worker with copied transferable buffers, terminates on mid-flight abort, and surfaces worker errors', async () => {
    vi.stubGlobal('Worker', class {});

    // 1. Successful match LUT over the worker path (caller buffers copied, not transferred).
    const syncMatch = createMatchColorCube(samples.poster!, samples.room!, 'Room');
    const workerMatch = await computeMatchColorCubeAsync(
      { kind: 'match', target: samples.poster!, reference: samples.room!, title: 'Room' },
      new AbortController().signal,
    );
    expect(workerHarness.posted).toHaveLength(1);
    expect(workerHarness.posted[0]!.transfer).toHaveLength(2);
    expect(workerHarness.posted[0]!.transfer).not.toContain(samples.poster!.data.buffer);
    expect(workerHarness.posted[0]!.transfer).not.toContain(samples.room!.data.buffer);
    expect(Buffer.compare(Buffer.from(workerMatch!.data.buffer), Buffer.from(syncMatch.data.buffer))).toBe(0);
    expect(workerHarness.terminated).toBe(1);

    // 2. Scene-light worker path transfers one reference copy and matches sync.
    const syncLight = createSceneLightCube(samples.room!, 'Room');
    const workerLight = await computeMatchColorCubeAsync(
      { kind: 'scene-light', reference: samples.room!, title: 'Room' },
      new AbortController().signal,
    );
    expect(workerHarness.posted[1]!.transfer).toHaveLength(1);
    expect(Buffer.compare(Buffer.from(workerLight!.data.buffer), Buffer.from(syncLight.data.buffer))).toBe(0);

    // 3. Mid-flight abort resolves null immediately and terminates the worker.
    workerHarness.mode = 'hang';
    const abort = new AbortController();
    const pending = computeMatchColorCubeAsync(
      { kind: 'match', target: samples.poster!, reference: samples.room!, title: 'Room' },
      abort.signal,
    );
    const terminatedBefore = workerHarness.terminated;
    abort.abort();
    expect(await pending).toBeNull();
    expect(workerHarness.terminated).toBe(terminatedBefore + 1);

    // 4. Worker error reply and onerror reject and terminate the worker.
    workerHarness.mode = 'error-reply';
    await expect(computeMatchColorCubeAsync(
      { kind: 'match', target: samples.poster!, reference: samples.room!, title: 'Room' },
      new AbortController().signal,
    )).rejects.toThrow('boom');

    workerHarness.mode = 'onerror';
    await expect(computeMatchColorCubeAsync(
      { kind: 'match', target: samples.poster!, reference: samples.room!, title: 'Room' },
      new AbortController().signal,
    )).rejects.toThrow('Match Color worker failed.');
  });
});
