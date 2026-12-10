import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isolatePointForAsk,
  preparePointObjectCutout,
  resetPointObjectSampleForTests,
  sharedPointObjectCutout,
} from './pointObjectWorkerJob';

afterEach(() => resetPointObjectSampleForTests());

const width = 180, height = 140;

/** A red box with a pale label on a grey backdrop. */
function productPhoto(): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const box = x >= 50 && x < 130 && y >= 30 && y < 110;
      const label = x >= 70 && x < 110 && y >= 55 && y < 85;
      const rgb = label ? [240, 236, 226] : box ? [196, 40, 36] : [128, 128, 132];
      data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
    }
  }
  return data;
}

function boxMatte(): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 30; y < 110; y += 1) alpha.fill(255, y * width + 50, y * width + 130);
  return alpha;
}

const pick = (docX: number, docY: number) => ({
  sample: { width, height, data: productPhoto() }, docWidth: width, docHeight: height, docX, docY,
  documentId: 'photo', preferWholeSubject: false, excludePeople: false,
});

describe('one subject matte per photo revision in the worker', () => {
  it('a prepared photo answers the first click with the same mask, without computing the matte again', async () => {
    const compute = vi.fn(async () => ({ alpha: boxMatte(), method: 'contrast' as const }));
    const unshared = await isolatePointForAsk(pick(60, 40), new AbortController().signal, compute);
    compute.mockClear();

    expect(await preparePointObjectCutout({ sampleKey: 'photo:1:1024', documentId: 'photo', sample: pick(0, 0).sample }, compute)).toBe(true);
    expect(compute).toHaveBeenCalledTimes(1);
    const first = await isolatePointForAsk(pick(60, 40), new AbortController().signal, sharedPointObjectCutout('photo:1:1024', compute));
    const detail = await isolatePointForAsk(pick(90, 70), new AbortController().signal, sharedPointObjectCutout('photo:1:1024', compute));
    expect(compute).toHaveBeenCalledTimes(1);
    expect(Array.from(first.mask!)).toEqual(Array.from(unshared.mask!));
    expect(detail.mask).not.toBeNull();
  });

  it('a cancelled pick stops waiting but leaves the matte running for the next click', async () => {
    let finish: (() => void) | null = null;
    const seen: AbortSignal[] = [];
    const compute = vi.fn((_source: unknown, signal: AbortSignal) => {
      seen.push(signal);
      return new Promise<{ alpha: Uint8Array; method: 'contrast' }>((resolve) => { finish = () => resolve({ alpha: boxMatte(), method: 'contrast' }); });
    });
    const shared = sharedPointObjectCutout('photo:1:1024', compute);
    const source = { width, height, rgba: productPhoto(), documentId: 'photo' };
    const cancel = new AbortController();
    const cancelled = shared(source, cancel.signal);
    cancel.abort();
    await expect(cancelled).rejects.toThrow('Cancelled');
    expect(seen[0]!.aborted).toBe(false);
    const next = shared(source, new AbortController().signal);
    finish!();
    expect((await next)?.alpha).toEqual(boxMatte());
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('a new revision stops the old matte and computes its own; a failure is not kept', async () => {
    const seen: AbortSignal[] = [];
    const compute = vi.fn(async (_source: unknown, signal: AbortSignal) => {
      seen.push(signal);
      if (seen.length === 2) throw new Error('model-unavailable');
      return { alpha: boxMatte(), method: 'contrast' as const };
    });
    const source = { width, height, rgba: productPhoto(), documentId: 'photo' };
    await sharedPointObjectCutout('photo:1:1024', compute)(source, new AbortController().signal);
    await expect(sharedPointObjectCutout('photo:2:1024', compute)(source, new AbortController().signal)).rejects.toThrow('model-unavailable');
    expect(seen[0]!.aborted).toBe(true);
    await sharedPointObjectCutout('photo:2:1024', compute)(source, new AbortController().signal);
    expect(compute).toHaveBeenCalledTimes(3);
  });

  it('a prepare without pixels for its key reports false and computes nothing', async () => {
    const compute = vi.fn(async () => null);
    expect(await preparePointObjectCutout({ sampleKey: 'photo:1:1024', documentId: 'photo', sample: null }, compute)).toBe(false);
    expect(compute).not.toHaveBeenCalled();
  });
});
