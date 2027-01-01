import { createSubjectBackgroundPreparation, type SubjectBackgroundPreparationPorts } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { FoundSubject } from './subjectFinish';
import { createId } from '@/model/Layer';
import type { Selection, SelectionCombineMode } from '@/model/Selection';
import { SUBJECT_SELECTION_COPY } from './subjectSelectionCopy';
import { needsConnection } from '@/lib/segmentation/modelStart';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import { hasPreparedLook, keepPreparedLook, readPreparedLook, type SubjectLook } from './preparedSubjectLook';

/** Converts trusted alpha coverage and measures its bounds in one pass at document size. */
export function subjectAlphaSelection(width: number, height: number, alpha: Uint8Array): Selection {
  return selectionFromCoverage(width, height, alpha, 1 / 255, false);
}

function selectionFromCoverage(width: number, height: number, alpha: Uint8Array | Float32Array, scale: number, invert: boolean): Selection {
  if (alpha.length !== width * height) throw new Error('Subject mask size does not match the photo.');
  const data = new Float32Array(alpha.length);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const value = alpha[row + x]! * scale;
      const a = invert ? 1 - value : value;
      data[row + x] = a;
      if (a === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      maxY = y;
    }
  }
  return { id: createId('selection'), width, height, data, feather: 0,
    bounds: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } };
}

/** Above this pixel count (4 MP), full-size selection loops yield between chunks so 24 MP photos never block input. */
const CHUNKED_MASK_PIXELS = 4_000_000;
const CHUNK_SLICE_PIXELS = 6_000_000;

/** Waits for one animation frame to paint before continuing, falling back to a macrotask off-screen or in tests. */
const yieldPaintFrame = () => new Promise<void>(resolve => {
  if (typeof requestAnimationFrame === 'function' && (typeof document === 'undefined' || !document.hidden)) {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  } else {
    setTimeout(resolve, 0);
  }
});

async function invertAlpha8Async(alpha: Uint8Array, signal: AbortSignal): Promise<Uint8Array> {
  const out = new Uint8Array(alpha.length);
  if (alpha.length <= CHUNKED_MASK_PIXELS) {
    for (let i = 0; i < alpha.length; i += 1) out[i] = 255 - alpha[i]!;
    return out;
  }
  for (let start = 0; start < alpha.length; start += CHUNK_SLICE_PIXELS) {
    if (signal.aborted) return out;
    const end = Math.min(alpha.length, start + CHUNK_SLICE_PIXELS);
    for (let i = start; i < end; i += 1) out[i] = 255 - alpha[i]!;
    if (end < alpha.length) await yieldPaintFrame();
  }
  return out;
}

async function selectionFromCoverageAsync(
  width: number,
  height: number,
  alpha: Uint8Array | Float32Array,
  scale: number,
  invert: boolean,
  signal: AbortSignal,
): Promise<Selection> {
  if (alpha.length <= CHUNKED_MASK_PIXELS) return selectionFromCoverage(width, height, alpha, scale, invert);
  if (alpha.length !== width * height) throw new Error('Subject mask size does not match the photo.');
  const data = new Float32Array(alpha.length);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  const rowsPerChunk = Math.max(1, Math.floor(CHUNK_SLICE_PIXELS / Math.max(1, width)));
  for (let startY = 0; startY < height; startY += rowsPerChunk) {
    if (signal.aborted) break;
    const endY = Math.min(height, startY + rowsPerChunk);
    for (let y = startY; y < endY; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const value = alpha[row + x]! * scale;
        const a = invert ? 1 - value : value;
        data[row + x] = a;
        if (a === 0) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        maxY = y;
      }
    }
    if (endY < height) await yieldPaintFrame();
  }
  return {
    id: createId('selection'),
    width,
    height,
    data,
    feather: 0,
    bounds: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
  };
}

