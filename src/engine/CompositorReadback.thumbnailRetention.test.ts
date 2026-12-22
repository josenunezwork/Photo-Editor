import { describe, expect, it } from 'vitest';

import {
  layerThumbnailSize,
  retainLayerThumbnails,
  retainLayerThumbnailsAsync,
  type RetainedLayerThumbnail,
  type RetainedThumbnailImage,
} from './layerThumbnailRetention';

/**
 * A stand-in for the engine's layer residency proof. `generation` moves when
 * the layer's pixel sources are written; `provable` models the compositor
 * refusing to mint a proof (no texture, lost context, pending GL error).
 */
interface FakeWitness {
  readonly layerId: string;
  readonly generation: number;
}

class FakeSources {
  readonly generations = new Map<string, number>();
  readonly images = new Map<string, RetainedThumbnailImage>();
  readonly unprovable = new Set<string>();
  /** Every port call, in order — the readback is the expensive half. */
  readonly calls: string[] = [];

  constructor(layerIds: readonly string[]) {
    for (const layerId of layerIds) {
      this.generations.set(layerId, 1);
      this.images.set(layerId, { layer: `${layerId}-layer-1` });
    }
  }

  write(layerId: string, image: RetainedThumbnailImage): void {
    this.generations.set(layerId, (this.generations.get(layerId) ?? 0) + 1);
    this.images.set(layerId, image);
  }

  /** Advances the proof without changing a single pixel. */
  touch(layerId: string): void {
    this.generations.set(layerId, (this.generations.get(layerId) ?? 0) + 1);
  }

  readbacks(): string[] {
    return this.calls.filter((call) => call.startsWith('image:'));
  }

  ports() {
    return {
      captureWitness: (layerId: string): FakeWitness | null => {
        this.calls.push(`witness:${layerId}`);

        if (this.unprovable.has(layerId)) {
          return null;
        }

        return { layerId, generation: this.generations.get(layerId) ?? 0 };
      },
      witnessCurrent: (witness: FakeWitness): boolean => {
        this.calls.push(`current:${witness.layerId}`);
        return this.generations.get(witness.layerId) === witness.generation;
      },
      captureImage: (layerId: string): RetainedThumbnailImage => {
        this.calls.push(`image:${layerId}`);
        return { ...(this.images.get(layerId) ?? {}) };
      },
    };
  }
}

function newRetained(): Map<string, RetainedLayerThumbnail<FakeWitness>> {
  return new Map<string, RetainedLayerThumbnail<FakeWitness>>();
}

