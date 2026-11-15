import { applyCutoutDetailMask, type CutoutDetailMask } from '@/lib/marketplace/cutoutDetails';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createSelectionFromNormalizedMask, featherSelection } from '@/model/Selection';
import { regionMaskIsAdmittedV1, regionGridIsAdmittedV1, regionComplementMaskV1 } from '@/lib/selection/subjectMask';
import type { SubjectBackgroundTarget } from './subjectBackgroundRequest';
import { subjectCutoutGrid, type SubjectCutoutGrid } from './subjectCutoutGrid';

export type SubjectBackgroundStatus = 'idle' | 'preparing' | 'ready' | 'no-subject' | 'too-large' | 'unsupported' | 'translucent' | 'unavailable';
export interface SubjectBackgroundSource {
  readonly identity: object;
  readonly width: number;
  readonly height: number;
  readonly revision: number;
  readonly sourceTier: CreativeAssignmentSourceV1['sourceTier'];
  readonly versionKey?: string;
  readonly cacheScope?: object;
  readonly publicationToken?: object;
  readonly publicationEpoch?: number;
}
export interface SubjectBackgroundCutoutResult {
  readonly alpha: Uint8Array;
  readonly method?: 'portrait' | 'plain-background';
  readonly seedAlpha?: Uint8Array;
  readonly details?: CutoutDetailMask;
}
export interface SubjectBackgroundPreparationPorts {
  read(): SubjectBackgroundSource | null;
  capture(source: SubjectBackgroundSource): Uint8Array | null;
  capturePreview?(source: SubjectBackgroundSource): { width: number; height: number; data: Uint8Array } | null;
  refineFull?(width: number, height: number, rgba: Uint8Array, seed: Uint8Array, grid: SubjectCutoutGrid, signal: AbortSignal): Promise<Uint8Array | null>;
  refineFullFromSource?(source: SubjectBackgroundSource, seed: Uint8Array, grid: SubjectCutoutGrid, signal: AbortSignal): Promise<Uint8Array | null>;
  cutout(source: SubjectBackgroundSource, rgba: Uint8Array, signal: AbortSignal): Promise<Uint8Array | SubjectBackgroundCutoutResult | null>;
}

interface CachedCutoutVersion {
  readonly width: number;
  readonly height: number;
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly workingAlpha: Uint8Array;
  readonly seed: Uint8Array | null;
  readonly seedGrid: SubjectCutoutGrid | null;
  readonly details: CutoutDetailMask | null;
  readonly backgroundFeatureless: boolean;
  expandedSubjectMask: Uint8Array | null;
  fullSubjectMask: Uint8Array | null;
}

const MAX_CACHED_VERSIONS_PER_SCOPE = 8;
const versionCacheByScope = new WeakMap<object, Map<string, CachedCutoutVersion>>();

function readVersionCache(scope: object, key: string): CachedCutoutVersion | null {
  const map = versionCacheByScope.get(scope);
  const entry = map?.get(key);
  if (!map || !entry) return null;
  map.delete(key);
  map.set(key, entry);
  return entry;
}