/** The same as `subjectAlphaSelection`, in slices with a painted frame between them for a large photo; null once stopped or where nothing is covered. */
export async function subjectAlphaSelectionAsync(width: number, height: number, alpha: Uint8Array, signal: AbortSignal): Promise<Selection | null> {
  const selection = signal.aborted ? null : await selectionFromCoverageAsync(width, height, alpha, 1 / 255, false, signal);
  return selection?.bounds && !signal.aborted ? selection : null;
}

export interface SubjectSelectionPorts extends SubjectBackgroundPreparationPorts {
  publish(source: NonNullable<ReturnType<SubjectBackgroundPreparationPorts['read']>>, selection: Selection, mode: SelectionCombineMode, label: string): boolean | 'review';
  notify(message: string): void;
  /** Fits the outline of a found subject to the photo, at full size. */
  fitEdge?(source: NonNullable<ReturnType<SubjectBackgroundPreparationPorts['read']>>, subject: Uint8Array): Promise<Uint8Array>;
  /** The last look at what was found, or at nothing found (null): `finishFoundSubject`. It stays out of the preparation, whose answers Ask shares. */
  finish?(source: NonNullable<ReturnType<SubjectBackgroundPreparationPorts['read']>>, found: FoundSubject | null, signal: AbortSignal): Promise<FoundSubject | null>;
}

type Source = NonNullable<ReturnType<SubjectSelectionPorts['read']>>;

/** A photo being looked at before anybody asked, by its canvas. A press for the same photo in the same state takes it over. */
const ahead = new WeakMap<object, { readonly key: string; stop(): void; take(press: AbortSignal): Promise<SubjectLook | null> }>();

