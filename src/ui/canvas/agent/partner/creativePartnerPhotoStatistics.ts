import type { Document } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import { analysePhotoStatistics, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';

type Source = Readonly<{ document: Document; renderer: Compositor }>;
type Sample = ReturnType<Compositor['captureCompositeSample']>;
type Snapshot = Readonly<{ source: Source; sample: Sample; whole: PhotoStatistics | null; selected: PhotoStatistics | null }>;
export const PHOTO_STATISTICS_WAIT_MS = 250;

/** A private revision cache. Scheduled sampling never runs in the composer's event handler. */
export function createCreativePartnerPhotoStatistics(read: () => Source | null) {
  let snapshot: Snapshot | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  let pending: Promise<Snapshot | null> | null = null;
  let pendingSource: Source | null = null;
  let generation = 0;
  let completedSource: Source | null = null;
  const regions = new WeakMap<Snapshot, Map<string, PhotoStatistics | null>>();
  const matches = (a: Source | null, b: Source | null) => !!a && !!b && a.document === b.document && a.renderer === b.renderer;
  const invalidate = () => { generation++; completedSource = null; snapshot = null; pending = null; pendingSource = null; notify(); };
  function prepare() {
    const source = read();
    if (!source || typeof source.renderer?.captureCompositeSample !== 'function') { invalidate(); return; }
    if (matches(source, completedSource) || matches(source, pendingSource)) return;
    const token = ++generation;
    snapshot = null; pendingSource = source; notify();
    pending = new Promise(resolve => {
      setTimeout(() => {
        let result: Snapshot | null = null;
        try {
          if (token === generation && matches(source, read())) {
            const sample = source.renderer.captureCompositeSample(source.document, 256);
            const selection = source.document.selection;
            let coverage: Uint8Array | undefined;
            if (selection) {
              coverage = new Uint8Array(sample.width * sample.height);
              for (let y = 0; y < sample.height; y++) for (let x = 0; x < sample.width; x++) {
                const sx = Math.min(selection.width - 1, Math.floor((x + 0.5) * selection.width / sample.width));
                const sy = Math.min(selection.height - 1, Math.floor((y + 0.5) * selection.height / sample.height));
                coverage[y * sample.width + x] = Math.round((selection.data[sy * selection.width + sx] ?? 0) * 255);
              }
            }
            if (matches(source, read())) result = { source, sample, whole: analysePhotoStatistics(sample.data, undefined, { width: sample.width, height: sample.height }),
              selected: coverage ? analysePhotoStatistics(sample.data, coverage) : null };
          }
        } catch { /* Unreadable pixels leave the ordinary unserved path available. */ }
        if (token === generation) { completedSource = source; snapshot = result; pending = null; pendingSource = null; notify(); }
        resolve(result);
      }, 0);
    });
  }
  return {
    prepare,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    peek(): Snapshot | null {
      return snapshot && matches(snapshot.source, read()) ? snapshot : null;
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
        result = analysePhotoStatistics(sample.sample.data, coverage);
      }
      cached.set(key, result); regions.set(sample, cached);
      return result;
    },
    invalidate,
    async get(signal: AbortSignal): Promise<Snapshot | null> {
      if (signal.aborted) return null;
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
        return !signal.aborted && result && matches(result.source, read()) ? result : null;
      } finally { clearTimeout(timer); cleanup(); }
    },
  };
}
