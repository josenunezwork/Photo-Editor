/**
 * Background coordinator for "Group similar shots".
 *
 * Reads cached per-photo fingerprints from `gimpshop-project-similar-shots`
 * IndexedDB first, extracts only uncached or updated photos in a dedicated
 * Web Worker with progress reporting and cancellation, persists new features
 * with the project, and groups + ranks stacks off the main thread.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  encodeStoredThumbnail,
  parseLibraryThumbnailReference,
  storedThumbnailMimeType,
} from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { SIMILAR_SHOT_FEATURE_VERSION, type SimilarShotFeature } from './similarShotFeatures';
import {
  compareShotFeatures,
  groupSimilarShots,
  rankStackShots,
  type SimilarShotInput,
  type SimilarShotsGrouping,
  type SimilarShotStack,
} from './similarShotGrouping';
import { similarShotCacheStore, type StoredSimilarShotFeatureRow } from './similarShotStore';
import type {
  SimilarShotsExtractItem,
  SimilarShotsWorkerRequest,
  SimilarShotsWorkerResponse,
} from './similarShots.worker';

const EXTRACT_BATCH_SIZE = 24;
const MAX_MEM_CACHE = 4096;

/** Fast in-memory mirror keyed by exact thumbnail ref; stores only verified non-null features. */
const memoryFeatureCache = new Map<string, SimilarShotFeature>();

function rememberInMemory(key: string, feature: SimilarShotFeature): void {
  if (!memoryFeatureCache.has(key) && memoryFeatureCache.size >= MAX_MEM_CACHE) {
    const oldest = memoryFeatureCache.keys().next().value;
    if (oldest !== undefined) memoryFeatureCache.delete(oldest);
  }
  memoryFeatureCache.set(key, feature);
}

class SimilarShotsWorkerClient {
  private worker: Worker | null = null;
  private nextRunId = 0;

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (!this.worker) {
      this.worker = new Worker(new URL('./similarShots.worker.ts', import.meta.url), { type: 'module' });
    }
    return this.worker;
  }

  private send<T extends SimilarShotsWorkerResponse['type']>(
    request: Omit<SimilarShotsWorkerRequest, 'runId'>,
    expectedType: T,
    transfer: Transferable[],
    signal: AbortSignal,
  ): Promise<Extract<SimilarShotsWorkerResponse, { type: T }>> {
    signal.throwIfAborted();
    const worker = this.ensureWorker();
    if (!worker) {
      return Promise.reject(new Error('Worker unavailable'));
    }
    const runId = ++this.nextRunId;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        signal.removeEventListener('abort', onAbort);
      };
      const onMessage = (event: MessageEvent<SimilarShotsWorkerResponse>) => {
        const data = event.data;
        if (!data || data.runId !== runId) return;
        cleanup();
        if (data.type === 'error') {
          reject(new Error(data.message));
          return;
        }
        if (data.type === expectedType) {
          resolve(data as Extract<SimilarShotsWorkerResponse, { type: T }>);
        }
      };
      const onError = (event: ErrorEvent) => {
        cleanup();
        this.dispose();
        reject(new Error(event.message || 'Worker error'));
      };
      const onAbort = () => {
        cleanup();
        // Terminate so an expensive decode/cluster stops right away on Cancel.
        this.dispose();
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      signal.addEventListener('abort', onAbort, { once: true });
      worker.postMessage({ ...request, runId } as SimilarShotsWorkerRequest, transfer);
    });
  }

  async extractBatch(
    items: readonly SimilarShotsExtractItem[],
    signal: AbortSignal,
  ): Promise<readonly { readonly id: string; readonly feature: SimilarShotFeature | null }[]> {
    const transfer: Transferable[] = items.map(item => item.bytes);
    const reply = await this.send({ type: 'extract-batch', items }, 'extracted', transfer, signal);
    return reply.results;
  }

  async group(items: readonly SimilarShotInput[], signal: AbortSignal): Promise<SimilarShotsGrouping> {
    if (typeof Worker === 'undefined') {
      return groupSimilarShots(items);
    }
    const reply = await this.send({ type: 'group', items }, 'grouped', [], signal);
    return reply.grouping;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}

export interface SimilarShotsState {
  readonly phase: 'loading' | 'ready' | 'cancelled' | 'error';
  readonly done: number;
  readonly total: number;
  /** Filtered and sorted grouping for display on the grid. */
  readonly grouping: SimilarShotsGrouping;
  /** Unfiltered stacks across all project photos so hidden hand-picks/ratings always stay protected. */
  readonly fullGrouping: SimilarShotsGrouping;
  readonly cancel: () => void;
  readonly retry: () => void;
}

const EMPTY_GROUPING: SimilarShotsGrouping = { stacks: [], singles: [] };

/**
 * Re-ranks a filtered stack subset when a filter hides the original #1 winner,
 * so the visible leader honestly carries `isBest: true` and an accurate reason.
 */
