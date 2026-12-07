/**
 * Pure scoring for the compatibility bench: sample comparison (CIEDE2000 on RGB, absolute delta on
 * alpha), one failure class per file, aggregate scores and the printed table.
 */
import { deltaE2000Srgb8 } from './colour';
import { isRefusal, type CompatEntry, type ExpectedSample, type OpenExpectation } from './manifest';

export interface Pixels {
  readonly width: number;
  readonly height: number;
  /** Straight RGBA, 8-bit. */
  readonly data: Uint8Array | Uint8ClampedArray;
  /**
   * Set when `data` is only the top-left `width` x `height` crop of a larger image (the harness
   * crops very large images so it never ships hundreds of MB): the image's real size.
   */
  readonly fullWidth?: number;
  readonly fullHeight?: number;
}

export const FAILURE_CLASSES = [
  'skipped-extension',
  'decode-error',
  'wrong-dimensions',
  'wrong-orientation',
  'alpha-lost',
  'wrong-colour',
  'layers-lost',
  'export-error',
  'export-mismatch',
  // A file that must be refused (empty, truncated) was added to the project as a photo.
  'accepted-invalid',
  // A refusal without a reason, or the bench harness timed out or crashed on the file.
  'unsafe-failure',
] as const;
export type FailureClass = typeof FAILURE_CLASSES[number];

/** RGB is compared only where the expected alpha is at least this, since colour under alpha 0 is undefined. */
export const MIN_ALPHA_FOR_COLOUR = 64;

export function samplePixels(pixels: Pixels, x: number, y: number, radius: number): [number, number, number, number] {
  const sum = [0, 0, 0, 0];
  let n = 0;
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const px = Math.min(pixels.width - 1, Math.max(0, x + dx));
      const py = Math.min(pixels.height - 1, Math.max(0, y + dy));
      const o = (py * pixels.width + px) * 4;
      for (let c = 0; c < 4; c += 1) sum[c]! += pixels.data[o + c]!;
      n += 1;
    }
  }
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n, sum[3]! / n];
}

export interface SampleComparison {
  readonly pass: boolean;
  readonly maxDeltaE: number;
  readonly maxAlphaDelta: number;
  readonly worst: string | null;
  /** Translucent samples came back opaque. */
  readonly alphaLost: boolean;
}

export interface CompareOptions {
  readonly maxDeltaE: number;
  readonly maxAlphaDelta: number;
  readonly radius: number;
  /** 'skip' ignores alpha and every translucent sample (a JPEG export flattens them). */
  readonly alpha: 'compare' | 'skip';
  /** Maps a display point to where it is read in `pixels` (orientation probes). */
  readonly map?: (x: number, y: number) => readonly [number, number];
}

export function compareSamples(samples: readonly ExpectedSample[], pixels: Pixels, opts: CompareOptions): SampleComparison {
  let maxDeltaE = 0;
  let maxAlphaDelta = 0;
  let worst = null as string | null;
  let worstScore = 0;
  let translucent = 0;
  let cameBackOpaque = 0;
  for (const s of samples) {
    const expectedAlpha = s.rgba[3];
    if (opts.alpha === 'skip' && expectedAlpha < 254.5) continue;
    const [x, y] = opts.map ? opts.map(s.x, s.y) : [s.x, s.y];
    const got = samplePixels(pixels, x, y, opts.radius);
    let score = 0;
    if (opts.alpha === 'compare') {
      const da = Math.abs(got[3] - expectedAlpha);
      maxAlphaDelta = Math.max(maxAlphaDelta, da);
      score = da / Math.max(1, opts.maxAlphaDelta);
      if (expectedAlpha <= 128) {
        translucent += 1;
        if (got[3] >= 250) cameBackOpaque += 1;
      }
    }
    if (expectedAlpha >= MIN_ALPHA_FOR_COLOUR) {
      const de = deltaE2000Srgb8([s.rgba[0], s.rgba[1], s.rgba[2]], [got[0], got[1], got[2]]);
      maxDeltaE = Math.max(maxDeltaE, de);
      score = Math.max(score, de / opts.maxDeltaE);
    }
    if (score > worstScore) {
      worstScore = score;
      worst = s.id;
    }
  }
  const pass = maxDeltaE <= opts.maxDeltaE && (opts.alpha === 'skip' || maxAlphaDelta <= opts.maxAlphaDelta);
  return { pass, maxDeltaE, maxAlphaDelta, worst, alphaLost: translucent > 0 && cameBackOpaque === translucent };
}