/** A command invocation is the person's acceptance; inference alone never publishes. */
export function createSubjectSelection(ports: SubjectSelectionPorts) {
  const preparation = createSubjectBackgroundPreparation(ports);
  let active: AbortController | null = null;
  let disposed = false;
  let unsure = false;
  let lastFinderUnavailable = false;
  let lastDoubtfulForFinder = false;
  let lastRealPortrait = false;
  let cached: { key: string; scope: object; width: number; height: number; unsure: boolean; finderUnavailable: boolean; doubtfulForFinder: boolean; realPortrait: boolean; masks: Partial<Record<'subject' | 'background', WeakRef<Selection>>> } | null = null;
  /** All that the photo alone decides. `turn` lets work nobody asked for yet wait for a quiet moment between its steps. Null once stopped. */
  const look = async (source: Source, signal: AbortSignal, turn?: () => Promise<void>): Promise<SubjectLook | null> => {
    await preparation.getWorking(signal);
    await turn?.();
    const refined = signal.aborted || disposed ? null : await preparation.forKeep('subject', 'local', signal, !turn);
    if (signal.aborted || disposed) return null;
    let isUnsure = preparation.isSubjectLowConfidence();
    let alpha = refined && ports.fitEdge ? await ports.fitEdge(source, refined) : refined;
    await turn?.();
    // Nothing found is looked at again; a photo that could not be read is not.
    const working = preparation.peekWorking();
    const fromFinder = working?.fromObjectFinder === true;
    const person = preparation.hasFace() && !fromFinder;
    if ((alpha || (!person && preparation.getStatus() === 'no-subject')) && ports.finish && !signal.aborted) {
      const finished = await ports.finish(
        source,
        alpha && { alpha, unsure: isUnsure, person, ...(person ? { hair: preparation.getHair() } : {}), byContrast: fromFinder ? undefined : working?.byContrast === true, ...(fromFinder ? { fromObjectFinder: true } : {}) },
        signal,
      );
      if (finished) { alpha = finished.alpha; isUnsure = finished.unsure; }
    }
    if (signal.aborted || disposed) return null;
    const refusal = alpha ? null
      : preparation.getRefusalReason() === 'more-than-one-product' ? SUBJECT_SELECTION_COPY.moreThanOneProduct
        : preparation.getStatus() === 'no-subject' ? SUBJECT_SELECTION_COPY.noSubject
          : preparation.needsConnection() ? MODEL_START_COPY.message : SUBJECT_SELECTION_COPY.unavailable;
    return {
      alpha, refined, refusal, unsure: isUnsure, finderUnavailable: preparation.wasFinderUnavailable(),
      doubtfulForFinder: !alpha || preparation.isDoubtfulForFinder(), realPortrait: alpha !== null && preparation.isPortraitCutout(),
    };
  };
  /** What a press gets: what was prepared for it, or what is being prepared, or its own look. */
  const lookNow = async (source: Source, signal: AbortSignal): Promise<SubjectLook | null> => {
    const { cacheScope: scope, versionKey: key } = source;
    if (scope && key !== undefined) {
      const running = ahead.get(scope);
      if (running && running.key !== key) running.stop();
      const ready = (running?.key === key ? await running.take(signal) : null) ?? (signal.aborted ? null : readPreparedLook(scope, key));
      if (signal.aborted) return null;
      if (ready && !(ready.finderUnavailable && ports.canUpgradeQuickCutout && await Promise.resolve(ports.canUpgradeQuickCutout()).catch(() => false))) {
        if (ready.refined) preparation.shareFull(ready.refined);
        return ready;
      }
    }
    return look(source, signal);
  };
  return {
    async select(target: 'subject' | 'background', mode: SelectionCombineMode, signal?: AbortSignal, publish = ports.publish) {
      lastFinderUnavailable = false;
      lastDoubtfulForFinder = false;
      lastRealPortrait = false;
      const refused = (reason: string) => { ports.notify(reason); return { status: 'no-op' as const, reason }; };
      if (disposed || active) return refused(SUBJECT_SELECTION_COPY.busy);
      const source = ports.read();
      if (!source) return refused(SUBJECT_SELECTION_COPY.unavailable);
      const abort = new AbortController(); active = abort;
      const cancel = () => { abort.abort(); preparation.invalidate(); };
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
      try {
        let matching = cached && source.versionKey !== undefined && cached.key === source.versionKey
          && cached.scope === source.cacheScope && cached.width === source.width && cached.height === source.height ? cached : null;
        if (matching?.finderUnavailable && ports.canUpgradeQuickCutout) {
          const canUpgrade = await Promise.resolve(ports.canUpgradeQuickCutout()).catch(() => false);
          if (disposed || abort.signal.aborted) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
          if (canUpgrade) { cached = null; matching = null; }
        }
        const retained = matching?.masks[target]?.deref();
        const opposite = matching?.masks[target === 'subject' ? 'background' : 'subject']?.deref();
        const found = retained || opposite ? null : await lookNow(source, abort.signal);
        unsure = found ? found.unsure : matching?.unsure ?? false;
        const alpha = found?.alpha && target === 'background' ? await invertAlpha8Async(found.alpha, abort.signal) : found?.alpha ?? null;
        if (disposed || abort.signal.aborted) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
        const isCurrentSource = () => {
          const live = ports.read();
          return Boolean(live && live.identity === source.identity && live.revision === source.revision
            && live.publicationToken === source.publicationToken && live.publicationEpoch === source.publicationEpoch);
        };
        if (!isCurrentSource()) return refused(SUBJECT_SELECTION_COPY.stale);
        // Taken over before `publish` can mutate the document or activate a review preview that makes `read()` return null.
        ({ finderUnavailable: lastFinderUnavailable, doubtfulForFinder: lastDoubtfulForFinder, realPortrait: lastRealPortrait } = (found ?? matching)!);
        if (found && !alpha) return refused(found.refusal ?? SUBJECT_SELECTION_COPY.unavailable);
        // History owns immutable selection planes; weak references reuse them without retaining old photos.
        const selection = retained ? { ...retained, id: createId('selection') } : opposite
          ? await selectionFromCoverageAsync(source.width, source.height, opposite.data, 1, true, abort.signal)
          : await selectionFromCoverageAsync(source.width, source.height, alpha!, 1 / 255, false, abort.signal);
        if (source.width * source.height > CHUNKED_MASK_PIXELS) {
          // Let a paint frame run before synchronous publish / cutoutDoubt / backdrop preview setup on 24 MP masks.
          await yieldPaintFrame();
          if (disposed || abort.signal.aborted) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
          if (!isCurrentSource()) return refused(SUBJECT_SELECTION_COPY.stale);
        }
        const publication = publish(source, selection, mode, SUBJECT_SELECTION_COPY[target]);
        if (!publication) return refused(SUBJECT_SELECTION_COPY.stale);
        if (source.versionKey !== undefined && source.cacheScope) {
          if (!matching) cached = { key: source.versionKey, scope: source.cacheScope, width: source.width, height: source.height, unsure, finderUnavailable: lastFinderUnavailable, doubtfulForFinder: lastDoubtfulForFinder, realPortrait: lastRealPortrait, masks: {} };
          cached!.masks[target] = new WeakRef(selection);
        }
        return { status: publication === 'review' ? 'review' as const : 'applied' as const };
      } catch (error) {
        if (abort.signal.aborted) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
        return refused(needsConnection(error) ? MODEL_START_COPY.message : SUBJECT_SELECTION_COPY.unavailable);
      }
      finally { signal?.removeEventListener('abort', cancel); if (active === abort) active = null; }
    },
    /** The finder's own word that the last subject may be wrong. */
    isUnsure: () => unsure,
    wasFinderUnavailable: () => lastFinderUnavailable,
    isDoubtfulForFinder: () => lastDoubtfulForFinder,
    isRealPortrait: () => lastRealPortrait,
    invalidateForFinder() { cached = null; preparation.invalidate(true); },
    /**
     * Looks at the photo before anybody asks, once for each state of it, and keeps what it found for the press. `turn` waits
     * for a quiet moment. Nothing is published, said or drawn; a press meanwhile takes the look over where it stands.
     */
    async lookAhead(idle: AbortSignal, turn: () => Promise<void>) {
      const source = ports.read(), key = source?.versionKey, scope = source?.cacheScope;
      if (active || disposed || idle.aborted || !source || key === undefined || !scope || hasPreparedLook(scope, key) || ahead.has(scope)) return;
      if (cached?.key === key && cached.scope === scope && (cached.masks.subject?.deref() || cached.masks.background?.deref())) return;
      const abort = new AbortController();
      let isFree = false, letGo: () => void = () => undefined;
      const freed = new Promise<void>(resolve => { letGo = resolve; });
      const free = () => { isFree = true; letGo(); };
      const quiet = () => isFree ? Promise.resolve() : Promise.race([turn(), freed]);
      const stop = () => { abort.abort(); preparation.invalidate(); free(); };
      idle.addEventListener('abort', stop, { once: true });
      // The full-size masks leave with the preparation; the small cut-out stays in the cache that Ask reads too.
      const done = look(source, abort.signal, quiet).catch(() => null).finally(() => { preparation.invalidate(); });
      const running = { key, stop, async take(press: AbortSignal) {
        free();
        idle.removeEventListener('abort', stop);
        press.addEventListener('abort', stop, { once: true });
        try { return await done; } finally { press.removeEventListener('abort', stop); }
      } };
      ahead.set(scope, running);
      try {
        const found = await done;
        const settled = found?.alpha || found?.refusal === SUBJECT_SELECTION_COPY.noSubject || found?.refusal === SUBJECT_SELECTION_COPY.moreThanOneProduct;
        if (found && settled && !abort.signal.aborted) await keepPreparedLook(scope, key, found, abort.signal, quiet);
      } finally {
        idle.removeEventListener('abort', stop);
        if (ahead.get(scope) === running) ahead.delete(scope);
      }
    },
    /** Ask's own last look at the same cut-out, which it keeps for a new background. */
    async lookAheadForAsk(idle: AbortSignal) {
      if (active || disposed || idle.aborted) return;
      try { await preparation.getReplacementBackgroundDraft(idle); }
      finally { if (!active) preparation.invalidate(); }
    },
    dispose() { disposed = true; cached = null; active?.abort(); preparation.dispose(); },
  };
}
