import type { Document } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import { isAskUserTyping, yieldToAskInput } from '@/lib/shell/askIdleScheduler';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { analysePhotoStatistics, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { withExposureEvidence } from '@/lib/automation/agent/creativePartner/photoStatisticsExposure';
import { askPreparationWorkerAvailable, askPreparationWorkerClient } from './askPreparationWorkerClient';
import { askStarterModelKey } from './askStarterThumbnails';

/** So that the same words said twice do not add the missing light, or take haze and too much light away, twice. */
export function withDraftExposure(stats: PhotoStatistics | null, draft: CreativeAssignmentGraphV1, placeOf: (regionId: string) => string | null = () => null): PhotoStatistics | null {
  if (!stats) return stats;
  const whole = draft.operations.filter(operation => operation.scope.kind === 'whole-photo');
  const drafted = whole.find(operation => operation.kind === 'exposure');
  const lightsSide = draft.operations.some(({ kind, scope }) => kind === 'exposure' && scope.kind === 'region' && /^(?:left|right)$/u.test(placeOf(scope.regionId) ?? ''));
  return { ...stats, ...(lightsSide ? { draftLightsSide: true } : {}), ...(drafted?.kind === 'exposure' ? { draftExposureMilliEv: drafted.exposureMilliEv } : {}),
    ...(whole.some(operation => operation.kind === 'curves' && (operation.blackPermille < 0 || operation.whitePermille < 0 || operation.midPermille < 0)) ? { draftBendsTones: true } : {}) };
}

type Source = Readonly<{ document: Document; renderer: Compositor }>;
type Sample = ReturnType<Compositor['captureCompositeSample']>;
type Snapshot = Readonly<{ source: Source; sample: Sample; whole: PhotoStatistics | null; selected: PhotoStatistics | null }>;
type CachedVersionEntry = Readonly<{
  sample: Sample;
  whole: PhotoStatistics | null;
  selected: PhotoStatistics | null;
  regions: Map<string, PhotoStatistics | null>;
}>;

export const PHOTO_STATISTICS_MAX_EDGE = 256;
/** On a busy computer the numbers take a second or two; answering without them would give a fixed step, or a question, instead. */
export const PHOTO_STATISTICS_WAIT_MS = 2500;
const MAX_CACHED_VERSIONS_PER_RENDERER = 16;

const versionCacheByRenderer = new WeakMap<object, Map<string, CachedVersionEntry>>();

/**
 * Identifies the rendered pixel state of `document` on `renderer` so repeated
 * requests, non-visual store updates, and session pauses reuse one reduced-copy
 * photo analysis until the document version actually changes.
 */
export function photoStatisticsDocumentVersionKey(document: Document, renderer: Compositor): string {
  const hasResourceTracking = typeof renderer.getSourceRevision === 'function'
    && typeof renderer.resources?.getMaskGeneration === 'function';
  const layerRevisions = hasResourceTracking
    ? document.layers
        .map(layer => `${layer.id}:${renderer.resources.getTexture?.(layer.id) ? 1 : 0}:${renderer.getSourceRevision(layer.id)}:${renderer.resources.getMaskGeneration(layer.id)}`)
        .join('|')
    : '';
  return `${document.revision}#${askStarterModelKey(document)}#${layerRevisions}`;
}

function readVersionCache(renderer: Compositor, key: string): CachedVersionEntry | null {
  const map = versionCacheByRenderer.get(renderer);
  const entry = map?.get(key);
  if (!map || !entry) return null;
  // Refresh LRU recency so active Undo/Redo versions stay resident.
  map.delete(key);
  map.set(key, entry);
  return entry;
}

function writeVersionCache(renderer: Compositor, key: string, entry: CachedVersionEntry): void {
  let map = versionCacheByRenderer.get(renderer);
  if (!map) {
    map = new Map();
    versionCacheByRenderer.set(renderer, map);
  } else if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, entry);
  while (map.size > MAX_CACHED_VERSIONS_PER_RENDERER) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** A private revision cache. Scheduled sampling never runs in the composer's event handler. */
export function createCreativePartnerPhotoStatistics(read: () => Source | null) {
  let snapshot: Snapshot | null = null;
  let snapshotKey: string | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  let pending: Promise<Snapshot | null> | null = null;
  let pendingSource: Source | null = null;
  let pendingKey: string | null = null;
  let generation = 0;
  const regions = new WeakMap<Snapshot, Map<string, PhotoStatistics | null>>();
  const matchesVersion = (a: Source | null, b: Source | null) =>
    !!a && !!b && a.renderer === b.renderer
    && (a.document === b.document || photoStatisticsDocumentVersionKey(a.document, a.renderer) === photoStatisticsDocumentVersionKey(b.document, b.renderer));
  const rebindSnapshot = (held: Snapshot, live: Source): Snapshot => {
    if (held.source.document === live.document && held.source.renderer === live.renderer) return held;
    const rebound: Snapshot = { ...held, source: live };
    const regionMap = regions.get(held);
    if (regionMap) regions.set(rebound, regionMap);
    return rebound;
  };
  const invalidate = () => {
    generation++;
    snapshot = null;
    snapshotKey = null;
    pending = null;
    pendingSource = null;
    pendingKey = null;
    notify();
  };
  function prepare() {
    const source = read();
    if (!source || typeof source.renderer?.captureCompositeSample !== 'function') { invalidate(); return; }
    const key = photoStatisticsDocumentVersionKey(source.document, source.renderer);
    if (snapshot && snapshotKey === key && snapshot.source.renderer === source.renderer) {
      snapshot = rebindSnapshot(snapshot, source);
      return;
    }
    if (pending && pendingKey === key && pendingSource?.renderer === source.renderer) return;
    const token = ++generation;
    snapshot = null;
    snapshotKey = null;
    pendingSource = source;
    pendingKey = key;
    notify();
    pending = new Promise(resolve => {
      setTimeout(() => {
        void (async () => {
          let result: Snapshot | null = null;
          try {
            if (askPreparationWorkerAvailable() && isAskUserTyping()) {
              await yieldToAskInput(undefined, { background: true });
            }
            const live = read();
            if (token === generation && live && live.renderer === source.renderer
              && photoStatisticsDocumentVersionKey(live.document, live.renderer) === key) {
              const cached = readVersionCache(live.renderer, key);
              if (cached) {
                result = { source: live, sample: cached.sample, whole: cached.whole, selected: cached.selected };
                regions.set(result, cached.regions);
              } else {
                const sample = typeof live.renderer.captureCompositeSampleAsync === 'function'
                  ? await live.renderer.captureCompositeSampleAsync(live.document, PHOTO_STATISTICS_MAX_EDGE)
                  : live.renderer.captureCompositeSample(live.document, PHOTO_STATISTICS_MAX_EDGE);
                if (!sample || token !== generation) return;
                const selection = live.document.selection;
                let coverage: Uint8Array | undefined;
                if (selection) {
                  coverage = new Uint8Array(sample.width * sample.height);
                  for (let y = 0; y < sample.height; y++) for (let x = 0; x < sample.width; x++) {
                    const sx = Math.min(selection.width - 1, Math.floor((x + 0.5) * selection.width / sample.width));
                    const sy = Math.min(selection.height - 1, Math.floor((y + 0.5) * selection.height / sample.height));
                    coverage[y * sample.width + x] = Math.round((selection.data[sy * selection.width + sx] ?? 0) * 255);
                  }
                }
                let whole: PhotoStatistics | null = null;
                let selected: PhotoStatistics | null = null;
                if (askPreparationWorkerAvailable()) {
                  const analyzed = await askPreparationWorkerClient.analysePhotoStatistics({
                    width: sample.width,
                    height: sample.height,
                    rgba: sample.data,
                    selectionCoverage: coverage ?? null,
                  });
                  whole = analyzed?.whole ?? null;
                  selected = analyzed?.selection ?? null;
                } else {
                  whole = analysePhotoStatistics(sample.data, undefined, { width: sample.width, height: sample.height });
                  selected = coverage ? analysePhotoStatistics(sample.data, coverage) : null;
                }
                whole = withExposureEvidence(whole, sample.data, undefined, { width: sample.width, height: sample.height });
                selected = withExposureEvidence(selected, sample.data, coverage);
                const after = read();
                if (token === generation && after && after.renderer === live.renderer
                  && photoStatisticsDocumentVersionKey(after.document, after.renderer) === key) {
                  const entry: CachedVersionEntry = {
                    sample,
                    whole,
                    selected,
                    regions: new Map(),
                  };
                  writeVersionCache(after.renderer, key, entry);
                  result = { source: after, sample: entry.sample, whole: entry.whole, selected: entry.selected };
                  regions.set(result, entry.regions);
                }
              }
            }
          } catch { /* Unreadable pixels leave the ordinary unserved path available. */ }
          if (token === generation) {
            snapshot = result;
            snapshotKey = result ? key : null;
            pending = null;
            pendingSource = null;
            pendingKey = null;
            notify();
          }
          resolve(result);
        })();
      }, 0);
    });
  }
  return {
    prepare,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    peek(): Snapshot | null {
      const live = read();
      if (!snapshot || !live || !matchesVersion(snapshot.source, live)) return null;
      snapshot = rebindSnapshot(snapshot, live);
      return snapshot;
    },
    region(sample: Snapshot, key: string, readCoverage: () => Readonly<{ width: number; height: number; alpha8: Uint8Array }> | null): PhotoStatistics | null {
      const cached = regions.get(sample) ?? new Map<string, PhotoStatistics | null>();
      if (cached.has(key)) return cached.get(key)!;
      const mask = readCoverage();
      let result: PhotoStatistics | null = null;
      if (mask && mask.width > 0 && mask.height > 0 && mask.alpha8.length === mask.width * mask.height) {
        const coverage = new Uint8Array(sample.sample.width * sample.sample.height);
        for (let y = 0; y < sample.sample.height; y++) for (let x = 0; x < sample.sample.width; x++) {
          const mx = Math.min(mask.width - 1, Math.floor((x + 0.5) * mask.width / sample.sample.width));
          const my = Math.min(mask.height - 1, Math.floor((y + 0.5) * mask.height / sample.sample.height));
          coverage[y * sample.sample.width + x] = mask.alpha8[my * mask.width + mx]!;
        }
        result = withExposureEvidence(analysePhotoStatistics(sample.sample.data, coverage), sample.sample.data, coverage);
      }
      cached.set(key, result); regions.set(sample, cached);
      return result;
    },
    invalidate,
    async get(signal: AbortSignal): Promise<Snapshot | null> {
      if (signal.aborted) return null;
      const live = read();
      if (live && typeof live.renderer?.captureCompositeSample === 'function') {
        const key = photoStatisticsDocumentVersionKey(live.document, live.renderer);
        if (snapshot && snapshotKey === key && snapshot.source.renderer === live.renderer) {
          snapshot = rebindSnapshot(snapshot, live);
          return snapshot;
        }
        const cached = readVersionCache(live.renderer, key);
        if (cached && !pending) {
          const restored: Snapshot = { source: live, sample: cached.sample, whole: cached.whole, selected: cached.selected };
          regions.set(restored, cached.regions);
          snapshot = restored;
          snapshotKey = key;
          notify();
          return restored;
        }
      }
      prepare();
      if (!snapshot && !pending) return null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let cleanup: () => void = () => undefined;
      const abort = new Promise<null>(resolve => {
        const cancel = () => resolve(null);
        signal.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(cancel, PHOTO_STATISTICS_WAIT_MS);
        cleanup = () => signal.removeEventListener('abort', cancel);
      });
      try {
        const result = snapshot ?? await Promise.race([pending ?? Promise.resolve(null), abort]);
        const current = read();
        return !signal.aborted && result && current && matchesVersion(result.source, current)
          ? rebindSnapshot(result, current)
          : null;
      } finally { clearTimeout(timer); cleanup(); }
    },
  };
}
