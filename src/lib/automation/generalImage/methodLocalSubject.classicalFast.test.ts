// Byte-equality guard for `deriveClassicalSubject` (methodLocalSubject.ts): its alpha-plane copies became plain loops
// (a-classicalfast). `frozen*` below are verbatim copies of main at f886e38c88; every returned field must stay
// byte-identical to them on synthetic inputs (no photographs), including the working-grid downscale and the
// corner-mark clear at source size that the same paths run.
import { describe, expect, it } from 'vitest';
import { chooseMarketplaceCutout, estimateStudioSweepField, studioGlassContour, studioSweepCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { contrastSubjectCutout } from '@/lib/marketplace/contrastSubjectCutout';
import { isBusySceneOrMultiObject, segmentBusySceneSubject, type BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import { judgeMaskSanity, MASK_COVERAGE_MAX, maskSanity } from '@/lib/marketplace/subject';
import { measureMaxSourceEdgeContact, measureSourceEdgeContacts } from '@/lib/marketplace/qualification';
import { assessSubjectMatteConfidenceV1, assessSubjectMattePlacementV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { measureStudioRimAgreement, studioBaseHasResidual, STUDIO_GLASS_MIN_RIM_AGREEMENT } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutQuality';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { METHOD_CLIPPED_CONTACT } from './methodLocalFraming';
import {
  countSubjectMattePieces, deriveClassicalSubject, deriveLocalSubjectEvidence, localMethodWorkingSource, quietBusyScene, setAsideCornerMarkPieces,
  sourceHasTransparentExterior, SOURCE_CUTOUT_TRANSPARENT_ALPHA, STUDIO_GLASS_SUBJECT_ROUTE, TRIMMED_CUTOUT_MIN_CLEAR_CORNERS, type LocalSubjectEvidence,
} from './methodLocalSubject';

type Source = { width: number; height: number; rgba: Uint8Array };

// ── frozen copy of main ────────────────────────────────────────────────────────
function frozenWorkingSource(source: Source, maxEdge = 768) {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  if (scale === 1) return { width, height, data: source.rgba };
  return frozenComputeLocalMethodWorkingSource(source, width, height);
}
function frozenSourceClearCorners(source: Source): number {
  const { width: w, height: h, rgba } = source;
  return [0, w - 1, (h - 1) * w, h * w - 1].filter(i => rgba[i * 4 + 3]! <= SOURCE_CUTOUT_TRANSPARENT_ALPHA).length;
}
function frozenComputeLocalMethodWorkingSource(source: { width: number; height: number; rgba: Uint8Array }, width: number, height: number) {
  const xStarts = new Uint32Array(width);
  const xEnds = new Uint32Array(width);
  for (let x = 0; x < width; x++) {
    xStarts[x] = Math.floor(x * source.width / width);
    xEnds[x] = Math.ceil((x + 1) * source.width / width);
  }
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * source.height / height), y1 = Math.ceil((y + 1) * source.height / height);
    for (let x = 0; x < width; x++) {
      const x0 = xStarts[x]!, x1 = xEnds[x]!;
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy++) {
        const row = sy * source.width * 4;
        for (let p = row + x0 * 4, end = row + x1 * 4; p < end; p += 4) {
          r += source.rgba[p]!; g += source.rgba[p + 1]!; b += source.rgba[p + 2]!; a += source.rgba[p + 3]!;
        }
      }
      const count = (x1 - x0) * (y1 - y0), p = (y * width + x) * 4;
      data[p] = Math.round(r / count); data[p + 1] = Math.round(g / count); data[p + 2] = Math.round(b / count); data[p + 3] = Math.round(a / count);
    }
  }
  return { width, height, data };
}
/** Clears, on a full-size alpha, the source pixels whose working-grid cell was set aside as a corner mark. */
function frozenClearSetAsideAtSource(alpha: Uint8Array, sourceWidth: number, sourceHeight: number, aside: Uint8Array, width: number, height: number) {
  for (let y = 0; y < sourceHeight; y++) {
    const wy = Math.min(height - 1, Math.floor(y * height / sourceHeight));
    for (let x = 0; x < sourceWidth; x++) {
      if (aside[wy * width + Math.min(width - 1, Math.floor(x * width / sourceWidth))]) alpha[y * sourceWidth + x] = 0;
    }
  }
}
function frozenDeriveClassicalSubject(source: { width: number; height: number; rgba: Uint8Array }, anchorClipped = false,
  clearedMark?: null, working = frozenWorkingSource(source),
  onBusyScene?: (scene: BusySubjectSceneEvidence) => void, setAsideCornerMarks = false,
): {
  evidence: LocalSubjectEvidence; working: { width: number; height: number; data: Uint8Array }; workingAlpha: Uint8Array | null; hasAlpha: boolean; busy: boolean;
  /** Present (true) only when the busy reading is `quietBusyScene`: the object model may answer it off the busy-scene route. */
  quietBusy?: true;
  /** `estimateStudioSweepField(working)` when the plain route measured it (null: no sweep); absent when it was not measured. */
  sweep?: ReturnType<typeof estimateStudioSweepField>;
} {
  const { width, height, data: rgba } = working;
  let alpha: Uint8Array | null = null, method: SubjectCutoutMethod = 'plain-background', route = 'source-alpha';
  let hasAlpha = false, busy = false, quietBusy = false;
  let sweep: ReturnType<typeof estimateStudioSweepField> | undefined;
  for (let i = 3; i < source.rgba.length; i += 4) if (source.rgba[i] !== 255) { hasAlpha = true; break; }
  const result = (evidence: LocalSubjectEvidence) => ({ evidence, working, workingAlpha: alpha, hasAlpha, busy,
    ...(quietBusy ? { quietBusy: true as const } : {}), ...(sweep !== undefined ? { sweep } : {}) });
  if (hasAlpha) {
    alpha = Uint8Array.from({ length: width * height }, (_, i) => rgba[i * 4 + 3]!);
  } else {
    const plain = chooseMarketplaceCutout(working, null);
    if (plain) {
      alpha = plain.alpha; method = plain.method; route = 'plain-background';
      // Both arms hold the default-option field of this working raster; callers reuse it instead of measuring again.
      sweep = plain.sweep ?? estimateStudioSweepField(working);
      const studio = plain.sweep && plain.seedAlpha
        ? { alpha: plain.alpha, unfeathered: plain.seedAlpha, sweep: plain.sweep }
        : studioSweepCutout(working, sweep);
      const glass = studio && studioGlassContour(working, studio);
      if (studio && glass) {
        if (glass.widenedBase || studioBaseHasResidual(width, height, rgba, glass.alpha, studio.sweep)
          || measureStudioRimAgreement(width, height, rgba, glass.alpha, studio.sweep) < STUDIO_GLASS_MIN_RIM_AGREEMENT) {
          return result({ alpha: null, confidence: 0, reason: 'not-separated', route, borderContact: 0 });
        }
        alpha = glass.alpha;
        route = STUDIO_GLASS_SUBJECT_ROUTE;
      }
    } else {
      const contrast = contrastSubjectCutout(working);
      let reading = null as BusySubjectSceneEvidence | null;
      if (isBusySceneOrMultiObject(working, contrast, measured => { reading = measured; onBusyScene?.(measured); })) {
        busy = true;
        quietBusy = quietBusyScene(reading);
        const scene = segmentBusySceneSubject(working);
        if (scene?.status === 'ambiguous') return result({ alpha: null, confidence: 0, reason: scene.reason, route: 'busy-scene', borderContact: 1 });
        if (scene?.status === 'cutout') { alpha = scene.alpha; route = 'busy-scene'; method = 'contrast'; }
      } else if (contrast) { alpha = contrast.alpha; route = 'contrast'; method = 'contrast'; }
    }
  }
  if (!alpha) return result({ alpha: null, confidence: 0, reason: 'no-subject', route, borderContact: 1 });
  // (main's clearedMark branch is not copied: these cases pass no mark, and that branch is unchanged.)
  void clearedMark;
  let sanity = maskSanity(alpha, { width, height });
  const cutout = hasAlpha && sourceHasTransparentExterior(source.rgba);
  // A real cut-out whose matte reaches all four frame edges was trimmed to its own outline by the vendor: there the
  // frame edge is the trim, not where the camera cut the product. One or two edges still read as a camera cut.
  // The trim also leaves clear frame corners where the outline turns away from the edges: at least two of the four.
  // A full-bleed photo with a clear notch or an interior hole touches every edge but keeps fewer clear corners.
  const edges = cutout && frozenSourceClearCorners(source) >= TRIMMED_CUTOUT_MIN_CLEAR_CORNERS
    ? measureSourceEdgeContacts(alpha, { width, height }) : null;
  const trimmedCutout = !!edges && edges.top > 0 && edges.bottom > 0 && edges.left > 0 && edges.right > 0;
  // A real cut-out's own matte may fill most of a tight frame; the coverage ceiling catches flood fills on opaque photos.
  if (cutout && (trimmedCutout || sanity.coverage > MASK_COVERAGE_MAX)) {
    sanity = judgeMaskSanity(trimmedCutout ? 0 : sanity.borderContact, Math.min(sanity.coverage, MASK_COVERAGE_MAX));
  }
  const borderContact = Math.max(sanity.borderContact, measureMaxSourceEdgeContact(alpha, { width, height }));
  const clipped = !trimmedCutout && borderContact > METHOD_CLIPPED_CONTACT;
  // The source's own matte explicitly supplies the product. An opaque clipped scene still needs product evidence.
  let reason: string | null = !sanity.sane ? sanity.reason ?? 'mask-sanity-failed'
    : clipped && !(anchorClipped && hasAlpha) ? 'cropped-at-source-frame' : null;
  // A corner mark is set aside before the product count; the matte changes only for a photo the count would refuse.
  const markAside = !reason && setAsideCornerMarks ? setAsideCornerMarkPieces(alpha, width, height) : null;
  if (markAside) alpha = markAside.alpha;
  if (!reason && clipped && countSubjectMattePieces(alpha, width, height) > 1) reason = 'more-than-one-product';
  const assess = route === STUDIO_GLASS_SUBJECT_ROUTE ? assessSubjectMattePlacementV1 : assessSubjectMatteConfidenceV1;
  if (!reason && !hasAlpha && assess({ width, height, rgba, subjectAlpha: alpha, method, hasFace: false }) === 'low') reason = 'not-separated';
  if (!reason && !clipped && countSubjectMattePieces(alpha, width, height) > 1) reason = 'more-than-one-product';
  let full: Uint8Array | null = null;
  if (!reason) {
    full = hasAlpha ? Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!)
      : upsampleAlpha8Bilinear(alpha, width, height, source.width, source.height);
    if (markAside && hasAlpha) frozenClearSetAsideAtSource(full, source.width, source.height, markAside.aside, width, height);
  }
  return result({ alpha: full,
    confidence: reason ? 0 : route === 'source-alpha' ? 1 : 0.95, reason, route, borderContact,
    ...(markAside && !reason ? { cornerMarksSetAside: markAside.pieces } : {}),
    ...(trimmedCutout && !reason ? { trimmedCutout: true as const } : {}) });
}