function writeVersionCache(scope: object, key: string, entry: CachedCutoutVersion): void {
  let map = versionCacheByScope.get(scope);
  if (!map) {
    map = new Map();
    versionCacheByScope.set(scope, map);
  } else {
    map.delete(key);
    for (const prior of map.values()) {
      prior.expandedSubjectMask = null;
      prior.fullSubjectMask = null;
    }
  }
  map.set(key, entry);
  while (map.size > MAX_CACHED_VERSIONS_PER_SCOPE) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function expandWorkingMask(workingAlpha: Uint8Array, workingWidth: number, workingHeight: number, width: number, height: number): Uint8Array {
  if (workingWidth === width && workingHeight === height) return workingAlpha.slice();
  const out = new Uint8Array(width * height);
  const xMap = new Int32Array(width);
  for (let x = 0; x < width; x += 1) {
    xMap[x] = Math.min(workingWidth - 1, Math.floor(x * workingWidth / width));
  }
  let prevSrcY = -1;
  let prevDstRow = 0;
  for (let y = 0; y < height; y += 1) {
    const srcY = Math.min(workingHeight - 1, Math.floor(y * workingHeight / height));
    const dstRow = y * width;
    if (srcY === prevSrcY) {
      out.copyWithin(dstRow, prevDstRow, prevDstRow + width);
      continue;
    }
    const srcRow = srcY * workingWidth;
    for (let x = 0; x < width; x += 1) {
      out[dstRow + x] = workingAlpha[srcRow + xMap[x]!]!;
    }
    prevSrcY = srcY;
    prevDstRow = dstRow;
  }
  return out;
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
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < w; x += 1) {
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
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (!bg[y * w + x]) continue;
        let clear = true;
        for (let dy = -erode; dy <= erode && clear; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -erode; dx <= erode; dx += 1) {
            const nx = x + dx;
            if (nx >= 0 && nx < w && !bg[ny * w + nx]) { clear = false; break; }
          }
        }
        if (clear) { interior[y * w + x] = 1; interiorCount += 1; }
      }
    }
    const domain = interiorCount >= Math.max(8, Math.floor(w * h * 0.04)) ? interior : bg;
    const radius = Math.max(1, Math.round(Math.max(w, h) * 0.025));
    const step = Math.max(1, Math.floor(radius / 2));
    const diffs: number[] = [];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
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
            count += 1;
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
    for (let x = 0; x < w; x += 1) edge.push(x, (h - 1) * w + x);
    for (let y = 1; y < h - 1; y += 1) edge.push(y * w, y * w + w - 1);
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
      for (let head = 0; head < queue.length; head += 1) {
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
  const maskBg = new Uint8Array(gridAlpha.length);
  for (let i = 0; i < gridAlpha.length; i += 1) if (gridAlpha[i]! <= 15) maskBg[i] = 1;
  if (measureSmoothness(maskBg)) return true;
  // Shallow-depth-of-field portraits can have broad out-of-focus colour transitions whose macro drift
  // exceeds the eroded-window threshold even though another Gaussian blur pass changes pixels by < 1/255.
  const blurRadius = Math.max(1, Math.round(Math.max(w, h) * 0.008));
  let blurDeltaSum = 0;
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.max(0, y - blurRadius), y1 = Math.min(h - 1, y + blurRadius);
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const bgWeight = (255 - gridAlpha[i]!) / 255;
      if (bgWeight <= 0) continue;
      const x0 = Math.max(0, x - blurRadius), x1 = Math.min(w - 1, x + blurRadius);
      let sr = 0, sg = 0, sb = 0, count = 0;
      for (let ny = y0; ny <= y1; ny += 1) {
        for (let nx = x0; nx <= x1; nx += 1) {
          const no = (ny * w + nx) * 4;
          sr += gridRgba[no]!;
          sg += gridRgba[no + 1]!;
          sb += gridRgba[no + 2]!;
          count += 1;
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
  const instanceScope = {};
  let source: SubjectBackgroundSource | null = null;
  let pending: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let mask: Uint8Array | null = null;
  let seed: Uint8Array | null = null;
  let seedGrid: SubjectCutoutGrid | null = null;
  let details: CutoutDetailMask | null = null;
  let fullMask: Uint8Array | null = null;
  let fullPending: Promise<void> | null = null;
  let backgroundFeatureless = false;
  let status: SubjectBackgroundStatus = 'idle';
  let disposed = false;

  const matches = (a: SubjectBackgroundSource | null, b: SubjectBackgroundSource | null) => !!a && !!b
    && a.width === b.width && a.height === b.height && a.sourceTier === b.sourceTier
    && (a.versionKey !== undefined || b.versionKey !== undefined
      ? a.versionKey !== undefined && a.versionKey === b.versionKey && (a.cacheScope ?? instanceScope) === (b.cacheScope ?? instanceScope)
      : a.identity === b.identity && a.revision === b.revision);

  function invalidate() {
    controller?.abort(); controller = null; source = null; mask = null; details = null; seed = null; seedGrid = null; fullMask = null; fullPending = null; pending = null; backgroundFeatureless = false; status = 'idle';
  }

  function prepare() {
    if (disposed) return;
    const current = ports.read();
    if (!current) { invalidate(); return; }
    if (matches(source, current) && status !== 'unavailable') {
      source = { ...current };
      return;
    }
    invalidate();
    source = { ...current };
    const large = !regionGridIsAdmittedV1(current.width, current.height);
    const dimensionsValid = Number.isSafeInteger(current.width) && Number.isSafeInteger(current.height) && current.width > 0 && current.height > 0
      && Number.isSafeInteger(current.width * current.height);
    if (!dimensionsValid || (large && !ports.capturePreview)) { status = 'too-large'; return; }
    if (current.sourceTier === 'S4' || (current.sourceTier === 'S1' && !ports.capturePreview)) { status = 'unsupported'; return; }

    const scope = current.cacheScope ?? instanceScope;
    const cached = current.versionKey !== undefined ? readVersionCache(scope, current.versionKey) : null;
    if (cached && cached.width === current.width && cached.height === current.height) {
      controller = new AbortController();
      backgroundFeatureless = cached.backgroundFeatureless;
      details = cached.details;
      seed = cached.seed;
      seedGrid = cached.seedGrid;
      fullMask = cached.fullSubjectMask;
      mask = cached.fullSubjectMask
        ?? cached.expandedSubjectMask
        ?? expandWorkingMask(cached.workingAlpha, cached.workingWidth, cached.workingHeight, current.width, current.height);
      if (!cached.fullSubjectMask && !cached.expandedSubjectMask) {
        for (const prior of versionCacheByScope.get(scope)?.values() ?? []) prior.expandedSubjectMask = null;
        cached.expandedSubjectMask = mask;
      }
      status = 'ready';
      pending = Promise.resolve();
      return;
    }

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
        const rawOutcome = await ports.cutout(working, rgba, abort.signal);
        if (!isCurrent()) return;
        const result = rawOutcome instanceof Uint8Array ? rawOutcome : rawOutcome?.alpha ?? null;
        const cutoutMethod = rawOutcome instanceof Uint8Array ? undefined : rawOutcome?.method;
        details = rawOutcome instanceof Uint8Array ? null : rawOutcome?.details ?? null;
        const rawSeed = rawOutcome instanceof Uint8Array ? undefined : rawOutcome?.seedAlpha;
        if (!result || !regionMaskIsAdmittedV1(result, working.width, working.height)) { status = 'no-subject'; return; }
        let alpha: Uint8Array;
        if (working.width <= 256 && working.height <= 256) {
          const normalized = new Float32Array(result.length);
          for (let i = 0; i < result.length; i += 1) normalized[i] = result[i]! / 255;
          const feathered = featherSelection(createSelectionFromNormalizedMask(working.width, working.height, normalized), 2).data;
          alpha = new Uint8Array(feathered.length);
          for (let i = 0; i < feathered.length; i += 1) alpha[i] = Math.round(feathered[i]! * 255);
        } else {
          alpha = result.slice();
        }
        if (!regionMaskIsAdmittedV1(alpha, working.width, working.height)) { status = 'no-subject'; return; }
        backgroundFeatureless = isBackgroundFeaturelessV1(working.width, working.height, rgba, alpha);
        if (preview) {
          if (cutoutMethod === 'plain-background' || rawSeed?.length === working.width * working.height) {
            seedGrid = { width: working.width, height: working.height };
            seed = rawSeed && rawSeed.length === working.width * working.height ? rawSeed.slice() : alpha;
          } else {
            seedGrid = subjectCutoutGrid(working.width, working.height);
            seed = new Uint8Array(seedGrid.width * seedGrid.height);
            for (let y = 0; y < seedGrid.height; y += 1) for (let x = 0; x < seedGrid.width; x += 1) {
              const px = Math.min(working.width - 1, Math.floor((x + 0.5) * working.width / seedGrid.width));
              const py = Math.min(working.height - 1, Math.floor((y + 0.5) * working.height / seedGrid.height));
              seed[y * seedGrid.width + x] = rawSeed?.length === seed.length ? rawSeed[y * seedGrid.width + x]! : result[py * working.width + px]!;
            }
          }
          mask = expandWorkingMask(alpha, working.width, working.height, held.width, held.height);
        } else {
          mask = alpha;
          fullMask = alpha;
        }
        if (held.versionKey !== undefined) {
          writeVersionCache(held.cacheScope ?? instanceScope, held.versionKey, {
            width: held.width,
            height: held.height,
            workingWidth: working.width,
            workingHeight: working.height,
            workingAlpha: alpha,
            seed,
            seedGrid,
            details,
            backgroundFeatureless,
            expandedSubjectMask: fullMask ? null : mask,
            fullSubjectMask: fullMask,
          });
        }
        status = 'ready';
      } catch { if (isCurrent()) status = 'unavailable'; }
      finally { if (controller === abort && !matches(held, ports.read())) invalidate(); }
    });
  }

  const preparation = {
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
          const live = ports.read() ?? expected;
          let result: Uint8Array | null = null;
          if (ports.refineFullFromSource) {
            result = await ports.refineFullFromSource(live, heldSeed, grid, abort.signal);
            if (abort.signal.aborted || !matches(expected, ports.read())) return;
          }
          if (!result) {
            const rgba = ports.capture(live);
            if (!rgba || rgba.length !== expected.width * expected.height * 4) return;
            for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return;
            const refine = ports.refineFull ?? (await import('./subjectCutoutFull')).refineFullSubjectCutout;
            result = await refine(expected.width, expected.height, rgba, heldSeed, grid, abort.signal);
          }
          if (abort.signal.aborted || !matches(expected, ports.read()) || !result || result.length !== expected.width * expected.height) return;
          if (details) applyCutoutDetailMask(result, expected.width, expected.height, details);
          let hasInside = false, hasOutside = false;
          for (let i = 0; i < result.length; i += 1) {
            if (result[i]! > 0) hasInside = true;
            else hasOutside = true;
            if (hasInside && hasOutside) break;
          }
          if (hasInside && hasOutside) {
            fullMask = result;
            mask = result;
            if (expected.versionKey !== undefined) {
              const scope = expected.cacheScope ?? instanceScope;
              const cached = readVersionCache(scope, expected.versionKey);
              if (cached && cached.width === expected.width && cached.height === expected.height) {
                for (const prior of versionCacheByScope.get(scope)?.values() ?? []) {
                  prior.expandedSubjectMask = null;
                  prior.fullSubjectMask = null;
                }
                cached.fullSubjectMask = result;
              }
            }
          }
        }).catch(() => undefined).finally(() => { if (matches(expected, source)) fullPending = null; });
      }
      let cancel: () => void = () => undefined;
      const cancelled = new Promise<void>(resolve => { cancel = resolve; signal.addEventListener('abort', cancel, { once: true }); });
      try { await Promise.race([fullPending, cancelled]); } finally { signal.removeEventListener('abort', cancel); }
      if (signal.aborted || disposed || !matches(expected, source) || !matches(expected, ports.read()) || !fullMask) return null;
      return target === 'subject' ? fullMask.slice() : regionComplementMaskV1(fullMask);
    },
    async getRefined(target: SubjectBackgroundTarget, signal: AbortSignal): Promise<Uint8Array | null> {
      prepare();
      await pending;
      if (signal.aborted || disposed) return null;
      return preparation.forKeep(target, 'local', signal);
    },
    dispose() { disposed = true; invalidate(); },
  };
  return preparation;
}
