/**
 * CR9 § 3C — the rehearsal host: one hidden compositor, one photo at a time.
 *
 * The sheet promises an honest preview of a kept look across up to 23 photos.
 * The naive way to build it — decode every source, render them all, keep the
 * results — allocates twenty-three full-size RGBA buffers and a second WebGL
 * context on a device that may already be near its limit. So this host is
 * built around three refusals:
 *
 * 1. **One source at a time.** A composite is loaded, downsampled into a
 *    bounded tile, rendered, encoded, and released before the next one starts.
 *    Peak memory is one full source plus one 192 px tile, not twenty-three of
 *    either.
 * 2. **One context, ever.** The compositor is created on the first eligible
 *    rehearsal and disposed when the last lease releases. A lost context is
 *    terminal for the sheet: it cancels the queue and says so, and it never
 *    silently retries or falls back to a 2D approximation of the look.
 * 3. **One generation.** Every scheduled step carries the generation it was
 *    queued under. A changed recipe, a changed project, an exclusion, or an
 *    unmount bumps it, and in-flight work discards its own result and revokes
 *    its own URL rather than landing on a sheet that has moved on.
 *
 * It is advisory and inert by construction: no store write, no history entry,
 * no document isolation, no editor tab, no provider call, no durable record.
 * Nothing here can start, stop, or authorise a target.
 */

