import { describe, expect, it } from 'vitest';

import {
  applyFeatherRadius,
  combineSelections,
  combineSelectionsOwned,
  createSelectionFromMask,
} from '@/model/Selection';
import {
  SELECTION_BLOCK_INSIDE,
  SELECTION_BLOCK_MIXED,
  SELECTION_BLOCK_OUTSIDE,
  advanceSelectionBlockSummaryBuilder,
  attachCombinedSelectionBlockSummary,
  attachSelectionBlockSummary,
  buildSelectionBlockSummary,
  createIncrementalSelectionBlockSummaryBuilder,
  getReducedSelectionPreviewGrid,
  getSelectionBlockSummary,
} from '@/model/selectionBlockSummary';

import { computeWandSelection, selectByColor } from './fuzzy';
import { createWandSelectWorkerSession } from './wandSelect.worker';
import { computeReducedWandPreview } from './wandReducedPreview';
import { WandSelectWorkerHost } from './wandSelectWorkerHost';

class FakeWorker {
  readonly posted: unknown[] = [];

  terminated = false;

  manualMode = false;

  readonly #listeners = new Map<string, Set<(event: MessageEvent) => void>>();

  readonly #session = createWandSelectWorkerSession();

  #queuedReply: (() => void) | null = null;

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const fn = listener as (event: MessageEvent) => void;
    let bucket = this.#listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.#listeners.set(type, bucket);
    }
    bucket.add(fn);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const fn = listener as (event: MessageEvent) => void;
    this.#listeners.get(type)?.delete(fn);
  }

  postMessage(message: unknown): void {
    this.posted.push(message);
    const deliver = () => {
      if (this.terminated) return;
      this.#session(message, (response) => {
        if (this.terminated) return;
        this.emitMessage(response);
      });
    };

    if (this.manualMode) {
      this.#queuedReply = deliver;
    } else {
      queueMicrotask(deliver);
    }
  }

  flushManualReply(): void {
    const reply = this.#queuedReply;
    this.#queuedReply = null;
    reply?.();
  }

  emitMessage(data: unknown): void {
    const event = { data } as MessageEvent;
    for (const listener of [...(this.#listeners.get('message') ?? [])]) {
      listener(event);
    }
  }

  terminate(): void {
    this.terminated = true;
    this.#queuedReply = null;
  }
}

function makeTestImage(width: number, height: number): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      const band = x < Math.floor(width / 2);
      data[off] = band ? 30 + (y % 8) : 210;
      data[off + 1] = band ? 120 : 40;
      data[off + 2] = band ? 220 : 50;
      data[off + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('WandSelectWorkerHost and worker session', () => {
  it('computes exact wand and color-range masks and reuses uploaded source pixels across jobs', async () => {
    const workers: FakeWorker[] = [];
    const host = new WandSelectWorkerHost(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    });

    const image = makeTestImage(48, 32);
    const wandOptions = {
      antialias: true,
      contiguous: true,
      criterion: 'composite' as const,
      diagonal: false,
      threshold: 16,
    };

    const firstId = host.nextIdentity('doc-1', 3);
    const first = await host.run({
      identity: firstId,
      sourceKey: 'sel-layer-1',
      sourcePixels: image,
      expectedWidth: image.width,
      expectedHeight: image.height,
      operation: {
        kind: 'wand',
        x: 4,
        y: 6,
        options: wandOptions,
        layerToDocument: null,
        featherRadius: 2,
        buildBlockSummary: true,
      },
    });

    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;

    // Caller's source buffer must never be detached by worker upload.
    expect(image.data.byteLength).toBe(48 * 32 * 4);
    expect(first.uploadedSourceBytes).toBe(48 * 32 * 4);

    const expectedWand = applyFeatherRadius(
      computeWandSelection(image, 4, 6, wandOptions),
      2,
      true,
    );
    expect(first.selection.bounds).toEqual(expectedWand.bounds);
    expect(Array.from(first.selection.data)).toEqual(Array.from(expectedWand.data));
    expect(getSelectionBlockSummary(first.selection)).not.toBeNull();

    // Second job on the same sourceKey transfers zero pixel bytes.
    const secondId = host.nextIdentity('doc-1', 3);
    const second = await host.run({
      identity: secondId,
      sourceKey: 'sel-layer-1',
      sourcePixels: image,
      expectedWidth: image.width,
      expectedHeight: image.height,
      operation: {
        kind: 'color-range',
        reference: { r: 210, g: 40, b: 50, a: 255 },
        antialias: true,
        criterion: 'composite',
        threshold: 12,
        featherRadius: 0,
        buildBlockSummary: true,
      },
    });

    expect(second.kind).toBe('ok');
    if (second.kind !== 'ok') return;
    expect(second.uploadedSourceBytes).toBe(0);
    expect(workers).toHaveLength(1);

    const expectedRange = selectByColor(
      image,
      { r: 210, g: 40, b: 50, a: 255 },
      { antialias: true, criterion: 'composite', threshold: 12 },
    );
    expect(second.selection.bounds).toEqual(expectedRange.bounds);
    expect(Array.from(second.selection.data)).toEqual(Array.from(expectedRange.data));
  });

  it('terminates an occupied worker on AbortSignal cancel and re-uploads source on the next job', async () => {
    const workers: FakeWorker[] = [];
    const host = new WandSelectWorkerHost(() => {
      const worker = new FakeWorker();
      worker.manualMode = workers.length === 0;
      workers.push(worker);
      return worker as unknown as Worker;
    });

    const image = makeTestImage(24, 16);
    const controller = new AbortController();
    const id1 = host.nextIdentity('doc-1', 1);
    const pending = host.run({
      identity: id1,
      sourceKey: 'sel-layer-9',
      sourcePixels: image,
      expectedWidth: 24,
      expectedHeight: 16,
      operation: {
        kind: 'wand',
        x: 2,
        y: 2,
        options: {
          antialias: false,
          contiguous: true,
          criterion: 'composite',
          diagonal: false,
          threshold: 10,
        },
        layerToDocument: null,
        featherRadius: 0,
        buildBlockSummary: true,
      },
    }, controller.signal);

    controller.abort();
    const cancelled = await pending;
    expect(cancelled.kind).toBe('cancelled');
    expect(workers[0]?.terminated).toBe(true);
    expect(host.uploadedSourceKey).toBeNull();

    const id2 = host.nextIdentity('doc-1', 1);
    const recovered = await host.run({
      identity: id2,
      sourceKey: 'sel-layer-9',
      sourcePixels: image,
      expectedWidth: 24,
      expectedHeight: 16,
      operation: {
        kind: 'wand',
        x: 2,
        y: 2,
        options: {
          antialias: false,
          contiguous: true,
          criterion: 'composite',
          diagonal: false,
          threshold: 10,
        },
        layerToDocument: null,
        featherRadius: 0,
        buildBlockSummary: true,
      },
    });

    expect(recovered.kind).toBe('ok');
    expect(workers).toHaveLength(2);
    if (recovered.kind === 'ok') {
      expect(recovered.uploadedSourceBytes).toBe(24 * 16 * 4);
    }
  });

  it('runs a newer request that supersedes an occupied worker instead of cancelling both', async () => {
    const workers: FakeWorker[] = [];
    const host = new WandSelectWorkerHost(() => {
      const worker = new FakeWorker();
      worker.manualMode = workers.length === 0;
      workers.push(worker);
      return worker as unknown as Worker;
    });
    const image = makeTestImage(24, 16);
    const input = (identity: ReturnType<WandSelectWorkerHost['nextIdentity']>) => ({
      identity,
      sourceKey: 'sel-layer-3',
      sourcePixels: image,
      expectedWidth: 24,
      expectedHeight: 16,
      operation: {
        kind: 'color-range' as const,
        reference: { r: 210, g: 40, b: 50, a: 255 },
        antialias: false,
        criterion: 'composite' as const,
        threshold: 12,
        featherRadius: 0,
        buildBlockSummary: false,
      },
    });

    const older = host.run(input(host.nextIdentity('doc-1', 1)));
    const newer = host.run(input(host.nextIdentity('doc-1', 1)));

    expect((await older).kind).toBe('cancelled');
    const outcome = await newer;
    expect(outcome.kind).toBe('ok');
    expect(workers[0]?.terminated).toBe(true);
    expect(workers).toHaveLength(2);
  });

  it('leaves the occupied job running when a stale request arrives', async () => {
    const host = new WandSelectWorkerHost(() => new FakeWorker() as unknown as Worker);
    const image = makeTestImage(8, 8);
    const input = (identity: ReturnType<WandSelectWorkerHost['nextIdentity']>) => ({
      identity,
      sourceKey: 'sel-layer-4',
      sourcePixels: image,
      expectedWidth: 8,
      expectedHeight: 8,
      operation: {
        kind: 'color-range' as const,
        reference: { r: 210, g: 40, b: 50, a: 255 },
        antialias: false,
        criterion: 'composite' as const,
        threshold: 12,
        featherRadius: 0,
        buildBlockSummary: false,
      },
    });

    const staleIdentity = host.nextIdentity('doc-1', 1);
    host.cancel('reset');
    const current = host.run(input(host.nextIdentity('doc-1', 1)));
    const stale = await host.run(input(staleIdentity));

    expect(stale.kind).toBe('cancelled');
    expect((await current).kind).toBe('ok');
  });
});

describe('computeReducedWandPreview and selectionBlockSummary', () => {
  it('preserves the exact clicked pixel seed and avoids full-document mask allocation on reduced previews', () => {
    const width = 400;
    const height = 200;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      data[i * 4] = 20;
      data[i * 4 + 1] = 30;
      data[i * 4 + 2] = 40;
      data[i * 4 + 3] = 255;
    }
    // Single isolated highlight pixel at (101, 53); non-contiguous mode should
    // select only pixels matching this seed rather than the surrounding dark background.
    const highlightIdx = (53 * width + 101) * 4;
    data[highlightIdx] = 250;
    data[highlightIdx + 1] = 240;
    data[highlightIdx + 2] = 230;

    const preview = computeReducedWandPreview(
      { width, height, data },
      101,
      53,
      {
        antialias: false,
        contiguous: false,
        criterion: 'composite',
        diagonal: false,
        threshold: 5,
      },
      null,
      0,
      64,
    );

    expect(preview).not.toBeNull();
    expect(preview!.width).toBe(width);
    expect(preview!.height).toBe(height);
    // Reduced preview carries an empty main Float32Array and stores the small grid separately.
    expect(preview!.data.length).toBe(0);
    const grid = getReducedSelectionPreviewGrid(preview!);
    expect(grid).not.toBeNull();
    expect(grid!.gridWidth).toBe(64);
    expect(grid!.bounds).toEqual({ x: grid!.bounds!.x, y: grid!.bounds!.y, w: 1, h: 1 });
  });

  it('matches full block summaries across incremental slices and boolean combinations', () => {
    const width = 26;
    const height = 19;
    const maskA = new Float32Array(width * height);
    const maskB = new Float32Array(width * height);

    for (let y = 2; y < 17; y += 1) {
      for (let x = 3; x < 18; x += 1) {
        maskA[y * width + x] = x === 17 ? 96 / 255 : 1;
      }
    }
    for (let y = 5; y < 18; y += 1) {
      for (let x = 10; x < 24; x += 1) {
        maskB[y * width + x] = x === 17 ? 96 / 255 : 200 / 255;
      }
    }

    const selA = createSelectionFromMask(width, height, maskA);
    const selB = createSelectionFromMask(width, height, maskB);

    const directA = buildSelectionBlockSummary(width, height, selA.data, selA.bounds);
    const builder = createIncrementalSelectionBlockSummaryBuilder(selA);
    let clock = 0;
    let stepped = null;
    while (!stepped) {
      stepped = advanceSelectionBlockSummaryBuilder(builder, 1, () => {
        clock += 0.2;
        return clock;
      });
    }
    expect(Array.from(stepped.states)).toEqual(Array.from(directA.states));
    expect(stepped.states).toContain(SELECTION_BLOCK_INSIDE);
    expect(stepped.states).toContain(SELECTION_BLOCK_MIXED);
    expect(stepped.states).toContain(SELECTION_BLOCK_OUTSIDE);

    attachSelectionBlockSummary(selB, buildSelectionBlockSummary(width, height, selB.data, selB.bounds));

    for (const mode of ['add', 'subtract', 'intersect'] as const) {
      const refCombined = combineSelections(selA, selB, mode, width, height)!;
      const ownedCombined = combineSelectionsOwned(selA, selB, mode, width, height)!;
      attachCombinedSelectionBlockSummary(selA, selB, ownedCombined, mode);

      const expectedSummary = buildSelectionBlockSummary(
        width,
        height,
        refCombined.data,
        refCombined.bounds,
      );
      const actualSummary = getSelectionBlockSummary(ownedCombined);
      expect(actualSummary).not.toBeNull();
      expect(Array.from(actualSummary!.states)).toEqual(Array.from(expectedSummary.states));
    }
  });
});
