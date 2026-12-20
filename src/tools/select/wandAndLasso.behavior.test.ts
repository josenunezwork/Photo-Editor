import { describe, expect, it, vi } from 'vitest';

import type { LayerResourceResidencyWitnessV1, ReadbackPixels } from '@/engine/Compositor';
import { createRasterLayer } from '@/model/Layer';
import { selectionValueAt } from '@/model/Selection';
import {
  computeWandSelection,
  fuzzySelect,
  type PixelBuffer,
  type WandSelectOptions,
} from '@/tools/select/fuzzy';
import {
  buildCostMap,
  computeLivewireField,
  decimatePath,
  LivewireWorkerHost,
  regionExceedsBudget,
  traceLivewirePath,
} from '@/tools/select/livewire';
import {
  SelectionSourceCache,
  type SelectionReadbackCompositor,
} from '@/tools/select/selectionSourceCache';
import { createWandPreviewScheduler } from '@/tools/select/wandPreviewScheduler';
import { createWandSelectWorkerSession } from '@/tools/select/wandSelect.worker';
import { WandSelectWorkerHost } from '@/tools/select/wandSelectWorkerHost';

function solidBuffer(
  width: number,
  height: number,
  fill: [number, number, number, number],
): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = fill[3];
  }
  return { width, height, data };
}

function paintPixel(buf: PixelBuffer, x: number, y: number, rgba: [number, number, number, number]): void {
  const off = (y * buf.width + x) * 4;
  buf.data[off] = rgba[0];
  buf.data[off + 1] = rgba[1];
  buf.data[off + 2] = rgba[2];
  buf.data[off + 3] = rgba[3];
}

describe('Magic Wand non-contiguous coordinate defects', () => {
  const opts: WandSelectOptions = {
    threshold: 0,
    criterion: 'composite',
    antialias: false,
    diagonal: false,
    contiguous: false,
  };

  it.fails(
    'computeWandSelection in non-contiguous mode should floor fractional coordinates like contiguous fuzzySelect instead of corrupting the RGBA byte offset',
    () => {
      // Top-half red, bottom-half blue, with distinct green pixel at (1, 2) and (5, 2).
      const buf = solidBuffer(8, 4, [200, 10, 10, 255]);
      paintPixel(buf, 1, 2, [20, 220, 30, 255]);
      paintPixel(buf, 5, 2, [20, 220, 30, 255]);

      const contiguous = computeWandSelection(buf, 1.3, 2.3, { ...opts, contiguous: true });
      const nonContiguous = computeWandSelection(buf, 1.3, 2.3, opts);
      const nonContiguousHalf = computeWandSelection(buf, 1.5, 2.5, opts);

      expect(selectionValueAt(contiguous, 1, 2)).toBe(1);
      // Both (1.3, 2.3) and (1.5, 2.5) fall inside pixel (1, 2) and must select both green pixels.
      expect(selectionValueAt(nonContiguous, 1, 2)).toBe(1);
      expect(selectionValueAt(nonContiguous, 5, 2)).toBe(1);
      expect(selectionValueAt(nonContiguousHalf, 1, 2)).toBe(1);
      expect(selectionValueAt(nonContiguousHalf, 5, 2)).toBe(1);
    },
  );

  it.fails(
    'computeWandSelection in non-contiguous mode should clamp out-of-bounds x instead of wrapping onto an adjacent row',
    () => {
      // Row 1 is all green; row 2 is all blue. Clicking at (-1, 2) should clamp to (0, 2) (blue), not wrap to (7, 1) (green).
      const buf = solidBuffer(8, 4, [10, 10, 220, 255]);
      for (let x = 0; x < 8; x += 1) paintPixel(buf, x, 1, [10, 220, 10, 255]);

      const contiguous = computeWandSelection(buf, -1, 2, { ...opts, contiguous: true });
      const nonContiguous = computeWandSelection(buf, -1, 2, opts);

      expect(selectionValueAt(contiguous, 0, 2)).toBe(1);
      expect(selectionValueAt(contiguous, 7, 1)).toBe(0);

      expect(selectionValueAt(nonContiguous, 0, 2)).toBe(1);
      expect(selectionValueAt(nonContiguous, 7, 1)).toBe(0);
    },
  );
});