function rerankFilteredStack(
  stack: SimilarShotStack,
  visibleIds: readonly string[],
  photosById: ReadonlyMap<string, LibraryDocumentRef>,
  featuresById: ReadonlyMap<string, SimilarShotFeature | null>,
): SimilarShotStack {
  const members: SimilarShotInput[] = visibleIds.map(id => {
    const ref = photosById.get(id);
    return {
      id,
      capture: ref?.capture,
      width: ref?.width ?? 1,
      height: ref?.height ?? 1,
      feature: featuresById.get(id) ?? null,
    };
  });
  const pairShifts = new Map<string, { readonly shiftX: number; readonly shiftY: number }>();
  for (let i = 0; i < members.length; i++) {
    const a = members[i]!;
    if (!a.feature) continue;
    for (let j = i + 1; j < members.length; j++) {
      const b = members[j]!;
      if (!b.feature) continue;
      const m = compareShotFeatures(a.feature, b.feature);
      pairShifts.set(`${a.id}|${b.id}`, { shiftX: m.shiftX, shiftY: m.shiftY });
    }
  }
  const { shots, bestReason } = rankStackShots(members, pairShifts);
  return {
    ...stack,
    shots,
    bestId: shots[0]!.id,
    bestReason,
  };
}

/**
 * Runs background similar-shot analysis for `projectPhotos` and projects the
 * resulting stacks onto the currently visible, sorted `shownPhotos` list.
 */
