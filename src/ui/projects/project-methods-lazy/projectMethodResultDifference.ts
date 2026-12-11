import {
  measureCatalogueSetRow,
  summarizeCatalogueSetMetrics,
  type CatalogueSetMetric,
  type CatalogueSetMetricFlag,
  type CatalogueSetRowMetrics,
} from '@/lib/automation/generalImage/catalogueSetSummary';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

/**
 * "Most Different First" for the Storefront Grid: each finished result is measured the way the catalogue CLI measures
 * a released set (backdrop, margins, ground line, shadow), and a row is "different" only when the set summary flags it.
 * No thresholds of its own. View state only: nothing here touches History, row state or what Keep All Ready keeps.
 */

/** The set measure's thresholds are tuned for rasters of about 512 px on the long edge. */
export const RESULT_MEASURE_LONG_EDGE = 512;
/** Rows a section needs before it can be ranked; the summary flags nothing below this. */
export const RESULT_DIFFERENCE_MIN_ROWS = 3;

export interface ResultPixels {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array | Uint8ClampedArray;
}

/** Area-average copy no larger than `RESULT_MEASURE_LONG_EDGE` on its long edge; smaller rasters pass through. */
export function scaleForMeasure(pixels: ResultPixels): { width: number; height: number; data: Uint8Array } {
  const { width, height, rgba } = pixels;
  const long = Math.max(width, height);
  if (long <= RESULT_MEASURE_LONG_EDGE) return { width, height, data: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength) };
  const scale = long / RESULT_MEASURE_LONG_EDGE;
  const w = Math.max(1, Math.round(width / scale));
  const h = Math.max(1, Math.round(height / scale));
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * height / h);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * width / w);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / w));
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sy = y0; sy < y1; sy++) {
        let p = (sy * width + x0) * 4;
        for (let sx = x0; sx < x1; sx++, p += 4) { r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; a += rgba[p + 3]!; }
      }
      const n = (y1 - y0) * (x1 - x0);
      const q = (y * w + x) * 4;
      data[q] = Math.round(r / n); data[q + 1] = Math.round(g / n); data[q + 2] = Math.round(b / n); data[q + 3] = Math.round(a / n);
    }
  }
  return { width: w, height: h, data };
}

/** Share of frame-edge pixels that are transparent; a cut-out result has no backdrop to compare. */
function transparentBorderShare({ width, height, data }: { width: number; height: number; data: Uint8Array }): number {
  let clear = 0;
  let total = 0;
  const at = (x: number, y: number) => { total++; if (data[(y * width + x) * 4 + 3]! < 16) clear++; };
  for (let x = 0; x < width; x++) { at(x, 0); if (height > 1) at(x, height - 1); }
  for (let y = 1; y < height - 1; y++) { at(0, y); if (width > 1) at(width - 1, y); }
  return total ? clear / total : 1;
}

/**
 * Measures one result on a ~512 px copy (never keep the copy). Null when the result cannot be compared: a transparent
 * frame, a backdrop that is not a plain sweep, or no product found.
 */
export function measureResult(id: string, pixels: ResultPixels): CatalogueSetRowMetrics | null {
  if (pixels.width < 1 || pixels.height < 1 || pixels.rgba.length < pixels.width * pixels.height * 4) return null;
  const raster = scaleForMeasure(pixels);
  if (transparentBorderShare(raster) > 0.5) return null;
  const row = measureCatalogueSetRow({ photoId: id, raster });
  return row.backdropPlain && row.subjectBox ? row : null;
}

/** One row for the measure worker; `rgba` arrives transferred. */
export interface ResultMeasureTask {
  readonly id: number;
  readonly rowId: string;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}
export interface ResultMeasureReply {
  readonly id: number;
  readonly metrics: CatalogueSetRowMetrics | null;
}

