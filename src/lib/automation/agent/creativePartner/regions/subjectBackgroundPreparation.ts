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

/**
 * Measures whether blurring the background region would leave the photograph visually unchanged.
 * Both seamless studio backdrops and smooth gradient sweeps produce near-zero local variation
 * across background pixels once eroded away from the subject silhouette.
 */
export function isBackgroundFeaturelessV1(width: number, height: number, rgba: Uint8Array, subjectAlpha: Uint8Array): boolean {
  if (width < 1 || height < 1 || rgba.length !== width * height * 4 || subjectAlpha.length !== width * height) return false;
  const scale = Math.min(1, 200 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const gridRgba = new Uint8Array(w * h * 4);
  const gridAlpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale));
      const si = sy * width + sx, di = y * w + x;
      gridAlpha[di] = subjectAlpha[si]!;
      gridRgba[di * 4] = rgba[si * 4]!;
      gridRgba[di * 4 + 1] = rgba[si * 4 + 1]!;
      gridRgba[di * 4 + 2] = rgba[si * 4 + 2]!;
      gridRgba[di * 4 + 3] = 255;
    }
  }
  const measureSmoothness = (bg: Uint8Array): boolean => {
    const erode = w >= 12 && h >= 12 ? Math.max(1, Math.round(Math.max(w, h) * 0.015)) : 0;
    const interior = new Uint8Array(w * h);
    let interiorCount = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!bg[y * w + x]) continue;
        let clear = true;
        for (let dy = -erode; dy <= erode && clear; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -erode; dx <= erode; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < w && !bg[ny * w + nx]) { clear = false; break; }
          }
        }
        if (clear) { interior[y * w + x] = 1; interiorCount++; }
      }
    }
    const domain = interiorCount >= Math.max(8, Math.floor(w * h * 0.04)) ? interior : bg;
    const radius = Math.max(1, Math.round(Math.max(w, h) * 0.025));
    const step = Math.max(1, Math.floor(radius / 2));
    const diffs: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!domain[y * w + x]) continue;
        let sr = 0, sg = 0, sb = 0, count = 0;
        const y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
        const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius);
        for (let ny = y0; ny <= y1; ny += step) {
          for (let nx = x0; nx <= x1; nx += step) {
            const ni = ny * w + nx;
            if (!bg[ni]) continue;
            sr += gridRgba[ni * 4]!;
            sg += gridRgba[ni * 4 + 1]!;
            sb += gridRgba[ni * 4 + 2]!;
            count++;
          }
        }
        if (count < 2) continue;
        const o = (y * w + x) * 4;
        diffs.push((Math.abs(gridRgba[o]! - sr / count) + Math.abs(gridRgba[o + 1]! - sg / count) + Math.abs(gridRgba[o + 2]! - sb / count)) / 3);
      }
    }
    if (diffs.length < 4) return false;
    diffs.sort((a, b) => a - b);
    const median = diffs[Math.floor(diffs.length * 0.5)]!;
    const p85 = diffs[Math.floor(diffs.length * 0.85)]!;
    return median <= 1.2 && p85 <= 2.5;
  };
  if (w >= 8 && h >= 8) {
    const edge: number[] = [];
    for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
    for (let y = 1; y < h - 1; y++) edge.push(y * w, y * w + w - 1);
    let mr = 0, mg = 0, mb = 0;
    for (const i of edge) {
      mr += gridRgba[i * 4]! / edge.length;
      mg += gridRgba[i * 4 + 1]! / edge.length;
      mb += gridRgba[i * 4 + 2]! / edge.length;
    }
    let vr = 0, vg = 0, vb = 0, maxDev = 0;
    for (const i of edge) {
      const dr = Math.abs(gridRgba[i * 4]! - mr), dg = Math.abs(gridRgba[i * 4 + 1]! - mg), db = Math.abs(gridRgba[i * 4 + 2]! - mb);
      vr += (dr * dr) / edge.length; vg += (dg * dg) / edge.length; vb += (db * db) / edge.length;
      maxDev = Math.max(maxDev, dr, dg, db);
    }
    const sigma = Math.sqrt(Math.max(vr, vg, vb));
    if (sigma <= 8 && maxDev <= 24) {
      const thr = Math.min(48, Math.max(12, 6 * sigma));
      const flooded = new Uint8Array(w * h);
      const queue = [...edge];
      for (const i of edge) flooded[i] = 1;
      for (let head = 0; head < queue.length; head++) {
        const cur = queue[head]!;
        const cx = cur % w, cy = Math.floor(cur / w);
        for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]] as const) {
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (flooded[ni]) continue;
          if (Math.max(Math.abs(gridRgba[ni * 4]! - mr), Math.abs(gridRgba[ni * 4 + 1]! - mg), Math.abs(gridRgba[ni * 4 + 2]! - mb)) <= thr) {
            flooded[ni] = 1; queue.push(ni);
          }
        }
      }
      const share = queue.length / (w * h);
      if (share >= 0.2 && share <= 0.99 && measureSmoothness(flooded)) return true;
    }
  }
  const maskBg = Uint8Array.from(gridAlpha, value => value <= 15 ? 1 : 0);
  if (measureSmoothness(maskBg)) return true;
  // Shallow-depth-of-field portraits can have broad out-of-focus colour transitions whose macro drift
  // exceeds the eroded-window threshold even though another Gaussian blur pass changes pixels by < 1/255.
  const blurRadius = Math.max(1, Math.round(Math.max(w, h) * 0.008));
  let blurDeltaSum = 0;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - blurRadius), y1 = Math.min(h - 1, y + blurRadius);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const bgWeight = (255 - gridAlpha[i]!) / 255;
      if (bgWeight <= 0) continue;
      const x0 = Math.max(0, x - blurRadius), x1 = Math.min(w - 1, x + blurRadius);
      let sr = 0, sg = 0, sb = 0, count = 0;
      for (let ny = y0; ny <= y1; ny++) {
        for (let nx = x0; nx <= x1; nx++) {
          const no = (ny * w + nx) * 4;
          sr += gridRgba[no]!;
          sg += gridRgba[no + 1]!;
          sb += gridRgba[no + 2]!;
          count++;
        }
      }
      if (count < 2) continue;
      const o = i * 4;
      blurDeltaSum += bgWeight * (Math.abs(gridRgba[o]! - sr / count) + Math.abs(gridRgba[o + 1]! - sg / count) + Math.abs(gridRgba[o + 2]! - sb / count)) / 3;
    }
  }
  return blurDeltaSum / (w * h) <= 1.35;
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
  let backgroundFeatureless = false;
  let status: SubjectBackgroundStatus = 'idle';
  let disposed = false;
  const matches = (a: SubjectBackgroundSource | null, b: SubjectBackgroundSource | null) => !!a && !!b
    && a.identity === b.identity && a.revision === b.revision && a.width === b.width && a.height === b.height && a.sourceTier === b.sourceTier;
  function invalidate() {
    controller?.abort(); controller = null; source = null; mask = null; seed = null; seedGrid = null; fullMask = null; fullPending = null; pending = null; backgroundFeatureless = false; status = 'idle';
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
        backgroundFeatureless = isBackgroundFeaturelessV1(working.width, working.height, rgba, alpha);
        if (preview) {
          seedGrid = subjectCutoutGrid(working.width, working.height);
          seed = new Uint8Array(seedGrid.width * seedGrid.height);
          for (let y = 0; y < seedGrid.height; y++) for (let x = 0; x < seedGrid.width; x++) {
            const px = Math.min(working.width - 1, Math.floor((x + 0.5) * working.width / seedGrid.width));
            const py = Math.min(working.height - 1, Math.floor((y + 0.5) * working.height / seedGrid.height));
            seed[y * seedGrid.width + x] = result[py * working.width + px]!;
          }
          mask = new Uint8Array(held.width * held.height);
          const xMap = new Int32Array(held.width);
          for (let x = 0; x < held.width; x++) {
            xMap[x] = Math.min(working.width - 1, Math.floor(x * working.width / held.width));
          }
          for (let y = 0; y < held.height; y++) {
            const srcRow = Math.min(working.height - 1, Math.floor(y * working.height / held.height)) * working.width;
            const dstRow = y * held.width;
            for (let x = 0; x < held.width; x++) {
              mask[dstRow + x] = alpha[srcRow + xMap[x]!]!;
            }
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
    isBackgroundFeatureless(): boolean { if (!matches(source, ports.read())) invalidate(); return status === 'ready' && backgroundFeatureless; },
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