/** What the browser harness observed for one file on one surface. */
export interface OpenObservation {
  readonly ingestable: boolean;
  /** The import added a project photo. */
  readonly added: boolean;
  readonly skipReason?: string;
  readonly error?: string;
  /** Size the import recorded on the project photo. */
  readonly refWidth?: number;
  readonly refHeight?: number;
  readonly layerCount?: number;
  /** Full-resolution pixels as the editor opens them. */
  readonly pixels?: Pixels;
  readonly openError?: string;
}

export interface ExportObservation {
  readonly format: 'png' | 'jpeg';
  readonly error?: string;
  /** The exported file decoded again by an independent decoder. */
  readonly pixels?: Pixels;
}

export interface FileVerdict {
  readonly opens: boolean;
  readonly exports: boolean;
  /** The file was refused with a reason and nothing was added: a pass for `refuse` and `open-or-refuse` files. */
  readonly failsSafely: boolean;
  readonly failure: FailureClass | null;
  readonly detail: string;
}

const fmt = (n: number) => n.toFixed(2);

/** Errors the runner records when its harness timed out or crashed, not ones the editor raised. */
export const HARNESS_ERROR_PREFIX = 'harness: ';

/**
 * Judges a file the editor did not add: refused safely (the name was not admitted, or the import
 * gave a reason), or unsafely (no reason, or the harness timed out or crashed).
 */
export function classifyRefusal(obs: OpenObservation): { safe: boolean; detail: string } {
  if (!obs.ingestable) return { safe: true, detail: 'refused: isIngestableFileName did not admit the name' };
  if (obs.added) return { safe: false, detail: 'added to the project' };
  if (obs.error?.startsWith(HARNESS_ERROR_PREFIX)) return { safe: false, detail: obs.error };
  const reason = (obs.error ?? obs.skipReason ?? '').trim();
  if (!reason) return { safe: false, detail: 'not added, and no reason was given' };
  return { safe: true, detail: `refused: ${reason}` };
}

const widthOf = (p: Pixels) => p.fullWidth ?? p.width;
const heightOf = (p: Pixels) => p.fullHeight ?? p.height;