/** The worker's whole job: the same `measureResult` the page runs, with the same "a throw is not comparable". */
export function measureResultTask(task: ResultMeasureTask): ResultMeasureReply {
  try { return { id: task.id, metrics: measureResult(task.rowId, task) }; } catch { return { id: task.id, metrics: null }; }
}

export interface ResultMeasureClient {
  /** Rejects once the worker has failed; the caller then measures on the page. Takes ownership of `pixels`. */
  measure(rowId: string, pixels: ResultPixels): Promise<CatalogueSetRowMetrics | null>;
  readonly failed: boolean;
  /** Rows the worker answered. */
  readonly measured: number;
  dispose(): void;
}

/**
 * Most Different First's measure off the main thread: one worker for the review's life. Null when no worker can be
 * made; a worker that fails later rejects every pending and future request, and the page measures in its place.
 */
export function startResultMeasureWorker(create: () => Worker): ResultMeasureClient | null {
  let worker: Worker;
  try { worker = create(); } catch { return null; }
  const pending = new Map<number, { resolve: (metrics: CatalogueSetRowMetrics | null) => void; reject: (error: Error) => void }>();
  let failure = null as Error | null;
  let nextId = 0;
  let measured = 0;
  const fail = (error: Error) => {
    failure ??= error;
    for (const request of pending.values()) request.reject(failure);
    pending.clear();
    worker.terminate();
  };
  worker.onerror = event => { event.preventDefault(); fail(new Error('Result measure worker failed.')); };
  worker.onmessageerror = () => fail(new Error('Result measure worker returned unreadable data.'));
  worker.onmessage = (event: MessageEvent<ResultMeasureReply>) => {
    const request = pending.get(event.data.id);
    if (!request) return;
    pending.delete(event.data.id);
    measured++;
    request.resolve(event.data.metrics);
  };
  return {
    measure(rowId, { width, height, rgba }) {
      if (failure) return Promise.reject(failure);
      // Transfer the caller's buffer when the view is all of it; otherwise transfer a copy of just the view.
      const owned = rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength && rgba.buffer instanceof ArrayBuffer
        ? new Uint8Array(rgba.buffer) : new Uint8Array(rgba);
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          worker.postMessage({ id, rowId, width, height, rgba: owned } satisfies ResultMeasureTask, [owned.buffer as ArrayBuffer]);
        } catch (error) {
          fail(error instanceof Error ? error : new Error('Result measure worker refused the row.'));
        }
      });
    },
    get failed() { return !!failure; },
    get measured() { return measured; },
    dispose() { fail(new Error('Result measure worker closed.')); },
  };
}

export type ResultDifferenceReason =
  | { readonly kind: 'backdrop'; readonly direction: 'darker' | 'lighter' | 'tinted' | 'greyer' }
  | { readonly kind: 'horizontal-margin'; readonly direction: 'left' | 'right' | 'smaller' | 'larger' }
  | { readonly kind: 'vertical-margin'; readonly direction: 'higher' | 'lower' | 'smaller' | 'larger' }
  | { readonly kind: 'ground-line'; readonly direction: 'higher' | 'lower' }
  | { readonly kind: 'shadow-style'; readonly direction: 'missing' | 'different' }
  | { readonly kind: 'shadow-strength'; readonly direction: 'heavier' | 'lighter' }
  | { readonly kind: 'shadow-direction' }
  | { readonly kind: 'shadow-softness'; readonly direction: 'softer' | 'harder' };

/** Tie order: a ground line and its bottom margin move together, and the ground line says it better. */
const METRIC_PRIORITY: readonly CatalogueSetMetric[] = [
  'backdrop-de00', 'groundline-y', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom',
  'shadow-style', 'shadow-opacity', 'shadow-direction', 'shadow-softness',
];