export function useSimilarShots(
  projectId: string,
  projectCreatedAt: number,
  projectPhotos: readonly LibraryDocumentRef[],
  shownPhotos: readonly LibraryDocumentRef[],
): SimilarShotsState {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'cancelled' | 'error'>('loading');
  const [progress, setProgress] = useState({ done: 0, total: projectPhotos.length });
  const [fullGrouping, setFullGrouping] = useState<SimilarShotsGrouping>(EMPTY_GROUPING);
  const [featuresVersion, setFeaturesVersion] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const clientRef = useRef<SimilarShotsWorkerClient | null>(null);
  const featuresByIdRef = useRef<Map<string, SimilarShotFeature | null>>(new Map());

  // Stable fingerprint of the photos that affect grouping (ids, dimensions, capture metadata, thumbnails).
  // Flag and rating changes intentionally do NOT trigger re-grouping.
  const analysisSignature = useMemo(
    () => projectPhotos
      .map(p => `${p.id}|${p.width}|${p.height}|${p.thumbnail ?? ''}|${p.capture?.capturedAt ?? ''}|${p.capture?.make ?? ''}|${p.capture?.model ?? ''}`)
      .join('\n'),
    [projectPhotos],
  );
  const photosRef = useRef(projectPhotos);
  photosRef.current = projectPhotos;

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    setPhase('cancelled');
  }, []);

  const retry = useCallback(() => {
    setAttempt(current => current + 1);
  }, []);

  useEffect(() => {
    const photos = photosRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    if (photos.length === 0) {
      featuresByIdRef.current = new Map();
      setFullGrouping(EMPTY_GROUPING);
      setProgress({ done: 0, total: 0 });
      setPhase('ready');
      return () => { controller.abort(); };
    }

    if (!clientRef.current) {
      clientRef.current = new SimilarShotsWorkerClient();
    }
    const client = clientRef.current;

    const run = async () => {
      setPhase('loading');
      setProgress({ done: 0, total: photos.length });

      const store = similarShotCacheStore();
      const projectKey = { projectId, projectCreatedAt };
      const cachedRows = await store.readProjectFeatures(projectKey);
      signal.throwIfAborted();

      const featureById = new Map<string, SimilarShotFeature | null>();
      const pending: LibraryDocumentRef[] = [];

      for (const photo of photos) {
        const thumb = photo.thumbnail;
        if (!thumb) {
          featureById.set(photo.id, null);
          continue;
        }
        const mem = memoryFeatureCache.get(thumb);
        if (mem !== undefined) {
          featureById.set(photo.id, mem);
          continue;
        }
        const stored = cachedRows.get(photo.id);
        if (stored && stored.thumbnailKey === thumb && stored.featureVersion === SIMILAR_SHOT_FEATURE_VERSION) {
          rememberInMemory(thumb, stored.feature);
          featureById.set(photo.id, stored.feature);
          continue;
        }
        pending.push(photo);
      }

      let done = photos.length - pending.length;
      setProgress({ done, total: photos.length });

      const newRows: StoredSimilarShotFeatureRow[] = [];
      const now = Date.now();

      for (let start = 0; start < pending.length; start += EXTRACT_BATCH_SIZE) {
        signal.throwIfAborted();
        const batch = pending.slice(start, start + EXTRACT_BATCH_SIZE);
        const refsToLoad = batch
          .map(photo => photo.thumbnail)
          .filter((thumb): thumb is string => Boolean(thumb && parseLibraryThumbnailReference(thumb)));
        const records = refsToLoad.length > 0
          ? await readLibraryThumbnailRecords(refsToLoad)
          : new Map();
        signal.throwIfAborted();

        const workerItems: SimilarShotsExtractItem[] = [];
        const thumbById = new Map<string, string>();

        for (const photo of batch) {
          const thumb = photo.thumbnail;
          if (!thumb) {
            featureById.set(photo.id, null);
            continue;
          }
          const parsedRef = parseLibraryThumbnailReference(thumb);
          const storedThumb = parsedRef
            ? (records.get(thumb)?.rev === parsedRef.rev ? records.get(thumb) : null)
            : isBoundedLocalLibraryThumbnail(thumb)
              ? encodeStoredThumbnail('', '', thumb, '')
              : null;
          if (!storedThumb) {
            featureById.set(photo.id, null);
            continue;
          }
          // Copy the ArrayBuffer so transferring it to the worker never detaches cached bytes.
          workerItems.push({
            id: photo.id,
            bytes: storedThumb.bytes.slice(0),
            mimeType: storedThumbnailMimeType(storedThumb),
          });
          thumbById.set(photo.id, thumb);
        }

        if (workerItems.length > 0) {
          // Surface worker errors via phase='error' instead of caching null features permanently.
          const extracted = await client.extractBatch(workerItems, signal);
          signal.throwIfAborted();
          for (const entry of extracted) {
            featureById.set(entry.id, entry.feature);
            const thumbKey = thumbById.get(entry.id);
            if (thumbKey && entry.feature) {
              rememberInMemory(thumbKey, entry.feature);
              newRows.push({
                projectId,
                projectCreatedAt,
                photoId: entry.id,
                thumbnailKey: thumbKey,
                featureVersion: SIMILAR_SHOT_FEATURE_VERSION,
                feature: entry.feature,
                savedAt: now,
              });
            }
          }
        }

        done = Math.min(photos.length, done + batch.length);
        setProgress({ done, total: photos.length });
      }

      if (newRows.length > 0) {
        void store.writeProjectFeatures(newRows);
      }
      if (cachedRows.size > photos.length) {
        void store.pruneProjectFeatures(projectKey, new Set(photos.map(p => p.id)));
      }

      const inputs: SimilarShotInput[] = photos.map(photo => ({
        id: photo.id,
        capture: photo.capture,
        width: photo.width,
        height: photo.height,
        feature: featureById.get(photo.id) ?? null,
      }));

      signal.throwIfAborted();
      const grouping = await client.group(inputs, signal);
      signal.throwIfAborted();

      featuresByIdRef.current = featureById;
      setFeaturesVersion(v => v + 1);
      setFullGrouping(grouping);
      setProgress({ done: photos.length, total: photos.length });
      setPhase('ready');
    };

    void run().catch(error => {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        return;
      }
      setPhase('error');
    });

    return () => {
      controller.abort();
    };
  }, [projectId, projectCreatedAt, analysisSignature, attempt]);

  useEffect(() => () => {
    clientRef.current?.dispose();
    clientRef.current = null;
  }, []);

  // Project onto the active filter AND active Sort order (`shownPhotos`).
  const visibleGrouping = useMemo<SimilarShotsGrouping>(() => {
    void featuresVersion;
    const orderById = new Map<string, number>();
    const photosById = new Map<string, LibraryDocumentRef>();
    for (let i = 0; i < shownPhotos.length; i++) {
      const p = shownPhotos[i]!;
      orderById.set(p.id, i);
      photosById.set(p.id, p);
    }

    const stacksWithOrder: Array<{ readonly stack: SimilarShotStack; readonly sortKey: number }> = [];
    const extraSingles: string[] = [];

    for (const stack of fullGrouping.stacks) {
      const visibleShots = stack.shots.filter(shot => orderById.has(shot.id));
      if (visibleShots.length >= 2) {
        const projectedStack = visibleShots[0]!.isBest
          ? (visibleShots.length === stack.shots.length ? stack : { ...stack, shots: visibleShots, bestId: visibleShots[0]!.id })
          : rerankFilteredStack(stack, visibleShots.map(s => s.id), photosById, featuresByIdRef.current);
        let earliest = Number.POSITIVE_INFINITY;
        for (const shot of projectedStack.shots) {
          const pos = orderById.get(shot.id);
          if (pos !== undefined && pos < earliest) earliest = pos;
        }
        stacksWithOrder.push({ stack: projectedStack, sortKey: earliest });
      } else if (visibleShots.length === 1) {
        extraSingles.push(visibleShots[0]!.id);
      }
    }

    stacksWithOrder.sort((a, b) => a.sortKey - b.sortKey);

    const singles = [
      ...extraSingles,
      ...fullGrouping.singles.filter(id => orderById.has(id)),
    ].sort((a, b) => (orderById.get(a) ?? 0) - (orderById.get(b) ?? 0));

    return {
      stacks: stacksWithOrder.map(entry => entry.stack),
      singles,
    };
  }, [featuresVersion, fullGrouping, shownPhotos]);

  return {
    phase,
    done: progress.done,
    total: progress.total,
    grouping: visibleGrouping,
    fullGrouping,
    cancel,
    retry,
  };
}