// ── synthetic inputs (no photographs) ──────────────────────────────────────────
function rng(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
const inEllipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => Math.hypot((x - cx) / rx, (y - cy) / ry) < 1;

function studio(w: number, h: number, opts: { cy?: number; badge?: boolean; seed?: number } = {}): Source {
  const r = rng(opts.seed ?? 1), rgba = new Uint8Array(w * h * 4), cy = (opts.cy ?? 0.5) * h;
  const bw = Math.round(Math.min(w, h) * 0.09), bx = Math.round(Math.min(w, h) * 0.035);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, n = (r() * 6) | 0;
    if (inEllipse(x, y, w / 2, cy, w * 0.22, h * 0.3)) rgba.set([150 + n, 80 + n, 40 + n, 255], i);
    else if (opts.badge && x >= bx && x < bx + bw && y >= bx && y < bx + bw) rgba.set([20 + n, 60 + n, 170 + n, 255], i);
    else { const g = 245 - Math.round((y / h) * 12) + n; rgba.set([g, g, g, 255], i); }
  }
  return { width: w, height: h, rgba };
}
/** The studio scene with its backdrop made transparent: a vendor cut-out (badge and product keep alpha 255). */
function cutout(w: number, h: number, opts: { badge?: boolean; trimmed?: boolean } = {}): Source {
  const src = studio(w, h, { badge: opts.badge });
  const bw = Math.round(Math.min(w, h) * 0.09), bx = Math.round(Math.min(w, h) * 0.035);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const product = opts.trimmed ? inEllipse(x, y, w / 2, h / 2, w * 0.52, h * 0.52) : inEllipse(x, y, w / 2, h / 2, w * 0.22, h * 0.3);
    const badge = opts.badge && x >= bx && x < bx + bw && y >= bx && y < bx + bw;
    const edge = opts.trimmed ? Math.max(0, 1 - Math.abs(Math.hypot((x - w / 2) / (w * 0.52), (y - h / 2) / (h * 0.52)) - 1) * 40) : 0;
    src.rgba[(y * w + x) * 4 + 3] = product || badge ? 255 : Math.round(edge * 120);
  }
  return src;
}
function busy(w: number, h: number): Source {
  const r = rng(7), rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([(r() * 255) | 0, (r() * 255) | 0, (r() * 255) | 0, 255], i * 4);
  for (let k = 0; k < 40; k++) {
    const x0 = (r() * w) | 0, y0 = (r() * h) | 0, ww = (r() * w * 0.3) | 0, hh = (r() * h * 0.3) | 0, c = [(r() * 255) | 0, (r() * 255) | 0, (r() * 255) | 0, 255];
    for (let y = y0; y < Math.min(h, y0 + hh); y++) for (let x = x0; x < Math.min(w, x0 + ww); x++) rgba.set(c, (y * w + x) * 4);
  }
  return { width: w, height: h, rgba };
}
function contrastScene(w: number, h: number): Source {
  const r = rng(3), rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = (r() * 10) | 0, i = (y * w + x) * 4;
    if (inEllipse(x, y, w / 2, h / 2, w * 0.2, h * 0.28)) rgba.set([230 + (n >> 1), 200 + n, 30 + n, 255], i);
    else rgba.set([40 + ((x >> 4) & 1) * 30 + n, 70 + ((y >> 4) & 1) * 30 + n, 90 + n, 255], i);
  }
  return { width: w, height: h, rgba };
}
/** subjectCutoutQuality.test.ts's glass bottle on a sweep, scaled up by `k` (nearest) so the working grid downsamples it. */
function glassBottle(k: number): Source {
  const bw = 192, bh = 256, width = bw * k, height = bh * k, rgba = new Uint8Array(width * height * 4);
  const halfWidth = (y: number) => y < 78 ? 18 : Math.min(43, 18 + Math.floor((y - 78) / 2));
  for (let Y = 0; Y < height; Y++) for (let X = 0; X < width; X++) {
    const x = Math.floor(X / k), y = Math.floor(Y / k);
    const on = y >= 25 && y < 220 && x >= 96 - halfWidth(y) && x < 96 + halfWidth(y);
    const rim = x < 99 - halfWidth(y) || x > 92 + halfWidth(y) || y < 28 || y > 216;
    const value = 234 + Math.round(12 * y / bh) + (x + 2 * y) % 3 - 1 - (on ? (rim ? 12 : 4) : 0);
    rgba.set(on && y >= 155 && y < 188 && x >= 67 && x < 125 ? [193, 132, 104, 255] : [value, value, value, 255], (Y * width + X) * 4);
  }
  return { width, height, rgba };
}