const angleDiff = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/** How far past its limit a flag sits, as a share of the limit. A categorical flag (limit 0) scores 1. */
export function flagExcess(flag: CatalogueSetMetricFlag): number {
  if (flag.limit <= 0) return 1;
  const distance = flag.metric === 'backdrop-de00' ? flag.value
    : flag.metric === 'shadow-direction' ? angleDiff(flag.value, flag.median)
      : Math.abs(flag.value - flag.median);
  return (distance - flag.limit) / flag.limit;
}

function sortFlags(flags: readonly CatalogueSetMetricFlag[]): CatalogueSetMetricFlag[] {
  // Scores within rounding of each other are a tie (a ground line and its bottom margin are the same pixels).
  const byScore = (a: CatalogueSetMetricFlag, b: CatalogueSetMetricFlag) => { const d = flagExcess(b) - flagExcess(a); return Math.abs(d) < 1e-3 ? 0 : d; };
  return [...flags].sort((a, b) => byScore(a, b) || METRIC_PRIORITY.indexOf(a.metric) - METRIC_PRIORITY.indexOf(b.metric));
}

/**
 * The top flag as one plain reason, with a direction where the metric has one. `row` and `setLab` give the backdrop
 * its direction and the shadow style its kind; without them those fall back to the most common reading.
 */
export function largestDifference(
  flags: readonly CatalogueSetMetricFlag[],
  row?: CatalogueSetRowMetrics | null,
  setLab?: readonly [number, number, number],
): ResultDifferenceReason | null {
  const sorted = sortFlags(flags);
  const top = sorted[0];
  if (!top) return null;
  const above = top.value > top.median;
  const flagged = (metric: CatalogueSetMetric) => sorted.find(flag => flag.metric === metric);
  const opposite = (metric: CatalogueSetMetric): 'smaller' | 'larger' | null => {
    const other = flagged(metric);
    // Both sides wider or both narrower: the product changed size, not place.
    if (!other || (other.value > other.median) !== above) return null;
    return above ? 'smaller' : 'larger';
  };
  switch (top.metric) {
    case 'backdrop-de00': {
      if (!row || !setLab) return { kind: 'backdrop', direction: 'greyer' };
      const [l, a, b] = row.backdropLab;
      const dL = l - setLab[0];
      const dC = Math.hypot(a, b) - Math.hypot(setLab[1], setLab[2]);
      return { kind: 'backdrop', direction: Math.abs(dL) >= Math.abs(dC) ? dL < 0 ? 'darker' : 'lighter' : dC > 0 ? 'tinted' : 'greyer' };
    }
    case 'margin-left': return { kind: 'horizontal-margin', direction: opposite('margin-right') ?? (above ? 'right' : 'left') };
    case 'margin-right': return { kind: 'horizontal-margin', direction: opposite('margin-left') ?? (above ? 'left' : 'right') };
    case 'margin-top': return { kind: 'vertical-margin', direction: opposite('margin-bottom') ?? (above ? 'lower' : 'higher') };
    case 'margin-bottom': return { kind: 'vertical-margin', direction: opposite('margin-top') ?? (above ? 'higher' : 'lower') };
    case 'groundline-y': return { kind: 'ground-line', direction: above ? 'lower' : 'higher' };
    case 'shadow-style': return { kind: 'shadow-style', direction: row?.shadow.style === 'none' ? 'missing' : 'different' };
    case 'shadow-opacity': return { kind: 'shadow-strength', direction: above ? 'heavier' : 'lighter' };
    case 'shadow-direction': return { kind: 'shadow-direction' };
    case 'shadow-softness': return { kind: 'shadow-softness', direction: above ? 'softer' : 'harder' };
  }
}

/** The tile line for a reason. */
export function differenceLine(reason: ResultDifferenceReason): string {
  const key = 'direction' in reason ? `${reason.kind}:${reason.direction}` : reason.kind;
  return REVIEW_COPY.differenceReason[key as keyof typeof REVIEW_COPY.differenceReason];
}

export interface RankedResult {
  readonly flags: readonly CatalogueSetMetricFlag[];
  readonly score: number;
  readonly reason: ResultDifferenceReason | null;
}

