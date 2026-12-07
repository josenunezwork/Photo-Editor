/** Manifest schema for `tests/fixtures/compat/manifest.json`, and its validation. Pure. */

export const COMPAT_CATEGORIES = ['psd', 'heic', 'avif', 'tiff', 'png', 'jpeg', 'webp', 'gif', 'bmp', 'ora', 'jxl', 'dimension', 'broken', 'name-variant'] as const;
export type CompatCategory = typeof COMPAT_CATEGORIES[number];

export interface ExpectedSample {
  readonly id: string;
  /** Display coordinates, after EXIF orientation. */
  readonly x: number;
  readonly y: number;
  /** Expected sRGB 8-bit straight RGBA, mean over the sample window. */
  readonly rgba: readonly [number, number, number, number];
}

/**
 * What a correct editor does with the file:
 * - `open` (default): opens and exports matching the samples.
 * - `open-or-refuse`: either that, or a safe refusal (a format the editor may legitimately not support).
 * - `refuse`: the file is not a usable image (empty, truncated); only a safe refusal passes.
 */
export const COMPAT_OUTCOMES = ['open', 'open-or-refuse', 'refuse'] as const;
export type CompatOutcome = typeof COMPAT_OUTCOMES[number];

export interface OpenExpectation {
  readonly outcome?: 'open' | 'open-or-refuse';
  /** Display size after orientation. */
  readonly width: number;
  readonly height: number;
  readonly samples: readonly ExpectedSample[];
  /** CIEDE2000 limit for the RGB of each sample. */
  readonly maxDeltaE: number;
  /** Max absolute alpha difference (0..255) for each sample. */
  readonly maxAlphaDelta: number;
  /** True when some sample is not fully opaque. */
  readonly hasAlpha: boolean;
  /** Layered containers: the fewest layers the opened document may have. */
  readonly minLayers?: number;
  /** Overrides the chart's sample window half-width (tiny images use 0). */
  readonly sampleRadius?: number;
}

export interface RefuseExpectation {
  readonly outcome: 'refuse';
  /** Why the file cannot be opened. */
  readonly why: string;
}

export interface CompatEntry {
  readonly file: string;
  readonly category: CompatCategory;
  readonly description: string;
  /** The tool (and writer) that produced the bytes. */
  readonly tool: string;
  readonly expected: OpenExpectation | RefuseExpectation;
}

export function isRefusal(expected: CompatEntry['expected']): expected is RefuseExpectation {
  return expected.outcome === 'refuse';
}

export interface CompatManifest {
  readonly version: 2;
  readonly generator: string;
  readonly chart: { readonly width: number; readonly height: number; readonly sampleRadius: number };
  readonly tolerance: { readonly colour: 'CIEDE2000'; readonly alpha: 'max-channel-delta'; readonly why: string };
  readonly tools: Readonly<Record<string, string>>;
  readonly files: readonly CompatEntry[];
}

const FORBIDDEN_PATH = /holdout|heldout/i;

/** Returns every problem found; an empty list means the manifest is usable. */
export function validateManifest(value: unknown): string[] {
  const problems: string[] = [];
  const m = value as Partial<CompatManifest> | null;
  if (!m || typeof m !== 'object') return ['manifest is not an object'];
  if (m.version !== 2) problems.push('version must be 2');
  if (!m.chart || !(m.chart.width > 0) || !(m.chart.height > 0)) problems.push('chart size missing');
  if (m.tolerance?.colour !== 'CIEDE2000') problems.push('tolerance.colour must be CIEDE2000');
  if (!m.tools || typeof m.tools !== 'object') problems.push('tools missing');
  if (!Array.isArray(m.files) || m.files.length === 0) return [...problems, 'files missing'];
  const seen = new Set<string>();
  for (const entry of m.files) {
    const where = `file ${String(entry?.file)}`;
    if (!entry || typeof entry.file !== 'string' || entry.file.length === 0) { problems.push('entry without file'); continue; }
    if (entry.file.includes('/') || entry.file.includes('\\') || entry.file.startsWith('.')) problems.push(`${where}: must be a bare file name`);
    if (FORBIDDEN_PATH.test(entry.file)) problems.push(`${where}: refused held-out name`);
    if (seen.has(entry.file.toLowerCase())) problems.push(`${where}: duplicate`);
    seen.add(entry.file.toLowerCase());
    if (!COMPAT_CATEGORIES.includes(entry.category)) problems.push(`${where}: unknown category`);
    if (!entry.tool) problems.push(`${where}: tool missing`);
    const expected = entry.expected as CompatEntry['expected'] | undefined;
    if (!expected) { problems.push(`${where}: expected missing`); continue; }
    if (expected.outcome !== undefined && !COMPAT_OUTCOMES.includes(expected.outcome)) { problems.push(`${where}: unknown outcome`); continue; }
    if (isRefusal(expected)) {
      if (typeof expected.why !== 'string' || expected.why.length === 0) problems.push(`${where}: refusal without why`);
      if ('samples' in expected) problems.push(`${where}: refusal must not list samples`);
      continue;
    }
    const e = expected;
    if (!(Number.isInteger(e.width) && e.width > 0 && Number.isInteger(e.height) && e.height > 0)) problems.push(`${where}: bad dimensions`);
    if (!(e.maxDeltaE > 0 && e.maxDeltaE <= 10)) problems.push(`${where}: maxDeltaE out of range`);
    if (!(e.maxAlphaDelta >= 0 && e.maxAlphaDelta <= 64)) problems.push(`${where}: maxAlphaDelta out of range`);
    if (!Array.isArray(e.samples) || e.samples.length === 0) { problems.push(`${where}: no samples`); continue; }
    let translucent = false;
    for (const s of e.samples) {
      if (!(s.x >= 0 && s.x < e.width && s.y >= 0 && s.y < e.height)) problems.push(`${where}: sample ${s.id} outside image`);
      if (!Array.isArray(s.rgba) || s.rgba.length !== 4 || s.rgba.some((v: number) => !(v >= 0 && v <= 255))) problems.push(`${where}: sample ${s.id} rgba invalid`);
      else if (s.rgba[3] < 254.5) translucent = true;
    }
    if (translucent !== e.hasAlpha) problems.push(`${where}: hasAlpha disagrees with samples`);
    if (e.minLayers !== undefined && !(Number.isInteger(e.minLayers) && e.minLayers >= 1)) problems.push(`${where}: bad minLayers`);
    if (e.sampleRadius !== undefined && !(Number.isInteger(e.sampleRadius) && e.sampleRadius >= 0 && e.sampleRadius <= 8)) problems.push(`${where}: bad sampleRadius`);
  }
  return problems;
}

export function refuseHeldOutPath(path: string): void {
  if (FORBIDDEN_PATH.test(path)) throw new Error(`Refused path containing a held-out marker: ${path}`);
}