export function classifyOpen(entry: CompatEntry & { expected: OpenExpectation }, obs: OpenObservation, chartRadius: number): { failure: FailureClass | null; detail: string } {
  const e = entry.expected;
  const radius = e.sampleRadius ?? chartRadius;
  if (!obs.ingestable) return { failure: 'skipped-extension', detail: 'isIngestableFileName refused the name' };
  if (!obs.added) return { failure: 'decode-error', detail: obs.error ?? obs.skipReason ?? 'not added' };
  if (obs.refWidth !== e.width || obs.refHeight !== e.height) {
    const swapped = obs.refWidth === e.height && obs.refHeight === e.width;
    return { failure: swapped ? 'wrong-orientation' : 'wrong-dimensions', detail: `project photo ${String(obs.refWidth)}x${String(obs.refHeight)}, expected ${e.width.toString()}x${e.height.toString()}` };
  }
  if (!obs.pixels) return { failure: 'decode-error', detail: obs.openError ?? 'no pixels when opened' };
  const p = obs.pixels;
  if (widthOf(p) !== e.width || heightOf(p) !== e.height) {
    const swapped = widthOf(p) === e.height && heightOf(p) === e.width;
    return { failure: swapped ? 'wrong-orientation' : 'wrong-dimensions', detail: `opened ${widthOf(p).toString()}x${heightOf(p).toString()}, expected ${e.width.toString()}x${e.height.toString()}` };
  }
  const opts = { maxDeltaE: e.maxDeltaE, maxAlphaDelta: e.maxAlphaDelta, radius, alpha: 'compare' as const };
  const cmp = compareSamples(e.samples, p, opts);
  if (!cmp.pass) {
    const flipped = p.fullWidth === undefined ? compareSamples(e.samples, p, { ...opts, map: (x, y) => [e.width - 1 - x, e.height - 1 - y] }) : null;
    if (flipped?.pass) return { failure: 'wrong-orientation', detail: 'pixels match the chart rotated 180 degrees' };
    if (e.hasAlpha && cmp.alphaLost) return { failure: 'alpha-lost', detail: `translucent samples opaque; worst ${String(cmp.worst)}` };
    return { failure: 'wrong-colour', detail: `max dE2000 ${fmt(cmp.maxDeltaE)} (limit ${fmt(e.maxDeltaE)}), max alpha delta ${fmt(cmp.maxAlphaDelta)}; worst ${String(cmp.worst)}` };
  }
  if (e.minLayers !== undefined && (obs.layerCount ?? 0) < e.minLayers) {
    return { failure: 'layers-lost', detail: `${String(obs.layerCount)} layers, expected at least ${e.minLayers.toString()}` };
  }
  return { failure: null, detail: `max dE2000 ${fmt(cmp.maxDeltaE)}` };
}

/** Extra CIEDE2000 headroom a JPEG re-encode (quality 90) is allowed on top of the file's own limit. */
export const JPEG_EXPORT_EXTRA_DELTA_E = 2;

export function classifyExport(entry: CompatEntry & { expected: OpenExpectation }, obs: ExportObservation, chartRadius: number): { failure: FailureClass | null; detail: string } {
  const e = entry.expected;
  const radius = e.sampleRadius ?? chartRadius;
  if (obs.error || !obs.pixels) return { failure: 'export-error', detail: `${obs.format}: ${obs.error ?? 'no file'}` };
  if (obs.pixels.width !== e.width || obs.pixels.height !== e.height) {
    return { failure: 'export-mismatch', detail: `${obs.format}: ${obs.pixels.width.toString()}x${obs.pixels.height.toString()}` };
  }
  const jpeg = obs.format === 'jpeg';
  const cmp = compareSamples(e.samples, obs.pixels, {
    maxDeltaE: e.maxDeltaE + (jpeg ? JPEG_EXPORT_EXTRA_DELTA_E : 0),
    maxAlphaDelta: e.maxAlphaDelta,
    radius,
    alpha: jpeg ? 'skip' : 'compare',
  });
  if (!cmp.pass) return { failure: 'export-mismatch', detail: `${obs.format}: max dE2000 ${fmt(cmp.maxDeltaE)}, alpha ${fmt(cmp.maxAlphaDelta)}; worst ${String(cmp.worst)}` };
  return { failure: null, detail: '' };
}

export function judgeFile(entry: CompatEntry, open: OpenObservation, exports: readonly ExportObservation[], radius: number): FileVerdict {
  const expected = entry.expected;
  if (isRefusal(expected)) {
    const r = classifyRefusal(open);
    if (r.safe) return { opens: false, exports: false, failsSafely: true, failure: null, detail: r.detail };
    return { opens: false, exports: false, failsSafely: false, failure: open.added ? 'accepted-invalid' : 'unsafe-failure', detail: open.added ? `expected a refusal (${expected.why}); the import added a photo` : r.detail };
  }
  const openEntry = { ...entry, expected };
  if (expected.outcome === 'open-or-refuse' && !open.added) {
    const r = classifyRefusal(open);
    if (r.safe) return { opens: false, exports: false, failsSafely: true, failure: null, detail: r.detail };
    return { opens: false, exports: false, failsSafely: false, failure: 'unsafe-failure', detail: r.detail };
  }
  const o = classifyOpen(openEntry, open, radius);
  if (o.failure) return { opens: false, exports: false, failsSafely: false, failure: o.failure, detail: o.detail };
  for (const ex of exports) {
    const x = classifyExport(openEntry, ex, radius);
    if (x.failure) return { opens: true, exports: false, failsSafely: false, failure: x.failure, detail: x.detail };
  }
  return { opens: true, exports: true, failsSafely: false, failure: null, detail: o.detail };
}