export interface ResultRanking<K> {
  /** False when fewer than `RESULT_DIFFERENCE_MIN_ROWS` rows could be compared; the order is then unchanged. */
  readonly ranked: boolean;
  /** Flagged rows by score, then every other row in its given order. */
  readonly order: readonly K[];
  readonly results: ReadonlyMap<K, RankedResult>;
  readonly measured: number;
  readonly comparable: number;
  readonly unreadable: number;
  readonly flagged: number;
}

/**
 * Ranks rows in their given order. `metrics` is undefined for a row not yet measured and null for one that cannot be
 * compared; neither is passed to the summary or ever flagged.
 */
export function rankResults<K>(rows: readonly { readonly key: K; readonly metrics: CatalogueSetRowMetrics | null | undefined }[]): ResultRanking<K> {
  const comparable = rows.filter((row): row is { key: K; metrics: CatalogueSetRowMetrics } => !!row.metrics);
  const measured = rows.filter(row => row.metrics !== undefined).length;
  const base = { measured, comparable: comparable.length, unreadable: measured - comparable.length };
  if (comparable.length < RESULT_DIFFERENCE_MIN_ROWS) {
    return { ...base, ranked: false, order: rows.map(row => row.key), results: new Map(), flagged: 0 };
  }
  const summary = summarizeCatalogueSetMetrics(comparable.map(row => row.metrics));
  const results = new Map<K, RankedResult>();
  comparable.forEach((row, index) => {
    const flags = summary.rows[index]!.flags;
    if (!flags.length) return;
    const top = sortFlags(flags)[0]!;
    results.set(row.key, { flags, score: flagExcess(top), reason: largestDifference(flags, row.metrics, summary.backdrop.labMedian) });
  });
  const position = new Map(rows.map((row, index) => [row.key, index] as const));
  const flaggedKeys = [...results.keys()].sort((a, b) => results.get(b)!.score - results.get(a)!.score || position.get(a)! - position.get(b)!);
  return {
    ...base,
    ranked: true,
    order: [...flaggedKeys, ...rows.flatMap(row => results.has(row.key) ? [] : [row.key])],
    results,
    flagged: results.size,
  };
}

/**
 * One row measured against a pinned reference instead of the set: the set summary runs on the row beside three copies
 * of the reference, so every median (and the shadow consensus) is the reference's own value and each limit falls to
 * the summary's physical floor. Null when nothing differs.
 */
export function compareWithReference(row: CatalogueSetRowMetrics, reference: CatalogueSetRowMetrics): RankedResult | null {
  const summary = summarizeCatalogueSetMetrics([row, reference, reference, reference]);
  const flags = summary.rows[0]!.flags;
  if (!flags.length) return null;
  return { flags, score: flagExcess(sortFlags(flags)[0]!), reason: largestDifference(flags, row, reference.backdropLab) };
}

/**
 * `rankResults` with a pinned reference as the centre. Falls back to `rankResults` (and says so with
 * `reference: false`) when the reference is not in `rows` or cannot be compared. The reference itself is never flagged.
 */
export function rankResultsAgainst<K>(
  rows: readonly { readonly key: K; readonly metrics: CatalogueSetRowMetrics | null | undefined }[],
  referenceKey: K,
): ResultRanking<K> & { readonly reference: boolean } {
  const reference = rows.find(row => row.key === referenceKey)?.metrics;
  const comparable = rows.filter(row => !!row.metrics).length;
  if (!reference || comparable < RESULT_DIFFERENCE_MIN_ROWS) return { ...rankResults(rows), reference: false };
  const measured = rows.filter(row => row.metrics !== undefined).length;
  const results = new Map<K, RankedResult>();
  for (const row of rows) {
    if (row.key === referenceKey || !row.metrics) continue;
    const ranked = compareWithReference(row.metrics, reference);
    if (ranked) results.set(row.key, ranked);
  }
  const position = new Map(rows.map((row, index) => [row.key, index] as const));
  const flaggedKeys = [...results.keys()].sort((a, b) => results.get(b)!.score - results.get(a)!.score || position.get(a)! - position.get(b)!);
  return {
    measured, comparable, unreadable: measured - comparable, ranked: true, reference: true,
    order: [...flaggedKeys, ...rows.flatMap(row => results.has(row.key) ? [] : [row.key])],
    results, flagged: results.size,
  };
}

