import type { CreativeAssignmentAttemptV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { regionMaskIsAdmittedV1 } from './regionAdmission';
import { regionGridIsAdmittedV1, regionComplementMaskV1 } from './regionMaskAlgebra';
import type { SubjectBackgroundTarget } from './subjectBackgroundRequest';
import { subjectCutoutGrid, type SubjectCutoutGrid } from './subjectCutoutRefinement';

export type SubjectBackgroundStatus = 'idle' | 'preparing' | 'ready' | 'no-subject' | 'too-large' | 'unsupported' | 'translucent' | 'unavailable';
export interface SubjectBackgroundSource {
  readonly identity: object;
  readonly width: number;
  readonly height: number;
  readonly revision: number;
  readonly sourceTier: CreativeAssignmentSourceV1['sourceTier'];
}
export interface SubjectBackgroundPreparationPorts {
  read(): SubjectBackgroundSource | null;
  capture(source: SubjectBackgroundSource): Uint8Array | null;
  capturePreview?(source: SubjectBackgroundSource): { width: number; height: number; data: Uint8Array } | null;
  refineFull?(width: number, height: number, rgba: Uint8Array, seed: Uint8Array, grid: SubjectCutoutGrid, signal: AbortSignal): Promise<Uint8Array | null>;
  cutout(source: SubjectBackgroundSource, rgba: Uint8Array, signal: AbortSignal): Promise<Uint8Array | null>;
}

/** Private source-bound masks. Scheduling, inference and cancellation never publish a region. */
export function createSubjectBackgroundPreparation(ports: SubjectBackgroundPreparationPorts) {
  let source: SubjectBackgroundSource | null = null;
  let pending: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let mask: Uint8Array | null = null;
  let seed: Uint8Array | null = null;
  let seedGrid: SubjectCutoutGrid | null = null;
  let fullMask: Uint8Array | null = null;
  let fullPending: Promise<void> | null = null;
  let status: SubjectBackgroundStatus = 'idle';
  let disposed = false;
  const matches = (a: SubjectBackgroundSource | null, b: SubjectBackgroundSource | null) => !!a && !!b
    && a.identity === b.identity && a.revision === b.revision && a.width === b.width && a.height === b.height && a.sourceTier === b.sourceTier;
  function invalidate() {
    controller?.abort(); controller = null; source = null; mask = null; seed = null; seedGrid = null; fullMask = null; fullPending = null; pending = null; status = 'idle';
  }
  function prepare() {
    if (disposed) return;
    const current = ports.read();
    if (!current) { invalidate(); return; }
    if (matches(source, current) && status !== 'unavailable') return;
    invalidate(); source = { ...current };
    const large = !regionGridIsAdmittedV1(current.width, current.height);
    const dimensionsValid = Number.isSafeInteger(current.width) && Number.isSafeInteger(current.height) && current.width > 0 && current.height > 0
      && Number.isSafeInteger(current.width * current.height);
    if (!dimensionsValid || (large && !ports.capturePreview)) { status = 'too-large'; return; }
    if (current.sourceTier === 'S4' || (current.sourceTier === 'S1' && !ports.capturePreview)) { status = 'unsupported'; return; }
    const held = source, abort = new AbortController(); controller = abort; status = 'preparing';
    const isCurrent = () => !disposed && controller === abort && !abort.signal.aborted && matches(held, ports.read());
    pending = new Promise<void>(resolve => setTimeout(resolve, 0)).then(async () => {
      try {
        if (!isCurrent()) return;
        const preview = (large || held.sourceTier === 'S1') && ports.capturePreview ? ports.capturePreview(held) : null;
        if ((large || held.sourceTier === 'S1') && !preview) { if (isCurrent()) status = 'unsupported'; return; }
        const working = preview ? { ...held, width: preview.width, height: preview.height } : held;
        const rgba = preview ? preview.data : ports.capture(held);
        if (!regionGridIsAdmittedV1(working.width, working.height) || working.width > held.width || working.height > held.height
          || !rgba || rgba.length !== working.width * working.height * 4) { if (isCurrent()) status = 'unsupported'; return; }
        for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { if (isCurrent()) status = 'translucent'; return; }
        if (!isCurrent()) return;
        const result = await ports.cutout(working, rgba, abort.signal);
        if (!isCurrent()) return;
        if (!result || !regionMaskIsAdmittedV1(result, working.width, working.height)) { status = 'no-subject'; return; }
        const alpha = working.width <= 256 && working.height <= 256
          ? Uint8Array.from(featherSelection(createSelectionFromNormalizedMask(working.width, working.height,
            Float32Array.from(result, value => value / 255)), 2).data, value => Math.round(value * 255))
          : result.slice();
        if (!regionMaskIsAdmittedV1(alpha, working.width, working.height)) { status = 'no-subject'; return; }
        if (preview) {
          seedGrid = subjectCutoutGrid(working.width, working.height);
          seed = new Uint8Array(seedGrid.width * seedGrid.height);
          for (let y = 0; y < seedGrid.height; y++) for (let x = 0; x < seedGrid.width; x++) {
            const px = Math.min(working.width - 1, Math.floor((x + 0.5) * working.width / seedGrid.width));
            const py = Math.min(working.height - 1, Math.floor((y + 0.5) * working.height / seedGrid.height));
            seed[y * seedGrid.width + x] = result[py * working.width + px]!;
          }
          mask = new Uint8Array(held.width * held.height);
          for (let y = 0; y < held.height; y++) for (let x = 0; x < held.width; x++) {
            mask[y * held.width + x] = alpha[Math.min(working.height - 1, Math.floor(y * working.height / held.height)) * working.width
              + Math.min(working.width - 1, Math.floor(x * working.width / held.width))]!;
          }
        } else { mask = alpha; fullMask = alpha; }
        status = 'ready';
      } catch { if (isCurrent()) status = 'unavailable'; }
      finally { if (controller === abort && !matches(held, ports.read())) invalidate(); }
    });
  }
  return {
    prepare,
    invalidate,
    getStatus(): SubjectBackgroundStatus { if (!matches(source, ports.read())) invalidate(); return status; },
    async get(target: SubjectBackgroundTarget, origin: CreativeAssignmentAttemptV1['origin'], signal: AbortSignal): Promise<Uint8Array | null> {
      if (disposed || origin !== 'local' || signal.aborted || target !== 'subject' && target !== 'background') return null;
      prepare();
      const held = pending, expected = source;
      let cancel: () => void = () => undefined;
      const cancelled = new Promise<void>(resolve => { cancel = resolve; signal.addEventListener('abort', cancel, { once: true }); });
      try { await Promise.race([held, cancelled]); }
      finally { signal.removeEventListener('abort', cancel); }
      if (signal.aborted || disposed || !matches(expected, source) || !matches(source, ports.read()) || status !== 'ready' || !mask) return null;
      return target === 'subject' ? mask.slice() : regionComplementMaskV1(mask);
    },
    async forKeep(target: SubjectBackgroundTarget, origin: CreativeAssignmentAttemptV1['origin'], signal: AbortSignal): Promise<Uint8Array | null> {
      if (disposed || origin !== 'local' || signal.aborted || target !== 'subject' && target !== 'background') return null;
      const expected = source;
      if (!expected || !matches(expected, ports.read()) || status !== 'ready' || !controller) return null;
      if (!fullMask && seed && seedGrid && !fullPending) {
        const heldSeed = seed.slice(), grid = seedGrid, abort = controller;
        fullPending = new Promise<void>(resolve => setTimeout(resolve, 0)).then(async () => {
          if (abort.signal.aborted || !matches(expected, ports.read())) return;
          const rgba = ports.capture(expected);
          if (!rgba || rgba.length !== expected.width * expected.height * 4) return;
          for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return;
          const refine = ports.refineFull ?? (await import('./subjectCutoutFull')).refineFullSubjectCutout;
          const result = await refine(expected.width, expected.height, rgba, heldSeed, grid, abort.signal);
          if (abort.signal.aborted || !matches(expected, ports.read()) || !result || result.length !== expected.width * expected.height) return;
          let hasInside = false, hasOutside = false;
          for (const value of result) { if (value) hasInside = true; else hasOutside = true; }
          if (hasInside && hasOutside) fullMask = result;
        }).catch(() => undefined).finally(() => { if (matches(expected, source)) fullPending = null; });
      }
      let cancel: () => void = () => undefined;
      const cancelled = new Promise<void>(resolve => { cancel = resolve; signal.addEventListener('abort', cancel, { once: true }); });
      try { await Promise.race([fullPending, cancelled]); } finally { signal.removeEventListener('abort', cancel); }
      if (signal.aborted || disposed || !matches(expected, source) || !matches(expected, ports.read()) || !fullMask) return null;
      return target === 'subject' ? fullMask.slice() : regionComplementMaskV1(fullMask);
    },
    dispose() { disposed = true; invalidate(); },
  };
}
import { createSelectionFromNormalizedMask, featherSelection } from '@/model/Selection';