import type { Document } from '@/model/Document';
import type { ProjectLookMutationStepV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import {
  deriveProjectLookRehearsalDocumentV1,
  PROJECT_LOOK_REHEARSAL_MAX_EDGE_PX,
  PROJECT_LOOK_REHEARSAL_MAX_TILES,
} from '@/lib/automation/agent/project/agentProjectRehearsal';

/** One target the sheet may rehearse. Ids and a title; never a raster. */
export interface ProjectLookRehearsalTargetV1 {
  readonly documentRefId: string;
  readonly title: string;
  readonly tileDocumentId: string;
}

export type ProjectLookRehearsalTileStatusV1 =
  | 'pending'
  | 'ready'
  | 'excluded'
  | 'unavailable';

export interface ProjectLookRehearsalTileV1 {
  readonly documentRefId: string;
  readonly title: string;
  readonly status: ProjectLookRehearsalTileStatusV1;
  /** A bounded object URL for the AFTER face, revoked with its generation. */
  readonly afterUrl: string | null;
  /** Exact source-face preview from the same bounded source as the after face. */
  readonly beforeUrl?: string | null;
}

export interface ProjectLookRehearsalStateV1 {
  readonly generation: number;
  readonly status: 'idle' | 'running' | 'complete' | 'unavailable';
  readonly done: number;
  readonly total: number;
  readonly tiles: readonly ProjectLookRehearsalTileV1[];
}

/** The one hidden GL surface. Injected so the host is testable without WebGL. */
export interface ProjectLookRehearsalCompositorV1 {
  /** Renders one bounded document and returns its sRGB pixels. */
  renderTile(document: Document, maxEdge: number): Readonly<{ width: number; height: number; data: Uint8Array }>;
  isContextLost(): boolean;
  dispose(): void;
}

/** One decoded source, at full size. Exactly one is ever live. */
export interface ProjectLookRehearsalSourceV1 {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface ProjectLookRehearsalHostDepsV1 {
  /** Creates the shared hidden canvas + compositor, or `null` when GL is unavailable. */
  readonly createCompositor: () => ProjectLookRehearsalCompositorV1 | null;
  /** Loads one Library composite. The host releases it before the next load. */
  readonly loadComposite: (tileDocumentId: string) => Promise<ProjectLookRehearsalSourceV1 | null>;
  /** Builds the single-raster bounded document the derivation is folded onto. */
  readonly createTileDocument: (source: ProjectLookRehearsalSourceV1, title: string) => Document;
  /** Encodes one rendered tile into a bounded object URL. */
  readonly encodeTileUrl: (pixels: Readonly<{ width: number; height: number; data: Uint8Array }>) => Promise<string>;
  readonly revokeUrl: (url: string) => void;
  /** Idle scheduling; returns a canceller. Production passes requestIdleCallback. */
  readonly scheduleIdle: (callback: () => void) => () => void;
}

export interface ProjectLookRehearsalRequestV1 {
  readonly steps: readonly ProjectLookMutationStepV1[];
  readonly targets: readonly ProjectLookRehearsalTargetV1[];
}

export interface ProjectLookRehearsalHostV1 {
  /** Starts (or restarts, under a new generation) a rehearsal. */
  start(request: ProjectLookRehearsalRequestV1): void;
  /** Narrows the pending set. Already-rendered tiles keep their picture. */
  exclude(documentRefId: string): void;
  /** Restores an excluded tile to the pending queue under a new generation. */
  include(documentRefId: string): void;
  /** Cancels everything, revokes every URL, and disposes the compositor. */
  release(): void;
  subscribe(listener: (state: ProjectLookRehearsalStateV1) => void): () => void;
  getState(): ProjectLookRehearsalStateV1;
}

interface MutableTile {
  documentRefId: string;
  title: string;
  tileDocumentId: string;
  status: ProjectLookRehearsalTileStatusV1;
  afterUrl: string | null;
  beforeUrl: string | null;
}

export function createProjectLookRehearsalHostV1(
  deps: ProjectLookRehearsalHostDepsV1,
): ProjectLookRehearsalHostV1 {
  let generation = 0;
  let status: ProjectLookRehearsalStateV1['status'] = 'idle';
  let tiles: MutableTile[] = [];
  let steps: readonly ProjectLookMutationStepV1[] = [];
  let compositor: ProjectLookRehearsalCompositorV1 | null = null;
  let cancelScheduled: (() => void) | null = null;
  let released = false;
  let inFlight = false;
  const listeners = new Set<(state: ProjectLookRehearsalStateV1) => void>();

  const snapshot = (): ProjectLookRehearsalStateV1 => ({
    generation,
    status,
    done: tiles.filter((tile) => tile.status === 'ready' || tile.status === 'unavailable').length,
    total: tiles.filter((tile) => tile.status !== 'excluded').length,
    tiles: tiles.map((tile) => Object.freeze({
      documentRefId: tile.documentRefId,
      title: tile.title,
      status: tile.status,
      afterUrl: tile.afterUrl,
      beforeUrl: tile.beforeUrl,
    })),
  });

  const publish = (): void => {
    const state = snapshot();
    for (const listener of listeners) listener(state);
  };

  const revokeAll = (): void => {
    for (const tile of tiles) {
      if (tile.beforeUrl) { deps.revokeUrl(tile.beforeUrl); tile.beforeUrl = null; }
      if (tile.afterUrl) {
        deps.revokeUrl(tile.afterUrl);
        tile.afterUrl = null;
      }
    }
  };

  const disposeCompositor = (): void => {
    // The last lease releases the one context. Disposing it earlier would make
    // the next tile pay for a second context creation on a device that may
    // already be at its limit.
    compositor?.dispose();
    compositor = null;
  };

  /** Terminal for this sheet. It never retries and never approximates. */
  const goUnavailable = (): void => {
    cancelScheduled?.();
    cancelScheduled = null;
    generation += 1;
    revokeAll();
    for (const tile of tiles) {
      if (tile.status !== 'excluded') tile.status = 'unavailable';
    }
    disposeCompositor();
    status = 'unavailable';
    publish();
  };

  const pump = (): void => {
    if (released || status !== 'running' || inFlight || cancelScheduled !== null) return;
    const startedGeneration = generation;
    const next = tiles.find((tile) => tile.status === 'pending');
    if (!next) {
      status = 'complete';
      publish();
      return;
    }
    cancelScheduled = deps.scheduleIdle(() => {
      cancelScheduled = null;
      if (released || generation !== startedGeneration) return;
      inFlight = true;
      void (async () => {
        let url: string | null = null;
        let beforeUrl: string | null = null;
        try {
          if (!compositor) compositor = deps.createCompositor();
          if (!compositor || compositor.isContextLost()) { goUnavailable(); return; }
          let source = await deps.loadComposite(next.tileDocumentId);
          if (released || generation !== startedGeneration) return;
          if (!source) { next.status = 'unavailable'; publish(); pump(); return; }
          const document = deps.createTileDocument(source, next.title);
          source = null;
          const derived = deriveProjectLookRehearsalDocumentV1(document, steps);
          if (derived.status !== 'derived') {
            // One unsupported step refuses the WHOLE sheet: a grid showing
            // part of a look would be a picture of an edit nobody will run.
            goUnavailable();
            return;
          }
          beforeUrl = await deps.encodeTileUrl(compositor.renderTile(document, PROJECT_LOOK_REHEARSAL_MAX_EDGE_PX));
          if (released || generation !== startedGeneration) return;
          const rendered = compositor.renderTile(derived.document, PROJECT_LOOK_REHEARSAL_MAX_EDGE_PX);
          url = await deps.encodeTileUrl(rendered);
          if (released || generation !== startedGeneration) {
            // The sheet moved on while this tile was encoding. Its URL belongs
            // to a generation nobody is looking at, so it is revoked here
            // rather than left for a listener that will never see it.
            return;
          }
          next.beforeUrl = beforeUrl;
          beforeUrl = null;
          next.afterUrl = url;
          next.status = 'ready';
          url = null;
          publish();
          pump();
        } catch {
          if (released || generation !== startedGeneration) return;
          if (compositor?.isContextLost() === true) { goUnavailable(); return; }
          next.status = 'unavailable';
          publish();
          pump();
        } finally {
          if (url) deps.revokeUrl(url);
          if (beforeUrl) deps.revokeUrl(beforeUrl);
          inFlight = false;
          pump();
        }
      })();
    });
  };

  const restart = (nextTiles: MutableTile[]): void => {
    cancelScheduled?.();
    cancelScheduled = null;
    generation += 1;
    revokeAll();
    tiles = nextTiles;
    status = tiles.some((tile) => tile.status === 'pending') ? 'running' : 'complete';
    publish();
    pump();
  };

  return {
    start(request) {
      if (released) return;
      if (status === 'unavailable') {
        // A sheet that lost its context stays honest until it is released.
        publish();
        return;
      }
      steps = request.steps;
      restart(request.targets.slice(0, PROJECT_LOOK_REHEARSAL_MAX_TILES).map((target) => ({
        documentRefId: target.documentRefId,
        title: target.title,
        tileDocumentId: target.tileDocumentId,
        status: 'pending' as const,
        afterUrl: null,
        beforeUrl: null,
      })));
    },
    exclude(documentRefId) {
      if (released) return;
      const tile = tiles.find((candidate) => candidate.documentRefId === documentRefId);
      if (!tile || tile.status === 'excluded') return;
      // Invalidate any in-flight encode before it can resurrect an excluded tile.
      generation += 1;
      cancelScheduled?.(); cancelScheduled = null;
      if (tile.beforeUrl) { deps.revokeUrl(tile.beforeUrl); tile.beforeUrl = null; }
      if (tile.afterUrl) { deps.revokeUrl(tile.afterUrl); tile.afterUrl = null; }
      tile.status = 'excluded';
      publish();
      pump();
    },
    include(documentRefId) {
      if (released || status === 'unavailable') return;
      const tile = tiles.find((candidate) => candidate.documentRefId === documentRefId);
      if (!tile || tile.status !== 'excluded') return;
      generation += 1;
      cancelScheduled?.(); cancelScheduled = null;
      tile.status = 'pending';
      if (status === 'complete') status = 'running';
      publish();
      if (status === 'running' && cancelScheduled === null) pump();
    },
    release() {
      if (released) return;
      released = true;
      cancelScheduled?.();
      cancelScheduled = null;
      generation += 1;
      revokeAll();
      disposeCompositor();
      status = 'idle';
      tiles = [];
      listeners.clear();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getState: snapshot,
  };
}
