import { RUN_VERDICTS, type RunPhoto, type RunRecord, type RunTotals } from './types';
import { checkRunPhoto, checkRunRecord, type Checked } from './validate';

export interface ReadRun {
  readonly run: RunRecord;
  /** One entry per photo: the last line for each key. */
  readonly photos: readonly RunPhoto[];
  /** Every photo has its answer. When false, photos are missing, and a line may be from an earlier run. */
  readonly finished: boolean;
}

function parse(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

/**
 * The photos in `photos.ndjson`. Text after the last newline is a line that was still being written, and never counts,
 * even when it happens to be valid JSON.
 */
export function readRunPhotos(text: string): Checked<readonly RunPhoto[]> {
  const photos = new Map<string, RunPhoto>();
  const lines = text.split('\n').slice(0, -1);
  for (const [index, line] of lines.entries()) {
    const photo = checkRunPhoto(parse(line));
    if (!photo.ok) return { ok: false, problem: `photos.ndjson line ${index + 1}: ${photo.problem}` };
    photos.set(photo.value.key, photo.value);
  }
  return { ok: true, value: [...photos.values()] };
}

export function readRunRecord(text: string): Checked<RunRecord> {
  const run = checkRunRecord(parse(text));
  return run.ok ? run : { ok: false, problem: `run.json: ${run.problem}` };
}

export function runTotals(photos: Iterable<Pick<RunPhoto, 'verdict'>>): RunTotals {
  const totals = Object.fromEntries(RUN_VERDICTS.map(verdict => [verdict, 0])) as Record<typeof RUN_VERDICTS[number], number>;
  for (const { verdict } of photos) totals[verdict]++;
  return totals;
}

/** Reads the text of both files together. A finished run whose files disagree is refused, not half read. */
export function readRun(files: { readonly run: string; readonly photos: string }): Checked<ReadRun> {
  const run = readRunRecord(files.run);
  if (!run.ok) return run;
  const photos = readRunPhotos(files.photos);
  if (!photos.ok) return photos;
  const finished = run.value.state === 'finished', totals = runTotals(photos.value);
  if (finished && RUN_VERDICTS.some(verdict => totals[verdict] !== run.value.totals[verdict])) {
    return { ok: false, problem: 'run.json and photos.ndjson do not agree on how many photos there are' };
  }
  if (run.value.kind === 'make') for (const photo of photos.value) if (photo.verdict === 'pass' && !photo.outputs.length) {
    return { ok: false, problem: `${photo.key} passed but has no file` };
  }
  return { ok: true, value: { run: run.value, photos: photos.value, finished } };
}
