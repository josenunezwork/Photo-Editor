/**
 * "Keep each file under N KB" for lossy batch exports: a pure search over quality, then size, around one encoder.
 * Quality is lowered first (down to a floor), and only when the floor still misses does the long edge step down,
 * never below a 1000 px shorter edge, with the quality search run again at each size. A cap that cannot be met
 * returns the smallest file tried, so a photo is never skipped.
 */

/** 1 KB = 1000 bytes: a file under the cap is also under it when a site counts 1024-byte KB. */
export const BATCH_EXPORT_FILE_KB_BYTES = 1000;
export const MIN_BATCH_EXPORT_FILE_KB = 1;
export const MAX_BATCH_EXPORT_FILE_KB = 100_000;
/** Quality is not lowered below this before the size steps start (or the chosen quality, when lower). */
export const FILE_SIZE_QUALITY_FLOOR = 60;
/**
 * Size steps keep the shorter edge at or above this; the same 1000 px marketplace zoom minimum as
 * CATALOGUE_RELEASE_MIN_EDGE in src/lib/automation/generalImage/methodSmallPhoto.ts, which an export need not load.
 */
export const FILE_SIZE_MIN_SHORT_EDGE_PX = 1000;
export const FILE_SIZE_EDGE_STEP = 0.9;
export const FILE_SIZE_MAX_ENCODES = 8;

/** A valid cap in KB, or undefined for anything else (absent, not an integer, out of range). */
export function normalizeBatchExportMaxFileKb(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value)
    && value >= MIN_BATCH_EXPORT_FILE_KB && value <= MAX_BATCH_EXPORT_FILE_KB ? value : undefined;
}

export interface FileSizeAttempt {
  readonly quality: number;
  /** The output long edge in pixels (the side, for a square export). */
  readonly longEdge: number;
}

export interface FileSizePlanInput<T> {
  readonly capBytes: number;
  /** The chosen quality, 10–100; the first encode always uses it at the planned size. */
  readonly quality: number;
  /** The planned output size before any size step. */
  readonly width: number;
  readonly height: number;
  readonly encode: (attempt: FileSizeAttempt) => Promise<{ readonly bytes: number; readonly result: T }>;
}

export interface FileSizePlanResult<T> {
  readonly result: T;
  readonly attempt: FileSizeAttempt;
  readonly bytes: number;
  readonly met: boolean;
  readonly encodes: number;
}

/** The long edges to try after the planned one: 10% steps, the last one clamped to the shorter-edge floor. */
export function fileSizeLongEdgeSteps(width: number, height: number): number[] {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  if (short <= FILE_SIZE_MIN_SHORT_EDGE_PX) return [];
  const minLong = Math.ceil(FILE_SIZE_MIN_SHORT_EDGE_PX * long / short);
  const steps: number[] = [];
  let edge = long;
  for (;;) {
    edge = Math.round(edge * FILE_SIZE_EDGE_STEP);
    if (edge <= minLong) {
      const previous = steps.at(-1) ?? long;
      if (minLong < previous) steps.push(minLong);
      return steps;
    }
    steps.push(edge);
  }
}

export async function planBatchExportFileSize<T>(input: FileSizePlanInput<T>): Promise<FileSizePlanResult<T>> {
  const { capBytes, quality: chosen, encode } = input;
  const floor = Math.min(FILE_SIZE_QUALITY_FLOOR, chosen);
  const edges = [Math.max(input.width, input.height), ...fileSizeLongEdgeSteps(input.width, input.height)];
  let encodes = 0;
  let smallest = null as FileSizePlanResult<T> | null;
  const tryAttempt = async (attempt: FileSizeAttempt) => {
    encodes += 1;
    const { bytes, result } = await encode(attempt);
    const met = bytes <= capBytes;
    const tried: FileSizePlanResult<T> = { result, attempt, bytes, met, encodes };
    if (!smallest || bytes < smallest.bytes) smallest = tried;
    return tried;
  };
  const done = (found: FileSizePlanResult<T>): FileSizePlanResult<T> => ({ ...found, encodes });

  for (const [index, longEdge] of edges.entries()) {
    if (encodes >= FILE_SIZE_MAX_ENCODES) break;
    // `passing` fits at its quality; `failing` is the lowest quality known (or assumed, above the chosen one) to miss.
    let passing = null as FileSizePlanResult<T> | null;
    let failing = chosen + 1;
    if (index === 0) {
      const first = await tryAttempt({ quality: chosen, longEdge });
      if (first.met) return done(first);
      failing = chosen;
    }
    if (floor < failing && encodes < FILE_SIZE_MAX_ENCODES) {
      const atFloor = await tryAttempt({ quality: floor, longEdge });
      if (atFloor.met) passing = atFloor;
    }
    if (!passing) continue;
    while (failing - passing.attempt.quality > 1 && encodes < FILE_SIZE_MAX_ENCODES) {
      const quality = Math.floor((passing.attempt.quality + failing) / 2);
      const probe = await tryAttempt({ quality, longEdge });
      if (probe.met) passing = probe;
      else failing = quality;
    }
    return done(passing);
  }
  // Every run tries at least the chosen quality at the planned size, so `smallest` is set.
  if (!smallest) throw new Error('File size search made no encode.');
  return done(smallest);
}