const copy = (s: Source): Source => ({ width: s.width, height: s.height, rgba: s.rgba.slice() });
const bytesEqual = (a: Uint8Array | null | undefined, b: Uint8Array | null | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length)));

function expectSame(actual: ReturnType<typeof deriveClassicalSubject>, frozen: ReturnType<typeof frozenDeriveClassicalSubject>) {
  const { alpha, ...evidence } = actual.evidence, { alpha: frozenAlpha, ...frozenEvidence } = frozen.evidence;
  expect(evidence).toEqual(frozenEvidence);
  expect(bytesEqual(alpha, frozenAlpha)).toBe(true);
  expect([actual.working.width, actual.working.height]).toEqual([frozen.working.width, frozen.working.height]);
  expect(bytesEqual(actual.working.data, frozen.working.data)).toBe(true);
  expect(bytesEqual(actual.workingAlpha, frozen.workingAlpha)).toBe(true);
  expect([actual.hasAlpha, actual.busy, actual.quietBusy]).toEqual([frozen.hasAlpha, frozen.busy, frozen.quietBusy]);
  expect('sweep' in actual).toBe('sweep' in frozen);
  expect(actual.sweep).toEqual(frozen.sweep);
}

const CASES: readonly { name: string; make: () => Source; anchorClipped?: boolean; setAside?: boolean }[] = [
  { name: 'studio above working size', make: () => studio(1000, 750) },
  { name: 'studio at working size', make: () => studio(640, 480) },
  { name: 'studio clipped by the frame', make: () => studio(1000, 750, { cy: 0.85 }) },
  { name: 'studio clipped, anchor', make: () => studio(1000, 750, { cy: 0.85 }), anchorClipped: true },
  { name: 'studio with a corner badge, set aside', make: () => studio(1000, 750, { badge: true }), setAside: true },
  { name: 'busy scene', make: () => busy(900, 700) },
  { name: 'contrast scene', make: () => contrastScene(1000, 750) },
  { name: 'glass bottle', make: () => glassBottle(4) },
  { name: 'alpha cut-out', make: () => cutout(1000, 750) },
  { name: 'alpha cut-out, odd size', make: () => cutout(1237, 811) },
  { name: 'alpha cut-out at working size', make: () => cutout(700, 500) },
  { name: 'alpha trimmed cut-out', make: () => cutout(1000, 750, { trimmed: true }) },
  { name: 'alpha cut-out with a corner badge, set aside', make: () => cutout(1000, 750, { badge: true }), setAside: true },
  { name: 'alpha cut-out with a corner badge, counted', make: () => cutout(1000, 750, { badge: true }) },
];

