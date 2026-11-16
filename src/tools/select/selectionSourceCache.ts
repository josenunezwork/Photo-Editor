import type {
  CompositeReadbackWitnessV1,
  LayerResourceResidencyWitnessV1,
  ReadbackPixels,
} from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';

export interface SelectionReadbackCompositor {
  readLayerPixelsSrgb(layer: Layer): ReadbackPixels | null;
  readCompositePixelsSrgb(document: Document): ReadbackPixels;
  readLayerPixelsSrgbAsync?(layer: Layer, signal?: AbortSignal): Promise<ReadbackPixels | null>;
  readCompositePixelsSrgbAsync?(document: Document, signal?: AbortSignal): Promise<ReadbackPixels | null>;
  captureLayerResourceWitness?(layerId: string, width: number, height: number): LayerResourceResidencyWitnessV1 | null;
  layerResourceWitnessMatches?(witness: LayerResourceResidencyWitnessV1): boolean;
  captureCompositeReadbackWitness?(document: Document): CompositeReadbackWitnessV1 | null;
  compositeReadbackWitnessMatches?(witness: CompositeReadbackWitnessV1, document: Document): boolean;
}

export interface CachedSelectionSource {
  readonly sourceKey: string;
  readonly pixels: ReadbackPixels;
  readonly fromCache: boolean;
  readonly readbackMs: number;
}

interface RetainedLayerEntry {
  readonly compositor: SelectionReadbackCompositor;
  readonly layerId: string;
  readonly witness: LayerResourceResidencyWitnessV1;
  readonly sourceKey: string;
  readonly pixels: ReadbackPixels;
}

interface RetainedCompositeEntry {
  readonly compositor: SelectionReadbackCompositor;
  readonly witness: CompositeReadbackWitnessV1;
  readonly sourceKey: string;
  readonly pixels: ReadbackPixels;
}

interface InFlightReadback {
  readonly controller: AbortController;
  readonly promise: Promise<CachedSelectionSource | null>;
  waiters: number;
}

/**
 * Retains at most one layer readback and one composite readback alongside an
 * exact GPU residency witness from {@link Compositor}.
 *
 * A cached entry is reused only while the compositor proves its underlying GPU
 * textures, masks, source revisions, and selection-clipped effect dependencies
 * are unchanged. Unwitnessed readbacks (for example unit-test mocks or lost GL
 * contexts) fail closed and are never retained across calls.
 */
export class SelectionSourceCache {
  private nextId = 1;
  private retainedLayer: RetainedLayerEntry | null = null;
  private retainedComposite: RetainedCompositeEntry | null = null;
  private inFlightLayer: {
    compositor: SelectionReadbackCompositor;
    layerId: string;
    entry: InFlightReadback;
  } | null = null;
  private inFlightComposite: {
    compositor: SelectionReadbackCompositor;
    documentId: string;
    revision: number;
    entry: InFlightReadback;
  } | null = null;

  private allocateKey(prefix: 'layer' | 'composite'): string {
    const id = this.nextId;
    this.nextId += 1;
    return `sel-${prefix}-${id}`;
  }

  clear(): void {
    this.retainedLayer = null;
    this.retainedComposite = null;
    if (this.inFlightLayer) {
      this.inFlightLayer.entry.controller.abort();
      this.inFlightLayer = null;
    }
    if (this.inFlightComposite) {
      this.inFlightComposite.entry.controller.abort();
      this.inFlightComposite = null;
    }
  }

  getCachedLayer(compositor: SelectionReadbackCompositor, layer: Layer): CachedSelectionSource | null {
    const cached = this.retainedLayer;
    if (
      !cached
      || cached.compositor !== compositor
      || cached.layerId !== layer.id
      || typeof compositor.layerResourceWitnessMatches !== 'function'
    ) {
      return null;
    }

    const size = layerSourceSize(layer);
    if (
      cached.pixels.width !== size.w
      || cached.pixels.height !== size.h
      || !compositor.layerResourceWitnessMatches(cached.witness)
    ) {
      this.retainedLayer = null;
      return null;
    }

    return {
      sourceKey: cached.sourceKey,
      pixels: cached.pixels,
      fromCache: true,
      readbackMs: 0,
    };
  }