/** A file passes when it opens and exports correctly, or when it was expected to be refused and was, safely. */
export const filePasses = (f: FileVerdict) => (f.opens && f.exports) || f.failsSafely;

export interface ScoredFile extends FileVerdict {
  readonly file: string;
  readonly category: string;
}

export interface SurfaceScore {
  readonly total: number;
  readonly passed: number;
  readonly opened: number;
  /** Files that passed by being refused safely (counted in `passed`). */
  readonly failedSafely: number;
  readonly byCategory: Record<string, { total: number; passed: number; opened: number }>;
  readonly failures: { failure: FailureClass; count: number; files: string[] }[];
}

export function aggregate(files: readonly ScoredFile[]): SurfaceScore {
  const byCategory: Record<string, { total: number; passed: number; opened: number }> = {};
  const failures = new Map<FailureClass, string[]>();
  for (const f of files) {
    const c = (byCategory[f.category] ??= { total: 0, passed: 0, opened: 0 });
    c.total += 1;
    if (f.opens) c.opened += 1;
    if (filePasses(f)) c.passed += 1;
    if (f.failure) failures.set(f.failure, [...(failures.get(f.failure) ?? []), f.file]);
  }
  return {
    total: files.length,
    passed: files.filter(filePasses).length,
    opened: files.filter((f) => f.opens).length,
    failedSafely: files.filter((f) => f.failsSafely).length,
    byCategory,
    failures: [...failures.entries()]
      .map(([failure, list]) => ({ failure, count: list.length, files: list }))
      .sort((a, b) => b.count - a.count || FAILURE_CLASSES.indexOf(a.failure) - FAILURE_CLASSES.indexOf(b.failure)),
  };
}

const pct = (n: number, d: number) => (d === 0 ? '0.0' : ((100 * n) / d).toFixed(1));

export function formatReport(surface: string, files: readonly ScoredFile[], score: SurfaceScore): string {
  const lines: string[] = [];
  const w = Math.max(...files.map((f) => f.file.length), 4);
  lines.push(`## Surface: ${surface}`, '');
  lines.push(`${'file'.padEnd(w)}  category      opens exports failure            detail`);
  for (const f of files) {
    const failure = f.failure ?? (f.failsSafely ? 'fails-safely' : '-');
    lines.push(`${f.file.padEnd(w)}  ${f.category.padEnd(12)}  ${(f.opens ? 'yes' : 'no').padEnd(5)} ${(f.exports ? 'yes' : 'no').padEnd(7)} ${failure.padEnd(18)} ${f.detail}`);
  }
  lines.push('', 'Per category (passed/opened/total):');
  for (const [cat, c] of Object.entries(score.byCategory)) lines.push(`  ${cat.padEnd(12)} ${c.passed.toString()}/${c.opened.toString()}/${c.total.toString()}`);
  lines.push('', 'Failure classes, by count:');
  for (const f of score.failures) lines.push(`  ${f.count.toString().padStart(3)}  ${f.failure.padEnd(18)} ${f.files.join(', ')}`);
  lines.push('', `OPENS ${score.opened.toString()}/${score.total.toString()} (${pct(score.opened, score.total)}%)`);
  lines.push(`FAILS-SAFELY ${score.failedSafely.toString()} (refused as expected; counted in SCORE)`);
  lines.push(`SCORE ${score.passed.toString()}/${score.total.toString()} (${pct(score.passed, score.total)}%)`);
  return lines.join('\n');
}