describe('retainLayerThumbnails', () => {
  it('reads every layer back on the first pass and publishes the result', () => {
    const sources = new FakeSources(['a', 'b']);
    const retained = newRetained();

    const plan = retainLayerThumbnails(['a', 'b'], retained, sources.ports());

    expect(plan.readbackLayerIds).toEqual(['a', 'b']);
    expect(plan.changed).toBe(true);
    expect(plan.images).toEqual({ a: { layer: 'a-layer-1' }, b: { layer: 'b-layer-1' } });
  });

  it('takes the resource proof before the readback it will be retained against', () => {
    const sources = new FakeSources(['a']);

    retainLayerThumbnails(['a'], newRetained(), sources.ports());

    expect(sources.calls.indexOf('witness:a')).toBeGreaterThanOrEqual(0);
    expect(sources.calls.indexOf('image:a')).toBeGreaterThan(sources.calls.indexOf('witness:a'));
  });

  // ── Direction 1: unchanged resources must NOT be re-read ────────────────────

  it('re-reads nothing when no layer resource moved', () => {
    const sources = new FakeSources(['a', 'b']);
    const retained = newRetained();

    const first = retainLayerThumbnails(['a', 'b'], retained, sources.ports());
    sources.calls.length = 0;
    const second = retainLayerThumbnails(['a', 'b'], retained, sources.ports());

    expect(sources.readbacks()).toEqual([]);
    expect(second.readbackLayerIds).toEqual([]);
    expect(second.changed).toBe(false);
    expect(second.images.a).toBe(first.images.a);
    expect(second.images.b).toBe(first.images.b);
  });

  it('re-reads only the layer whose resource proof went stale', () => {
    const sources = new FakeSources(['a', 'b', 'c']);
    const retained = newRetained();

    const first = retainLayerThumbnails(['a', 'b', 'c'], retained, sources.ports());
    sources.write('b', { layer: 'b-layer-2' });
    sources.calls.length = 0;
    const second = retainLayerThumbnails(['a', 'b', 'c'], retained, sources.ports());

    expect(sources.readbacks()).toEqual(['image:b']);
    expect(second.readbackLayerIds).toEqual(['b']);
    expect(second.changed).toBe(true);
    expect(second.images.a).toBe(first.images.a);
    expect(second.images.c).toBe(first.images.c);
    expect(second.images.b).toEqual({ layer: 'b-layer-2' });
  });

  // ── Direction 2: changed resources MUST be re-read ──────────────────────────

  it('refreshes a layer whose mask alone changed', () => {
    const sources = new FakeSources(['a']);
    const retained = newRetained();

    retainLayerThumbnails(['a'], retained, sources.ports());
    sources.write('a', { layer: 'a-layer-1', mask: 'a-mask-2' });
    const second = retainLayerThumbnails(['a'], retained, sources.ports());

    expect(second.readbackLayerIds).toEqual(['a']);
    expect(second.changed).toBe(true);
    expect(second.images.a).toEqual({ layer: 'a-layer-1', mask: 'a-mask-2' });
  });

  it('refreshes a layer whose mask was removed', () => {
    const sources = new FakeSources(['a']);
    sources.images.set('a', { layer: 'a-layer-1', mask: 'a-mask-1' });
    const retained = newRetained();

    retainLayerThumbnails(['a'], retained, sources.ports());
    sources.write('a', { layer: 'a-layer-1' });
    const second = retainLayerThumbnails(['a'], retained, sources.ports());

    expect(second.changed).toBe(true);
    expect(second.images.a.mask).toBeUndefined();
  });

  it('never treats an unprovable layer as unchanged', () => {
    const sources = new FakeSources(['a']);
    sources.unprovable.add('a');
    const retained = newRetained();

    retainLayerThumbnails(['a'], retained, sources.ports());
    sources.calls.length = 0;
    const second = retainLayerThumbnails(['a'], retained, sources.ports());

    expect(sources.readbacks()).toEqual(['image:a']);
    expect(second.readbackLayerIds).toEqual(['a']);
    // Re-read, but byte-identical: no publication churn for a layer that has
    // no pixel source to prove (a group or adjustment layer).
    expect(second.changed).toBe(false);
  });

  it('publishes an unprovable layer whose pixels did move', () => {
    const sources = new FakeSources(['a']);
    sources.unprovable.add('a');
    const retained = newRetained();

    retainLayerThumbnails(['a'], retained, sources.ports());
    sources.images.set('a', { layer: 'a-layer-2' });
    const second = retainLayerThumbnails(['a'], retained, sources.ports());

    expect(second.changed).toBe(true);
    expect(second.images.a).toEqual({ layer: 'a-layer-2' });
  });

  it('adopts the fresh proof after a re-read that reproduced the same image', () => {
    const sources = new FakeSources(['a']);
    const retained = newRetained();

    retainLayerThumbnails(['a'], retained, sources.ports());
    // The proof moves, the pixels do not — an edit that round-tripped.
    sources.touch('a');
    const second = retainLayerThumbnails(['a'], retained, sources.ports());
    sources.calls.length = 0;
    const third = retainLayerThumbnails(['a'], retained, sources.ports());

    expect(second.readbackLayerIds).toEqual(['a']);
    expect(second.changed).toBe(false);
    // If the equal-image branch kept the stale proof, this pass would re-read
    // forever and the retention would buy nothing.
    expect(sources.readbacks()).toEqual([]);
    expect(third.readbackLayerIds).toEqual([]);
  });

  // ── Identity bookkeeping ───────────────────────────────────────────────────

  it('drops retained entries for layers that left the document', () => {
    const sources = new FakeSources(['a', 'b']);
    const retained = newRetained();

    retainLayerThumbnails(['a', 'b'], retained, sources.ports());
    sources.calls.length = 0;
    const second = retainLayerThumbnails(['a'], retained, sources.ports());

    expect([...retained.keys()]).toEqual(['a']);
    expect(second.images).toEqual({ a: { layer: 'a-layer-1' } });
    expect(second.changed).toBe(true);
    expect(sources.readbacks()).toEqual([]);
  });

  it('reads back only the layer a document gained', () => {
    const sources = new FakeSources(['a', 'b']);
    const retained = newRetained();

    retainLayerThumbnails(['a'], retained, sources.ports());
    sources.calls.length = 0;
    const second = retainLayerThumbnails(['a', 'b'], retained, sources.ports());

    expect(sources.readbacks()).toEqual(['image:b']);
    expect(second.changed).toBe(true);
    expect(second.images).toEqual({ a: { layer: 'a-layer-1' }, b: { layer: 'b-layer-1' } });
  });

  it('does not republish for a pure reorder', () => {
    const sources = new FakeSources(['a', 'b']);
    const retained = newRetained();

    retainLayerThumbnails(['a', 'b'], retained, sources.ports());
    sources.calls.length = 0;
    const second = retainLayerThumbnails(['b', 'a'], retained, sources.ports());

    expect(sources.readbacks()).toEqual([]);
    expect(second.changed).toBe(false);
  });
});