  getCachedComposite(compositor: SelectionReadbackCompositor, document: Document): CachedSelectionSource | null {
    const cached = this.retainedComposite;
    if (
      !cached
      || cached.compositor !== compositor
      || typeof compositor.compositeReadbackWitnessMatches !== 'function'
    ) {
      return null;
    }

    if (
      cached.pixels.width !== document.width
      || cached.pixels.height !== document.height
      || !compositor.compositeReadbackWitnessMatches(cached.witness, document)
    ) {
      this.retainedComposite = null;
      return null;
    }

    return {
      sourceKey: cached.sourceKey,
      pixels: cached.pixels,
      fromCache: true,
      readbackMs: 0,
    };
  }

  readLayerSync(compositor: SelectionReadbackCompositor, layer: Layer): CachedSelectionSource | null {
    if (layer.type !== 'raster') {
      return null;
    }

    const hit = this.getCachedLayer(compositor, layer);
    if (hit) {
      return hit;
    }

    const size = layerSourceSize(layer);
    const witness = compositor.captureLayerResourceWitness?.(layer.id, size.w, size.h) ?? null;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const pixels = compositor.readLayerPixelsSrgb(layer);
    const readbackMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;

    if (!pixels) {
      return null;
    }

    const sourceKey = this.allocateKey('layer');
    if (
      witness !== null
      && typeof compositor.layerResourceWitnessMatches === 'function'
      && compositor.layerResourceWitnessMatches(witness)
    ) {
      this.retainedLayer = {
        compositor,
        layerId: layer.id,
        witness,
        sourceKey,
        pixels,
      };
    }

    return { sourceKey, pixels, fromCache: false, readbackMs };
  }

  readCompositeSync(compositor: SelectionReadbackCompositor, document: Document): CachedSelectionSource {
    const hit = this.getCachedComposite(compositor, document);
    if (hit) {
      return hit;
    }

    const witness = compositor.captureCompositeReadbackWitness?.(document) ?? null;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const pixels = compositor.readCompositePixelsSrgb(document);
    const readbackMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
    const sourceKey = this.allocateKey('composite');

    if (
      witness !== null
      && typeof compositor.compositeReadbackWitnessMatches === 'function'
      && compositor.compositeReadbackWitnessMatches(witness, document)
    ) {
      this.retainedComposite = {
        compositor,
        witness,
        sourceKey,
        pixels,
      };
    }

    return { sourceKey, pixels, fromCache: false, readbackMs };
  }

  async readLayerAsync(
    compositor: SelectionReadbackCompositor,
    layer: Layer,
    signal?: AbortSignal,
  ): Promise<CachedSelectionSource | null> {
    if (signal?.aborted || layer.type !== 'raster') {
      return null;
    }

    const hit = this.getCachedLayer(compositor, layer);
    if (hit) {
      return hit;
    }

    if (typeof compositor.readLayerPixelsSrgbAsync !== 'function') {
      return this.readLayerSync(compositor, layer);
    }

    if (
      this.inFlightLayer
      && this.inFlightLayer.compositor === compositor
      && this.inFlightLayer.layerId === layer.id
      && !this.inFlightLayer.entry.controller.signal.aborted
    ) {
      const existing = this.inFlightLayer.entry;
      return this.awaitShared(existing, () => {
        if (this.inFlightLayer?.entry === existing) {
          this.inFlightLayer = null;
        }
      }, signal);
    }

    const controller = new AbortController();
    const size = layerSourceSize(layer);
    const witness = compositor.captureLayerResourceWitness?.(layer.id, size.w, size.h) ?? null;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;

    const promise = compositor.readLayerPixelsSrgbAsync(layer, controller.signal).then((pixels) => {
      if (!pixels || controller.signal.aborted) {
        return null;
      }

      const readbackMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
      const sourceKey = this.allocateKey('layer');
      if (
        witness !== null
        && typeof compositor.layerResourceWitnessMatches === 'function'
        && compositor.layerResourceWitnessMatches(witness)
      ) {
        this.retainedLayer = {
          compositor,
          layerId: layer.id,
          witness,
          sourceKey,
          pixels,
        };
      }

      return { sourceKey, pixels, fromCache: false, readbackMs };
    });

    const shared: InFlightReadback = { controller, promise, waiters: 0 };
    this.inFlightLayer = { compositor, layerId: layer.id, entry: shared };

    return this.awaitShared(shared, () => {
      if (this.inFlightLayer?.entry === shared) {
        this.inFlightLayer = null;
      }
    }, signal);
  }