describe('deriveClassicalSubject speedups stay byte-identical to main', () => {
  const routes: string[] = [];
  it.each(CASES)('$name', ({ make, anchorClipped = false, setAside = false }) => {
    const source = make();
    const frozen = frozenDeriveClassicalSubject(copy(source), anchorClipped, undefined, undefined, undefined, setAside);
    const actual = deriveClassicalSubject(copy(source), anchorClipped, undefined, undefined, undefined, setAside);
    expectSame(actual, frozen);
    routes.push(`${actual.evidence.route}:${actual.evidence.reason ?? 'ok'}${actual.evidence.cornerMarksSetAside ? ':aside' : ''}${actual.evidence.trimmedCutout ? ':trimmed' : ''}`);
  });
  it('the cases reach every route the changed code serves', () => {
    // Downscale (every case above 768), source-alpha full plane, the corner-mark clear at source size, and the
    // plain, glass, busy and contrast routes on the working-grid alpha.
    const reached = new Set(routes.map(r => r.split(':')[0]));
    for (const route of ['plain-background', STUDIO_GLASS_SUBJECT_ROUTE, 'busy-scene', 'contrast', 'source-alpha']) expect([...reached]).toContain(route);
    expect(routes).toContain('source-alpha:ok:aside');
    expect(routes).toContain('source-alpha:ok:trimmed');
    expect(routes.filter(r => r.endsWith(':ok') || r.includes(':ok:')).length).toBeGreaterThanOrEqual(5);
  });
});