describe('SelectionSourceCache stale in-flight readback defect', () => {
  it.fails(
    'readLayerAsync should not return pre-mutation pixels to a second caller after the in-flight witness is invalidated',
    async () => {
      const layer = createRasterLayer({ name: 'Photo', width: 4, height: 4 });
      let revision = 1;
      const resolvers: Array<(pixels: ReadbackPixels | null) => void> = [];

      const compositor: SelectionReadbackCompositor = {
        readLayerPixelsSrgb: () => solidBuffer(4, 4, [revision * 10, 0, 0, 255]),
        readCompositePixelsSrgb: () => solidBuffer(4, 4, [0, 0, 0, 255]),
        readLayerPixelsSrgbAsync: () => new Promise<ReadbackPixels | null>((resolve) => {
          resolvers.push(resolve);
        }),
        captureLayerResourceWitness: () => ({
          kind: 'layer-resource-residency',
          layerId: layer.id,
          width: 4,
          height: 4,
          generation: revision,
        } as unknown as LayerResourceResidencyWitnessV1),
        layerResourceWitnessMatches: (witness) =>
          (witness as unknown as { generation: number }).generation === revision,
      };

      const cache = new SelectionSourceCache();
      // Caller 1 starts reading while layer is at revision 1 (red = 10).
      const firstPromise = cache.readLayerAsync(compositor, layer);
      // Mid-readback, the user paints on the layer (revision becomes 2, red = 200).
      revision = 2;

      // Caller 2 starts reading the mutated layer before Caller 1 finishes.
      const secondPromise = cache.readLayerAsync(compositor, layer);

      // First async read resolves with stale pre-paint pixels (red = 10); if a second read started, resolve it with fresh red = 200.
      resolvers[0]!(solidBuffer(4, 4, [10, 0, 0, 255]));
      resolvers[1]?.(solidBuffer(4, 4, [200, 0, 0, 255]));

      await firstPromise;
      const secondResult = await secondPromise;
      expect(secondResult?.pixels.data[0]).toBe(200);
    },
  );
});