  async readCompositeAsync(
    compositor: SelectionReadbackCompositor,
    document: Document,
    signal?: AbortSignal,
  ): Promise<CachedSelectionSource | null> {
    if (signal?.aborted) {
      return null;
    }

    const hit = this.getCachedComposite(compositor, document);
    if (hit) {
      return hit;
    }

    if (typeof compositor.readCompositePixelsSrgbAsync !== 'function') {
      return this.readCompositeSync(compositor, document);
    }

    if (
      this.inFlightComposite
      && this.inFlightComposite.compositor === compositor
      && this.inFlightComposite.documentId === document.id
      && this.inFlightComposite.revision === document.revision
      && !this.inFlightComposite.entry.controller.signal.aborted
    ) {
      const existing = this.inFlightComposite.entry;
      return this.awaitShared(existing, () => {
        if (this.inFlightComposite?.entry === existing) {
          this.inFlightComposite = null;
        }
      }, signal);
    }

    const controller = new AbortController();
    const witness = compositor.captureCompositeReadbackWitness?.(document) ?? null;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;

    const promise = compositor.readCompositePixelsSrgbAsync(document, controller.signal).then((pixels) => {
      if (!pixels || controller.signal.aborted) {
        return null;
      }

      const readbackMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
      const sourceKey = this.allocateKey('composite');
      if (
        witness !== null
        && typeof compositor.compositeReadbackWitnessMatches === 'function'
        && compositor.compositeReadbackWitnessMatches(witness, document)
      ) {
        this.retainedComposite = {
          compositor,
          witness,
          sourceKey,
          pixels,
        };
      }

      return { sourceKey, pixels, fromCache: false, readbackMs };
    });

    const shared: InFlightReadback = { controller, promise, waiters: 0 };
    this.inFlightComposite = {
      compositor,
      documentId: document.id,
      revision: document.revision,
      entry: shared,
    };

    return this.awaitShared(shared, () => {
      if (this.inFlightComposite?.entry === shared) {
        this.inFlightComposite = null;
      }
    }, signal);
  }

  private async awaitShared(
    shared: InFlightReadback,
    onCleanup: () => void,
    signal?: AbortSignal,
  ): Promise<CachedSelectionSource | null> {
    if (signal?.aborted) {
      return null;
    }

    shared.waiters += 1;
    let abortedByCaller = false;
    let resolveEarly: ((value: null) => void) | null = null;
    const earlyAbortPromise = signal
      ? new Promise<null>((resolve) => {
          resolveEarly = resolve;
        })
      : null;

    const onAbort = () => {
      abortedByCaller = true;
      shared.waiters = Math.max(0, shared.waiters - 1);
      if (shared.waiters === 0) {
        shared.controller.abort();
        onCleanup();
      }
      resolveEarly?.(null);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const result = earlyAbortPromise
        ? await Promise.race([shared.promise, earlyAbortPromise])
        : await shared.promise;
      return abortedByCaller || signal?.aborted ? null : result;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (!abortedByCaller) {
        shared.waiters = Math.max(0, shared.waiters - 1);
        if (shared.waiters === 0) {
          onCleanup();
        }
      }
    }
  }
}
