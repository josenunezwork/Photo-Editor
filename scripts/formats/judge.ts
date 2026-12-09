/** Pure verdicts for the formats scoreboard; `score.ts` feeds it what the in-page harness observed. */
import type { CorpusEntry } from './pattern';
import { PATTERN_HEIGHT, PATTERN_WIDTH, samplePoints } from './pattern';

export type FormatFailure =
  | 'rejected'
  | 'decode-error'
  | 'wrong-orientation'
  | 'wrong-size'
  | 'wrong-pixels'
  | 'layers-flattened'
  | 'round-trip';

export interface FormatObservation {
  readonly routed: 'photoshop' | 'image' | 'rejected';
  readonly error?: string;
  readonly width?: number;
  readonly height?: number;
  readonly layers?: number;
  readonly pixels?: Uint8Array;
  readonly roundTrip?: { readonly width: number; readonly height: number; readonly pixels: Uint8Array } | { readonly error: string };
}

export interface FormatVerdict {
  readonly file: string;
  readonly kind: string;
  readonly opened: boolean;
  readonly failure: FormatFailure | null;
  readonly detail: string;
}

/** Mean absolute RGB error over the four quadrant centres, or Infinity when the size is not the pattern's. */
export function patternError(width: number, height: number, pixels: Uint8Array): number {
  if (width !== PATTERN_WIDTH || height !== PATTERN_HEIGHT || pixels.length < width * height * 4) return Infinity;
  let total = 0;
  let count = 0;
  for (const { x, y, expected } of samplePoints()) {
    const i = (y * width + x) * 4;
    for (let c = 0; c < 3; c += 1) { total += Math.abs(pixels[i + c]! - expected[c]!); count += 1; }
  }
  return total / count;
}

export function judgeFormat(entry: CorpusEntry, seen: FormatObservation): FormatVerdict {
  const base = { file: entry.file, kind: entry.kind };
  if (seen.routed === 'rejected') return { ...base, opened: false, failure: 'rejected', detail: 'the open path does not accept this file' };
  if (seen.error !== undefined || seen.width === undefined || seen.height === undefined) {
    return { ...base, opened: false, failure: 'decode-error', detail: seen.error ?? 'no image' };
  }
  const size = `${String(seen.width)}x${String(seen.height)}`;
  if (seen.width === PATTERN_HEIGHT && seen.height === PATTERN_WIDTH) return { ...base, opened: true, failure: 'wrong-orientation', detail: `opened ${size}, the stored orientation` };
  if (seen.width !== PATTERN_WIDTH || seen.height !== PATTERN_HEIGHT) return { ...base, opened: true, failure: 'wrong-size', detail: `opened ${size}` };
  const error = seen.pixels ? patternError(seen.width, seen.height, seen.pixels) : Infinity;
  if (!(error <= entry.tolerance)) return { ...base, opened: true, failure: 'wrong-pixels', detail: `mean error ${error.toFixed(1)} > ${String(entry.tolerance)}` };
  if (entry.layers !== undefined && seen.layers !== entry.layers) {
    return { ...base, opened: true, failure: 'layers-flattened', detail: `${String(seen.layers ?? 0)} layers, expected ${String(entry.layers)}` };
  }
  if (seen.roundTrip) {
    if ('error' in seen.roundTrip) return { ...base, opened: true, failure: 'round-trip', detail: seen.roundTrip.error };
    const again = patternError(seen.roundTrip.width, seen.roundTrip.height, seen.roundTrip.pixels);
    if (!(again <= entry.tolerance)) return { ...base, opened: true, failure: 'round-trip', detail: `PNG re-open error ${again.toFixed(1)}` };
  }
  return { ...base, opened: true, failure: null, detail: `error ${error.toFixed(1)}${seen.layers !== undefined ? `, ${String(seen.layers)} layers` : ''}` };
}

export function formatScoreLine(verdicts: readonly FormatVerdict[]): string {
  const passed = verdicts.filter(v => v.failure === null).length;
  return `SCORE ${String(passed)}/${String(verdicts.length)}`;
}
