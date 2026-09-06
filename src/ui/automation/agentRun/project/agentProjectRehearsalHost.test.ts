import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import type { ProjectLookMutationStepV1 } from '@/lib/automation/recipe/libraryVersionOutput';

import {
  createProjectLookRehearsalHostV1,
  type ProjectLookRehearsalCompositorV1,
  type ProjectLookRehearsalHostDepsV1,
  type ProjectLookRehearsalTargetV1,
} from './agentProjectRehearsalHost';

const EXPOSURE: ProjectLookMutationStepV1 = {
  type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.35 },
};

function target(index: number): ProjectLookRehearsalTargetV1 {
  return {
    documentRefId: `doc-${index.toString()}`,
    title: `photo-${index.toString()}.png`,
    tileDocumentId: `library/tile-${index.toString()}`,
  };
}

interface Harness {
  readonly deps: ProjectLookRehearsalHostDepsV1;
  readonly log: string[];
  readonly liveSources: { count: number; peak: number };
  readonly urls: { issued: string[]; revoked: string[] };
  readonly compositors: ProjectLookRehearsalCompositorV1[];
  drain(): Promise<void>;
}

function harness(overrides: Partial<ProjectLookRehearsalHostDepsV1> = {}): Harness {
  const log: string[] = [];
  const liveSources = { count: 0, peak: 0 };
  const urls = { issued: [] as string[], revoked: [] as string[] };
  const compositors: ProjectLookRehearsalCompositorV1[] = [];
  const scheduled: Array<() => void> = [];
  let renderedEdges: number[] = [];

  const deps: ProjectLookRehearsalHostDepsV1 = {
    createCompositor: () => {
      const compositor: ProjectLookRehearsalCompositorV1 = {
        renderTile: (_document, maxEdge) => {
          renderedEdges.push(maxEdge);
          log.push('render');
          return { width: 192, height: 144, data: new Uint8Array(192 * 144 * 4) };
        },
        isContextLost: () => false,
        dispose: () => { log.push('dispose'); },
      };
      compositors.push(compositor);
      log.push('create-compositor');
      return compositor;
    },
    loadComposite: async (tileDocumentId) => {
      liveSources.count += 1;
      liveSources.peak = Math.max(liveSources.peak, liveSources.count);
      log.push(`load:${tileDocumentId}`);
      return { width: 400, height: 300, data: new Uint8Array(4) };
    },
    createTileDocument: (source, title) => {
      liveSources.count -= 1;
      return createBlankDocument(Math.min(192, source.width), Math.min(144, source.height), title);
    },
    encodeTileUrl: async () => {
      const url = `blob:tile-${urls.issued.length.toString()}`;
      urls.issued.push(url);
      return url;
    },
    revokeUrl: (url) => { urls.revoked.push(url); },
    scheduleIdle: (callback) => {
      scheduled.push(callback);
      return () => {
        const index = scheduled.indexOf(callback);
        if (index >= 0) scheduled.splice(index, 1);
      };
    },
    ...overrides,
  };

  return {
    deps,
    log,
    liveSources,
    urls,
    compositors,
    async drain() {
      // Run every scheduled idle step to quiescence, exactly as an idle
      // callback chain would, without depending on a real scheduler.
      for (let guard = 0; guard < 200 && scheduled.length > 0; guard += 1) {
        const next = scheduled.shift();
        next?.();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      }
      expect(renderedEdges.every((edge) => edge === 192), 'every tile is rendered at the 192 px cap').toBe(true);
      renderedEdges = [];
    },
  };
}

