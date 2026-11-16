import { describe, expect, it, vi } from 'vitest';

import type {
  CompositeReadbackWitnessV1,
  LayerResourceResidencyWitnessV1,
} from '@/engine/Compositor';
import { createDocument, setDocumentSelection } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { SelectionSourceCache, type SelectionReadbackCompositor } from './selectionSourceCache';

describe('SelectionSourceCache', () => {
  it('reuses a witnessed layer readback across selection-only document revisions and invalidates on GPU source drift', async () => {
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 4, height: 3 });
    const doc = createDocument({ name: 'Doc', width: 4, height: 3, layers: [layer] });
    let gpuGeneration = 1;
    let reads = 0;

    const compositor: SelectionReadbackCompositor = {
      readLayerPixelsSrgb: vi.fn(() => {
        reads += 1;
        return { width: 4, height: 3, data: new Uint8Array(48).fill(gpuGeneration) };
      }),
      readCompositePixelsSrgb: vi.fn(() => ({ width: 4, height: 3, data: new Uint8Array(48) })),
      readLayerPixelsSrgbAsync: vi.fn(async () => {
        reads += 1;
        return { width: 4, height: 3, data: new Uint8Array(48).fill(gpuGeneration) };
      }),
      captureLayerResourceWitness: () => ({ gen: gpuGeneration }) as unknown as LayerResourceResidencyWitnessV1,
      layerResourceWitnessMatches: (witness) =>
        (witness as unknown as { gen: number }).gen === gpuGeneration,
    };

    const cache = new SelectionSourceCache();
    const first = await cache.readLayerAsync(compositor, layer);
    expect(first).not.toBeNull();
    expect(first?.fromCache).toBe(false);
    expect(reads).toBe(1);

    // Committing a selection advances document.revision without changing layer pixels: cache must still hit.
    const docAfterSelection = setDocumentSelection(doc, createFullSelection(4, 3));
    expect(docAfterSelection.revision).toBeGreaterThan(doc.revision);
    const second = await cache.readLayerAsync(compositor, docAfterSelection.layers[0]!);
    expect(second?.fromCache).toBe(true);
    expect(second?.sourceKey).toBe(first?.sourceKey);
    expect(reads).toBe(1);

    // An uncommitted paint stroke mutates GPU pixels without changing document.revision: cache must miss!
    gpuGeneration += 1;
    const afterStroke = await cache.readLayerAsync(compositor, docAfterSelection.layers[0]!);
    expect(afterStroke?.fromCache).toBe(false);
    expect(afterStroke?.sourceKey).not.toBe(first?.sourceKey);
    expect(afterStroke?.pixels.data[0]).toBe(2);
    expect(reads).toBe(2);
  });

  it('fails closed (never retains) when the compositor cannot provide a GPU witness', () => {
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 2, height: 2 });
    let reads = 0;
    const mockCompositor: SelectionReadbackCompositor = {
      readLayerPixelsSrgb: () => {
        reads += 1;
        return { width: 2, height: 2, data: new Uint8Array(16).fill(reads) };
      },
      readCompositePixelsSrgb: () => ({ width: 2, height: 2, data: new Uint8Array(16) }),
    };

    const cache = new SelectionSourceCache();
    const first = cache.readLayerSync(mockCompositor, layer);
    const second = cache.readLayerSync(mockCompositor, layer);

    expect(reads).toBe(2);
    expect(first?.pixels.data[0]).toBe(1);
    expect(second?.pixels.data[0]).toBe(2);
  });

  it('invalidates composite cache on selection change only when live effects read the selection clip', async () => {
    const plainLayer = createRasterLayer({ id: 'plain', name: 'Plain', width: 4, height: 4 });
    const plainDoc = createDocument({ name: 'PlainDoc', width: 4, height: 4, layers: [plainLayer] });
    let compositeReads = 0;

    const makeCompositor = (): SelectionReadbackCompositor => ({
      readLayerPixelsSrgb: () => null,
      readCompositePixelsSrgb: () => ({ width: 4, height: 4, data: new Uint8Array(64) }),
      readCompositePixelsSrgbAsync: async () => {
        compositeReads += 1;
        return { width: 4, height: 4, data: new Uint8Array(64).fill(compositeReads) };
      },
      captureCompositeReadbackWitness: (doc) => ({
        layers: doc.layers,
        readsSelection: doc.layers.some((l) => l.visible && l.effects.some((e) => e.enabled)),
        selection: doc.selection,
      }) as unknown as CompositeReadbackWitnessV1,
      compositeReadbackWitnessMatches: (witness, doc) => {
        const w = witness as unknown as {
          layers: typeof doc.layers;
          readsSelection: boolean;
          selection: typeof doc.selection;
        };
        if (w.layers !== doc.layers) return false;
        const nowReads = doc.layers.some((l) => l.visible && l.effects.some((e) => e.enabled));
        if ((w.readsSelection || nowReads) && w.selection !== doc.selection) return false;
        return true;
      },
    });

    const compositor = makeCompositor();
    const cache = new SelectionSourceCache();

    const first = await cache.readCompositeAsync(compositor, plainDoc);
    const plainSelected = setDocumentSelection(plainDoc, createFullSelection(4, 4));
    const second = await cache.readCompositeAsync(compositor, plainSelected);
    expect(compositeReads).toBe(1);
    expect(second?.sourceKey).toBe(first?.sourceKey);

    // Now on a document with an active selection-clipped effect, changing selection must re-read.
    const fxLayer = {
      ...plainLayer,
      effects: [{ id: 'fx-1', type: 'gaussian-blur' as const, params: { radius: 4 }, enabled: true }],
    };
    const fxDoc = createDocument({ name: 'FxDoc', width: 4, height: 4, layers: [fxLayer] });
    await cache.readCompositeAsync(compositor, fxDoc);
    expect(compositeReads).toBe(2);

    const fxSelected = setDocumentSelection(fxDoc, createFullSelection(4, 4));
    await cache.readCompositeAsync(compositor, fxSelected);
    expect(compositeReads).toBe(3);
  });

  it('coalesces concurrent async readbacks and cancels underlying GPU fence wait only when all waiters abort', async () => {
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 2, height: 2 });
    let underlyingAborted = false;
    let resolveReadback: ((value: { width: number; height: number; data: Uint8Array }) => void) | null = null;
    let reads = 0;

    const compositor: SelectionReadbackCompositor = {
      readLayerPixelsSrgb: () => null,
      readCompositePixelsSrgb: () => ({ width: 2, height: 2, data: new Uint8Array(16) }),
      readLayerPixelsSrgbAsync: (_layer, signal) => {
        reads += 1;
        signal?.addEventListener('abort', () => {
          underlyingAborted = true;
        });
        return new Promise((resolve) => {
          resolveReadback = resolve;
        });
      },
      captureLayerResourceWitness: () => ({}) as LayerResourceResidencyWitnessV1,
      layerResourceWitnessMatches: () => true,
    };

    const cache = new SelectionSourceCache();
    const abortA = new AbortController();
    const abortB = new AbortController();
    const promiseA = cache.readLayerAsync(compositor, layer, abortA.signal);
    const promiseB = cache.readLayerAsync(compositor, layer, abortB.signal);

    expect(reads).toBe(1);

    // Aborting waiter A detaches A immediately without aborting waiter B's GPU readback.
    abortA.abort();
    expect(await promiseA).toBeNull();
    expect(underlyingAborted).toBe(false);

    resolveReadback!({ width: 2, height: 2, data: new Uint8Array(16).fill(99) });
    const resB = await promiseB;
    expect(resB?.pixels.data[0]).toBe(99);

    // When the sole waiter aborts, the underlying signal aborts immediately.
    cache.clear();
    const abortSole = new AbortController();
    const solePromise = cache.readLayerAsync(compositor, layer, abortSole.signal);
    abortSole.abort();
    expect(await solePromise).toBeNull();
    expect(underlyingAborted).toBe(true);
  });
});