describe('localMethodWorkingSource downscale', () => {
  it.each([[4000, 3000], [3001, 1999], [769, 768], [768, 1500], [5000, 37]])('%ix%i equals main byte for byte', (w, h) => {
    const r = rng(w * 31 + h), rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < rgba.length; i++) rgba[i] = (r() * 256) | 0;
    const actual = localMethodWorkingSource({ width: w, height: h, rgba });
    const frozen = frozenWorkingSource({ width: w, height: h, rgba });
    expect([actual.width, actual.height]).toEqual([frozen.width, frozen.height]);
    expect(bytesEqual(actual.data, frozen.data)).toBe(true);
  });
});

describe('deriveLocalSubjectEvidence corner-mark clear at source size', () => {
  it('keeps the supplied matte with the set-aside badge cleared exactly as main did', () => {
    const source = studio(1000, 750, { badge: true }), cut = cutout(1000, 750, { badge: true });
    const admittedAlpha = new Uint8Array(source.width * source.height);
    for (let i = 0; i < admittedAlpha.length; i++) admittedAlpha[i] = cut.rgba[i * 4 + 3]!;
    const result = deriveLocalSubjectEvidence(source, { alpha: admittedAlpha, confidence: 0.97, reason: null, route: 'sam31-box', borderContact: 0 }, false, null, true);
    const working = frozenWorkingSource(source);
    const counted = setAsideCornerMarkPieces(upsampleAlpha8Bilinear(admittedAlpha, source.width, source.height, working.width, working.height), working.width, working.height);
    expect(counted).not.toBeNull();
    const expected = admittedAlpha.slice();
    frozenClearSetAsideAtSource(expected, source.width, source.height, counted!.aside, working.width, working.height);
    expect(result.reason).toBeNull();
    expect(result.cornerMarksSetAside).toBe(counted!.pieces);
    expect(bytesEqual(result.alpha, expected)).toBe(true);
    expect(bytesEqual(result.alpha, admittedAlpha)).toBe(false);
  });
});