describe('the rehearsal host', () => {
  it('renders every target through ONE compositor, one source at a time', async () => {
    const test = harness();
    const host = createProjectLookRehearsalHostV1(test.deps);

    host.start({ steps: [EXPOSURE], targets: [target(0), target(1), target(2)] });
    await test.drain();

    expect(host.getState().status).toBe('complete');
    expect(host.getState().done).toBe(3);
    expect(host.getState().tiles.map((tile) => tile.status)).toEqual(['ready', 'ready', 'ready']);
    // One context for the whole sheet.
    expect(test.log.filter((entry) => entry === 'create-compositor')).toHaveLength(1);
    // And never two full-size sources alive at once.
    expect(test.liveSources.peak).toBe(1);
  });

  it('caps the sheet at 23 others', async () => {
    const test = harness();
    const host = createProjectLookRehearsalHostV1(test.deps);

    host.start({ steps: [EXPOSURE], targets: Array.from({ length: 40 }, (_unused, index) => target(index)) });

    expect(host.getState().total).toBe(23);
  });

  it('discards a stale generation instead of landing it on the current sheet', async () => {
    const test = harness();
    const host = createProjectLookRehearsalHostV1(test.deps);

    host.start({ steps: [EXPOSURE], targets: [target(0), target(1)] });
    await test.drain();
    const firstUrls = [...test.urls.issued];

    // A changed recipe restarts under a new generation: every URL from the
    // previous one is revoked, not orphaned.
    host.start({ steps: [EXPOSURE], targets: [target(0)] });

    expect(test.urls.revoked).toEqual(expect.arrayContaining(firstUrls));
    expect(host.getState().tiles.map((tile) => tile.status)).toEqual(['pending']);
  });

  it('revokes every URL and disposes the one context on release', async () => {
    const test = harness();
    const host = createProjectLookRehearsalHostV1(test.deps);

    host.start({ steps: [EXPOSURE], targets: [target(0), target(1)] });
    await test.drain();
    const issued = [...test.urls.issued];

    host.release();

    expect(test.urls.revoked).toEqual(expect.arrayContaining(issued));
    expect(test.log.filter((entry) => entry === 'dispose')).toHaveLength(1);
    expect(host.getState().tiles).toEqual([]);
  });

  it('a lost context cancels the queue and stays unavailable', async () => {
    let lost = false;
    const test = harness({
      createCompositor: () => ({
        renderTile: () => {
          lost = true;
          throw new Error('context lost mid-render');
        },
        isContextLost: () => lost,
        dispose: () => undefined,
      }),
    });
    const host = createProjectLookRehearsalHostV1(test.deps);

    host.start({ steps: [EXPOSURE], targets: [target(0), target(1), target(2)] });
    await test.drain();

    expect(host.getState().status).toBe('unavailable');
    // No half-rendered grid: every pending tile says so.
    expect(host.getState().tiles.every((tile) => tile.status === 'unavailable')).toBe(true);

    // And a restart does not quietly retry on a dead context.
    host.start({ steps: [EXPOSURE], targets: [target(0)] });
    expect(host.getState().status).toBe('unavailable');
  });

  it('refuses the WHOLE sheet when the look cannot be derived', async () => {
    const test = harness();
    const host = createProjectLookRehearsalHostV1(test.deps);

    host.start({
      steps: [EXPOSURE, { type: 'minted-effect-add', op: 'not-a-real-op', scope: 'document' }],
      targets: [target(0), target(1)],
    });
    await test.drain();

    expect(host.getState().status).toBe('unavailable');
    expect(test.urls.issued).toEqual([]);
  });

  it('marks an unreadable source unavailable and keeps going', async () => {
    const test = harness({
      loadComposite: async (tileDocumentId) => (tileDocumentId.endsWith('1') ? null : { width: 8, height: 8, data: new Uint8Array(4) }),
    });
    const host = createProjectLookRehearsalHostV1(test.deps);

    host.start({ steps: [EXPOSURE], targets: [target(0), target(1), target(2)] });
    await test.drain();

    expect(host.getState().tiles.map((tile) => tile.status)).toEqual(['ready', 'unavailable', 'ready']);
    expect(host.getState().status).toBe('complete');
  });

  it('exclusion narrows the count and releases that tile picture', async () => {
    const test = harness();
    const host = createProjectLookRehearsalHostV1(test.deps);

    host.start({ steps: [EXPOSURE], targets: [target(0), target(1)] });
    await test.drain();
    expect(host.getState().total).toBe(2);

    host.exclude('doc-0');

    expect(host.getState().total).toBe(1);
    expect(host.getState().tiles[0]?.status).toBe('excluded');
    expect(host.getState().tiles[0]?.afterUrl).toBeNull();
    expect(test.urls.revoked).toContain(test.urls.issued[0]);

    // Including it again re-queues it rather than resurrecting a revoked URL.
    host.include('doc-0');
    expect(host.getState().tiles[0]?.status).toBe('pending');
    await test.drain();
    expect(host.getState().tiles[0]?.status).toBe('ready');
  });

  it('publishes to subscribers and stops after unsubscribe', async () => {
    const test = harness();
    const host = createProjectLookRehearsalHostV1(test.deps);
    const listener = vi.fn();
    const unsubscribe = host.subscribe(listener);

    host.start({ steps: [EXPOSURE], targets: [target(0)] });
    await test.drain();
    const seen = listener.mock.calls.length;
    expect(seen).toBeGreaterThan(0);

    unsubscribe();
    host.start({ steps: [EXPOSURE], targets: [target(0)] });

    expect(listener.mock.calls.length).toBe(seen);
  });
  it('never resurrects an excluded source or overlaps loads while it is in flight', async () => {
    let releaseFirst: ((value: { width: number; height: number; data: Uint8Array }) => void) | null = null;
    let loads = 0;
    const test = harness({
      loadComposite: () => {
        loads += 1;
        if (loads === 1) return new Promise((resolve) => { releaseFirst = resolve; });
        return Promise.resolve({ width: 8, height: 8, data: new Uint8Array(4) });
      },
    });
    const host = createProjectLookRehearsalHostV1(test.deps);
    host.start({ steps: [EXPOSURE], targets: [target(0), target(1)] });
    await test.drain();
    expect(loads).toBe(1);
    host.exclude('doc-0');
    host.exclude('doc-1');
    host.include('doc-1');
    await test.drain();
    expect(loads).toBe(1);
    if (!releaseFirst) throw new Error('First load did not start.');
    (releaseFirst as (value: { width: number; height: number; data: Uint8Array }) => void)({ width: 8, height: 8, data: new Uint8Array(4) });
    await test.drain();
    await test.drain();
    expect(host.getState().tiles.map((tile) => tile.status)).toEqual(['excluded', 'ready']);
    expect(host.getState().tiles[0]?.afterUrl).toBeNull();
    expect(loads).toBe(2);
  });

  it('captures both faces from the same bounded document and revokes both on exclusion', async () => {
    const rendered: number[] = [];
    const test = harness({ createCompositor: () => ({
      renderTile: (document) => { rendered.push(document.layers.length); return { width: 8, height: 8, data: new Uint8Array(256) }; },
      isContextLost: () => false, dispose: () => undefined,
    }) });
    const host = createProjectLookRehearsalHostV1(test.deps);
    host.start({ steps: [EXPOSURE], targets: [target(0)] });
    await test.drain();
    expect(rendered).toEqual([1, 2]);
    const tile = host.getState().tiles[0];
    expect(tile?.beforeUrl).toBeTruthy();
    expect(tile?.beforeUrl).not.toBe(tile?.afterUrl);
    host.exclude('doc-0');
    expect(test.urls.revoked).toEqual(expect.arrayContaining([tile?.beforeUrl, tile?.afterUrl]));
  });

});