describe('retainLayerThumbnailsAsync', () => {
  it('reuses valid retained entries and resolves changed layers asynchronously', async () => {
    const sources = new FakeSources(['a', 'b']);
    const retained = newRetained();
    const syncPorts = sources.ports();
    const asyncPorts = {
      ...syncPorts,
      captureImage: async (layerId: string) => syncPorts.captureImage(layerId),
    };

    const first = await retainLayerThumbnailsAsync(['a', 'b'], retained, asyncPorts);
    expect(first?.changed).toBe(true);
    expect(first?.readbackLayerIds).toEqual(['a', 'b']);

    sources.calls.length = 0;
    const second = await retainLayerThumbnailsAsync(['a', 'b'], retained, asyncPorts);
    expect(second?.changed).toBe(false);
    expect(sources.readbacks()).toEqual([]);
  });

  it('returns null and leaves retained untouched when aborted', async () => {
    const sources = new FakeSources(['a']);
    const retained = newRetained();
    const controller = new AbortController();
    const syncPorts = sources.ports();
    const asyncPorts = {
      ...syncPorts,
      captureImage: async (layerId: string) => {
        controller.abort();
        return syncPorts.captureImage(layerId);
      },
    };

    const plan = await retainLayerThumbnailsAsync(['a'], retained, asyncPorts, controller.signal);
    expect(plan).toBeNull();
    expect(retained.size).toBe(0);
  });
});

describe('layerThumbnailSize', () => {
  it('keeps the proportions of the source', () => {
    expect(layerThumbnailSize({ w: 1600, h: 1067 })).toEqual({ width: 64, height: 43 });
    expect(layerThumbnailSize({ w: 300, h: 1200 })).toEqual({ width: 16, height: 64 });
  });

  it('never collapses a very thin or empty layer to nothing', () => {
    expect(layerThumbnailSize({ w: 4000, h: 2 })).toEqual({ width: 64, height: 4 });
    expect(layerThumbnailSize({ w: 0, h: 0 })).toEqual({ width: 4, height: 4 });
  });
});
