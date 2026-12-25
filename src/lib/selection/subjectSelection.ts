import { createSubjectBackgroundPreparation, type SubjectBackgroundPreparationPorts } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { FoundSubject } from './subjectFinish';
import { createId } from '@/model/Layer';
import type { Selection, SelectionCombineMode } from '@/model/Selection';
import { SUBJECT_SELECTION_COPY } from './subjectSelectionCopy';
import { needsConnection } from '@/lib/segmentation/modelStart';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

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

export interface SubjectSelectionPorts extends SubjectBackgroundPreparationPorts {
  publish(source: NonNullable<ReturnType<SubjectBackgroundPreparationPorts['read']>>, selection: Selection, mode: SelectionCombineMode, label: string): boolean | 'review';
  notify(message: string): void;
  /** Fits the outline of a found subject to the photo, at full size. */
  fitEdge?(source: NonNullable<ReturnType<SubjectBackgroundPreparationPorts['read']>>, subject: Uint8Array): Promise<Uint8Array>;
  /** The last look at what was found, or at nothing found (null): `finishFoundSubject`. It stays out of the preparation, whose answers Ask shares. */
  finish?(source: NonNullable<ReturnType<SubjectBackgroundPreparationPorts['read']>>, found: FoundSubject | null, signal: AbortSignal): Promise<FoundSubject | null>;
}

/** A command invocation is the person's acceptance; inference alone never publishes. */
export function createSubjectSelection(ports: SubjectSelectionPorts) {
  const preparation = createSubjectBackgroundPreparation(ports);
  let active: AbortController | null = null;
  let disposed = false;
  let unsure = false;
  let cached: { key: string; scope: object; width: number; height: number; unsure: boolean; masks: Partial<Record<'subject' | 'background', WeakRef<Selection>>> } | null = null;
  return {
    async select(target: 'subject' | 'background', mode: SelectionCombineMode, signal?: AbortSignal, publish = ports.publish) {
      const refused = (reason: string) => { ports.notify(reason); return { status: 'no-op' as const, reason }; };
      if (disposed || active) return refused(SUBJECT_SELECTION_COPY.busy);
      const source = ports.read();
      if (!source) return refused(SUBJECT_SELECTION_COPY.unavailable);
      const abort = new AbortController(); active = abort;
      const cancel = () => { abort.abort(); preparation.invalidate(); };
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
      try {
        const matching = cached && source.versionKey !== undefined && cached.key === source.versionKey
          && cached.scope === source.cacheScope && cached.width === source.width && cached.height === source.height ? cached : null;
        const retained = matching?.masks[target]?.deref();
        const opposite = matching?.masks[target === 'subject' ? 'background' : 'subject']?.deref();
        let alpha = retained || opposite ? null : await preparation.getRefined(target, abort.signal);
        if (retained || opposite) unsure = matching!.unsure;
        else {
          unsure = preparation.isSubjectLowConfidence();
          const flip = alpha && target === 'background' ? alpha.map(value => 255 - value) : alpha;
          let subject = flip && ports.fitEdge ? await ports.fitEdge(source, flip) : flip;
          // Nothing found is looked at again; a photo that could not be read is not, and a person the finder is sure of is left to it.
          const person = preparation.hasFace(), looked = (!person || (subject && unsure)) && (subject || preparation.getStatus() === 'no-subject');
          if (looked && ports.finish && !abort.signal.aborted) {
            const finished = await ports.finish(source, subject && { alpha: subject, unsure, person, byContrast: preparation.peekWorking()?.byContrast === true }, abort.signal);
            if (finished) { subject = finished.alpha; unsure = finished.unsure; }
          }
          if (subject !== flip) alpha = subject && target === 'background' ? subject.map(value => 255 - value) : subject;
        }
        if (disposed || abort.signal.aborted) return { status: 'no-op' as const, reason: SUBJECT_SELECTION_COPY.cancelled };
        const live = ports.read();
        if (!live || live.identity !== source.identity || live.revision !== source.revision
          || live.publicationToken !== source.publicationToken || live.publicationEpoch !== source.publicationEpoch) return refused(SUBJECT_SELECTION_COPY.stale);
        if (!retained && !opposite && !alpha) {
          return refused(
            preparation.getRefusalReason() === 'more-than-one-product'
              ? SUBJECT_SELECTION_COPY.moreThanOneProduct
              : preparation.getStatus() === 'no-subject'
                ? SUBJECT_SELECTION_COPY.noSubject
                : preparation.needsConnection()
                  ? MODEL_START_COPY.message
                  : SUBJECT_SELECTION_COPY.unavailable,
          );
        }
        // History owns immutable selection planes; weak references reuse them without retaining old photos.
        const selection = retained ? { ...retained, id: createId('selection') } : opposite
          ? selectionFromCoverage(source.width, source.height, opposite.data, 1, true)
          : subjectAlphaSelection(source.width, source.height, alpha!);
        const publication = publish(source, selection, mode, SUBJECT_SELECTION_COPY[target]);
        if (!publication) return refused(SUBJECT_SELECTION_COPY.stale);
        if (source.versionKey !== undefined && source.cacheScope) {
          if (!matching) cached = { key: source.versionKey, scope: source.cacheScope, width: source.width, height: source.height, unsure, masks: {} };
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
    async warmPhoto(signal: AbortSignal) {
      if (active || disposed || signal.aborted) return;
      const cancel = () => preparation.invalidate();
      signal.addEventListener('abort', cancel, { once: true });
      try { await preparation.getWorking(signal); }
      finally { signal.removeEventListener('abort', cancel); }
    },
    dispose() { disposed = true; cached = null; active?.abort(); preparation.dispose(); },
  };
}