/** The line for a reason measured against the pinned reference. */
export function referenceDifferenceLine(reason: ResultDifferenceReason): string {
  const key = 'direction' in reason ? `${reason.kind}:${reason.direction}` : reason.kind;
  return REVIEW_COPY.referenceDifferenceReason[key as keyof typeof REVIEW_COPY.referenceDifferenceReason];
}

type MetricsKey = Pick<ProjectMethodResultRow, 'ordinal' | 'documentRefId' | 'candidateDigest'>;

/**
 * Numbers only, keyed like `ProjectMethodComparisonCache`, so a Fix or re-run (a new candidate digest) is measured
 * again and the entries survive the pixel cache's eviction. A row without a digest has no key and is never measured.
 */
export class ProjectMethodResultMetrics {
  private readonly entries = new Map<string, CatalogueSetRowMetrics | null>();
  /** Rows sent to the measure worker by `fillVisible` and not answered yet. */
  private readonly pending = new Set<string>();

  static key(row: MetricsKey): string | null {
    return row.candidateDigest ? JSON.stringify([row.ordinal, row.documentRefId, row.candidateDigest]) : null;
  }

  /** Undefined until measured; null once measured and not comparable. */
  get(row: MetricsKey): CatalogueSetRowMetrics | null | undefined {
    const key = ProjectMethodResultMetrics.key(row);
    return key ? this.entries.get(key) : null;
  }

  needs(row: MetricsKey): boolean {
    const key = ProjectMethodResultMetrics.key(row);
    return !!key && !this.entries.has(key) && !this.pending.has(key);
  }

  /** Stores metrics measured elsewhere (the measure worker); returns false when the row already had an entry. */
  record(row: MetricsKey, metrics: CatalogueSetRowMetrics | null): boolean {
    const key = ProjectMethodResultMetrics.key(row);
    if (!key || this.entries.has(key)) return false;
    this.entries.set(key, metrics);
    return true;
  }

  /** Measures and stores; returns false when the row already had an entry. `null` pixels record "could not be read". */
  fill(row: MetricsKey, pixels: ResultPixels | null): boolean {
    const key = ProjectMethodResultMetrics.key(row);
    if (!key || this.entries.has(key)) return false;
    let metrics = null as CatalogueSetRowMetrics | null;
    if (pixels) {
      try { metrics = measureResult(row.documentRefId, pixels); } catch { metrics = null; }
    }
    this.entries.set(key, metrics);
    return true;
  }

  /**
   * The visible-row measure: a copy of `pixels` goes to `client`, since the tile keeps its own buffer. Measured here
   * (`fill`) when there is no client or no pixels, or once the client fails. True or a promise of true when a new
   * entry is stored; false when the row already had one or is in flight.
   */
  fillVisible(row: MetricsKey, pixels: ResultPixels | null, client: ResultMeasureClient | null): boolean | Promise<boolean> {
    const key = ProjectMethodResultMetrics.key(row);
    if (!key || this.entries.has(key) || this.pending.has(key)) return false;
    if (!client || !pixels) return this.fill(row, pixels);
    this.pending.add(key);
    return client.measure(row.documentRefId, { width: pixels.width, height: pixels.height, rgba: pixels.rgba.slice() }).then(
      metrics => { this.pending.delete(key); return this.record(row, metrics); },
      () => { this.pending.delete(key); return this.fill(row, pixels); },
    );
  }
}