describe('Magic Wand edge cases, preview scheduler races, and worker host cancel/recovery', () => {
  it('handles 0x0, 1x1, transparent seed, and diagonal vs 4-connected flood fill', () => {
    const empty = fuzzySelect({ width: 0, height: 0, data: new Uint8Array(0) }, 0, 0, {
      threshold: 10, criterion: 'composite', antialias: false, diagonal: false,
    });
    expect(empty.bounds).toBeNull();

    const one = fuzzySelect(solidBuffer(1, 1, [40, 80, 120, 255]), 0, 0, {
      threshold: 0, criterion: 'composite', antialias: false, diagonal: false,
    });
    expect(one.bounds).toEqual({ x: 0, y: 0, w: 1, h: 1 });

    // Transparent seed selects only transparent pixels by alpha, ignoring opaque pixels even with matching RGB.
    const trans = solidBuffer(4, 1, [10, 20, 30, 0]);
    paintPixel(trans, 2, 0, [10, 20, 30, 255]);
    const transSel = fuzzySelect(trans, 0, 0, {
      threshold: 0, criterion: 'composite', antialias: false, diagonal: false,
    });
    expect(selectionValueAt(transSel, 0, 0)).toBe(1);
    expect(selectionValueAt(transSel, 1, 0)).toBe(1);
    expect(selectionValueAt(transSel, 2, 0)).toBe(0);

    // Checkerboard diagonal bridge: 4-connected stops at (0,0), 8-connected reaches (1,1).
    const diag = solidBuffer(2, 2, [0, 0, 0, 255]);
    paintPixel(diag, 0, 0, [255, 255, 255, 255]);
    paintPixel(diag, 1, 1, [255, 255, 255, 255]);
    const four = fuzzySelect(diag, 0, 0, { threshold: 0, criterion: 'composite', antialias: false, diagonal: false });
    const eight = fuzzySelect(diag, 0, 0, { threshold: 0, criterion: 'composite', antialias: false, diagonal: true });
    expect(selectionValueAt(four, 1, 1)).toBe(0);
    expect(selectionValueAt(eight, 1, 1)).toBe(1);
  });

  it('wandPreviewScheduler drops superseded/cleared results and recovers after an error', async () => {
    const frames: Array<() => void> = [];
    const published: string[] = [];
    const errors: unknown[] = [];
    const pendingComputes: Array<{ key: string; resolve: (v: string) => void; reject: (e: unknown) => void }> = [];

    const scheduler = createWandPreviewScheduler({
      requestFrame: (cb) => { frames.push(cb); return frames.length; },
      cancelFrame: vi.fn(),
      compute: (req) => new Promise<string>((resolve, reject) => {
        pendingComputes.push({ key: req.key, resolve, reject });
      }),
      publish: (result) => { published.push(result); },
      onError: (err) => { errors.push(err); },
    });

    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };

    scheduler.request({ key: 'first', dedupePoint: { x: 1, y: 1 }, point: { x: 1, y: 1 } });
    frames.shift()!();
    await flush();
    // Second request arrives while first is in flight: first result must be discarded.
    scheduler.request({ key: 'second', dedupePoint: { x: 10, y: 10 }, point: { x: 10, y: 10 } });
    pendingComputes[0]!.resolve('stale-first');
    await flush();
    expect(published).toEqual([]);

    // Next frame starts second; reject it, then ensure a third run succeeds cleanly.
    frames.shift()!();
    await flush();
    pendingComputes[1]!.reject(new Error('boom'));
    await flush();
    expect(errors).toHaveLength(1);

    scheduler.request({ key: 'third', dedupePoint: { x: 20, y: 20 }, point: { x: 20, y: 20 } });
    frames.shift()!();
    await flush();
    pendingComputes[2]!.resolve('ok-third');
    await flush();
    expect(published).toEqual(['ok-third']);

    // Clear during an in-flight compute suppresses publish.
    scheduler.request({ key: 'fourth', dedupePoint: { x: 30, y: 30 }, point: { x: 30, y: 30 } });
    frames.shift()!();
    await flush();
    scheduler.clear();
    pendingComputes[3]!.resolve('cleared-fourth');
    await flush();
    expect(published).toEqual(['ok-third']);
  });

  it('WandSelectWorkerHost cancels mid-flight, drops stale replies, and succeeds on a second run', async () => {
    const session = createWandSelectWorkerSession();
    const workers: Array<{
      terminated: boolean;
      queued: Array<() => void>;
      worker: Worker;
    }> = [];

    const createWorker = () => {
      const listeners = new Map<string, Set<(e: Event) => void>>();
      const record = { terminated: false, queued: [] as Array<() => void>, worker: null as unknown as Worker };
      const worker = {
        addEventListener: (type: string, fn: (e: Event) => void) => {
          const set = listeners.get(type) ?? new Set();
          set.add(fn);
          listeners.set(type, set);
        },
        removeEventListener: (type: string, fn: (e: Event) => void) => {
          listeners.get(type)?.delete(fn);
        },
        postMessage: (data: unknown) => {
          record.queued.push(() => {
            if (record.terminated) return;
            session(data, (reply) => {
              for (const fn of listeners.get('message') ?? []) {
                fn({ data: reply } as MessageEvent);
              }
            });
          });
        },
        terminate: () => { record.terminated = true; },
      } as unknown as Worker;
      record.worker = worker;
      workers.push(record);
      return worker;
    };

    const host = new WandSelectWorkerHost(createWorker);
    const pixels = solidBuffer(8, 8, [50, 120, 200, 255]);
    const op = {
      kind: 'wand' as const,
      x: 2,
      y: 2,
      options: { threshold: 10, criterion: 'composite' as const, antialias: false, diagonal: false, contiguous: true },
      layerToDocument: null,
      featherRadius: 0,
      buildBlockSummary: true,
    };

    // First run cancelled mid-flight terminates worker and clears busy + uploadedSourceKey.
    const abort = new AbortController();
    const id1 = host.nextIdentity('doc-1', 1);
    const run1 = host.run({
      identity: id1, sourceKey: 'src-1', sourcePixels: pixels, expectedWidth: 8, expectedHeight: 8, operation: op,
    }, abort.signal);
    expect(host.busy).toBe(true);
    abort.abort();
    expect(await run1).toMatchObject({ kind: 'cancelled' });
    expect(host.busy).toBe(false);
    expect(host.uploadedSourceKey).toBeNull();
    expect(workers[0]!.terminated).toBe(true);

    // Second run on fresh worker succeeds and keeps source warm for a third run (0 uploaded bytes).
    const id2 = host.nextIdentity('doc-1', 1);
    const run2 = host.run({
      identity: id2, sourceKey: 'src-1', sourcePixels: pixels, expectedWidth: 8, expectedHeight: 8, operation: op,
    });
    workers[1]!.queued.shift()!();
    const out2 = await run2;
    expect(out2.kind).toBe('ok');
    if (out2.kind === 'ok') {
      expect(out2.selection.bounds).toEqual({ x: 0, y: 0, w: 8, h: 8 });
      expect(out2.uploadedSourceBytes).toBe(8 * 8 * 4);
    }

    const id3 = host.nextIdentity('doc-1', 1);
    const run3 = host.run({
      identity: id3, sourceKey: 'src-1', sourcePixels: pixels, expectedWidth: 8, expectedHeight: 8, operation: op,
    });
    workers[1]!.queued.shift()!();
    const out3 = await run3;
    expect(out3.kind).toBe('ok');
    if (out3.kind === 'ok') {
      expect(out3.uploadedSourceBytes).toBe(0);
    }

    host.dispose();
  });

  it('Livewire handles 1x1 region, seed==target, out-of-region target, budget check, decimation, and host superseding', async () => {
    const img = solidBuffer(16, 16, [20, 20, 20, 255]);
    const tinyMap = buildCostMap(img, { x: 4, y: 4, width: 1, height: 1 });
    const tinyField = computeLivewireField(tinyMap, { x: 4, y: 4 });
    expect(traceLivewirePath(tinyField, { x: 4, y: 4 })).toEqual([{ x: 4, y: 4 }]);
    expect(traceLivewirePath(tinyField, { x: 10, y: 10 })).toEqual([]);
    expect(regionExceedsBudget({ x: 0, y: 0, width: 2000, height: 1000 })).toBe(true);
    expect(regionExceedsBudget({ x: 0, y: 0, width: 100, height: 100 })).toBe(false);

    // Collinear decimation collapses intermediate points to start & end; <3 points preserved.
    expect(decimatePath([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }])).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    expect(decimatePath([{ x: 1, y: 2 }])).toEqual([{ x: 1, y: 2 }]);

    // LivewireWorkerHost: superseding on same source does not re-upload or terminate worker.
    let workerCreates = 0;
    const listeners = new Map<string, Set<(e: Event) => void>>();
    const posted: unknown[] = [];
    const host = new LivewireWorkerHost(() => {
      workerCreates += 1;
      return {
        addEventListener: (t: string, fn: (e: Event) => void) => {
          const set = listeners.get(t) ?? new Set();
          set.add(fn);
          listeners.set(t, set);
        },
        removeEventListener: (t: string, fn: (e: Event) => void) => { listeners.get(t)?.delete(fn); },
        postMessage: (msg: unknown) => { posted.push(msg); },
        terminate: vi.fn(),
      } as unknown as Worker;
    });

    const r1 = host.run({
      sourceKey: 's1', sourcePixels: img, anchor: { x: 2, y: 2 }, region: { x: 0, y: 0, width: 8, height: 8 }, contrast: 50,
    });
    const r2 = host.run({
      sourceKey: 's1', sourcePixels: img, anchor: { x: 3, y: 3 }, region: { x: 0, y: 0, width: 8, height: 8 }, contrast: 50,
    });
    expect(await r1).toMatchObject({ kind: 'cancelled' });
    expect(workerCreates).toBe(1);
    expect((posted[1] as { uploadSource: unknown }).uploadSource).toBeNull();

    host.dispose();
    expect(await r2).toMatchObject({ kind: 'cancelled' });
  });
});
