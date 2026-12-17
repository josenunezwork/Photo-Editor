/** One reading of how far an export had got, taken when its processed count rose. */
export interface ExportPaceSample {
  readonly at: number;
  readonly processed: number;
}

export interface ExportPace {
  /** Photos finished per minute over the recent window. */
  readonly perMinute: number;
  /** Seconds until every photo is processed at that rate; never negative. */
  readonly secondsLeft: number;
}

/** No estimate until this many photos and this much time have passed since the export started. */
export const EXPORT_PACE_MIN_PHOTOS = 3;
export const EXPORT_PACE_MIN_MS = 5_000;
/** The rate is taken over about the last this-many photos, so one slow file moves it a little. */
export const EXPORT_PACE_WINDOW = 20;

/**
 * Adds a sample when `processed` rose. Keeps the first sample (the export's start, for the floor)
 * and enough recent ones to cover the window.
 */
export function addExportPaceSample(samples: readonly ExportPaceSample[], at: number, processed: number): ExportPaceSample[] {
  if (!Number.isFinite(at) || !Number.isFinite(processed)) return samples.slice();
  const last = samples.at(-1);
  if (last && (processed <= last.processed || at < last.at)) return samples.slice();
  const next = [...samples, { at, processed }];
  const first = next[0]!;
  const floor = processed - EXPORT_PACE_WINDOW;
  // Drop samples older than the window, but always keep the start and the newest sample at or below the floor.
  let cut = 1;
  while (cut < next.length - 1 && next[cut + 1]!.processed <= floor) cut++;
  return cut > 1 ? [first, ...next.slice(cut)] : next;
}

/** Pace from the samples, or null before the floor or when the readings make no sense. */
export function exportPace(samples: readonly ExportPaceSample[], total: number): ExportPace | null {
  const first = samples[0];
  const latest = samples.at(-1);
  if (!first || !latest || latest === first) return null;
  if (latest.processed - first.processed < EXPORT_PACE_MIN_PHOTOS || latest.at - first.at < EXPORT_PACE_MIN_MS) return null;
  const floor = latest.processed - EXPORT_PACE_WINDOW;
  // The earliest sample still inside the window; the start when fewer photos than the window are done.
  let base = first;
  for (let index = samples.length - 2; index >= 0; index--) {
    const sample = samples[index]!;
    base = sample;
    if (sample.processed <= floor) break;
  }
  const photos = latest.processed - base.processed;
  const elapsed = latest.at - base.at;
  if (photos <= 0 || elapsed <= 0) return null;
  const perMs = photos / elapsed;
  if (!Number.isFinite(perMs) || perMs <= 0) return null;
  const remaining = Math.max(0, total - latest.processed);
  const secondsLeft = remaining / perMs / 1000;
  if (!Number.isFinite(secondsLeft)) return null;
  return { perMinute: perMs * 60_000, secondsLeft };
}

/** The last stretch of an export: every photo is handled and the ZIP or the folder's list is still being saved. */
export type ExportFinishing = { readonly finishing: 'zip' | 'folder' };

export function isExportFinishing(value: unknown): value is ExportFinishing {
  const kind = (value as { finishing?: unknown } | null | undefined)?.finishing;
  return kind === 'zip' || kind === 'folder';
}
