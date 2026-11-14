import type { CreativeAssignmentAttemptV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { regionMaskIsAdmittedV1 } from './regionAdmission';
import { regionGridIsAdmittedV1, regionComplementMaskV1 } from './regionMaskAlgebra';
import type { SubjectBackgroundTarget } from './subjectBackgroundRequest';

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
  cutout(source: SubjectBackgroundSource, rgba: Uint8Array, signal: AbortSignal): Promise<Uint8Array | null>;
}

/** Private source-bound masks. Scheduling, inference and cancellation never publish a region. */
export function createSubjectBackgroundPreparation(ports: SubjectBackgroundPreparationPorts) {
  let source: SubjectBackgroundSource | null = null;
  let pending: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let mask: Uint8Array | null = null;
  let status: SubjectBackgroundStatus = 'idle';
  let disposed = false;
  const matches = (a: SubjectBackgroundSource | null, b: SubjectBackgroundSource | null) => !!a && !!b
    && a.identity === b.identity && a.revision === b.revision && a.width === b.width && a.height === b.height && a.sourceTier === b.sourceTier;
  function invalidate() {
    controller?.abort(); controller = null; source = null; mask = null; pending = null; status = 'idle';
  }
  function prepare() {
    if (disposed) return;
    const current = ports.read();
    if (!current) { invalidate(); return; }
    if (matches(source, current) && status !== 'unavailable') return;
    invalidate(); source = { ...current };
    if (!regionGridIsAdmittedV1(current.width, current.height)) { status = 'too-large'; return; }
    if (current.sourceTier === 'S1' || current.sourceTier === 'S4') { status = 'unsupported'; return; }
    const held = source, abort = new AbortController(); controller = abort; status = 'preparing';
    const isCurrent = () => !disposed && controller === abort && !abort.signal.aborted && matches(held, ports.read());
    pending = new Promise<void>(resolve => setTimeout(resolve, 0)).then(async () => {
      try {
        if (!isCurrent()) return;
        const rgba = ports.capture(held);
        if (!rgba || rgba.length !== held.width * held.height * 4) { if (isCurrent()) status = 'unsupported'; return; }
        for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { if (isCurrent()) status = 'translucent'; return; }
        if (!isCurrent()) return;
        const result = await ports.cutout(held, rgba, abort.signal);
        if (!isCurrent()) return;
        if (!result || !regionMaskIsAdmittedV1(result, held.width, held.height)) { status = 'no-subject'; return; }
        const alpha = held.width <= 256 && held.height <= 256
          ? Uint8Array.from(featherSelection(createSelectionFromNormalizedMask(held.width, held.height,
            Float32Array.from(result, value => value / 255)), 2).data, value => Math.round(value * 255))
          : result.slice();
        if (!regionMaskIsAdmittedV1(alpha, held.width, held.height)) { status = 'no-subject'; return; }
        mask = alpha; status = 'ready';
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
    dispose() { disposed = true; invalidate(); },
  };
}
import { createSelectionFromNormalizedMask, featherSelection } from '@/model/Selection';
