import { join, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import type { RunVerdict } from '@/lib/run/contract';
import { GO_ON, LiveRun, readRunIn } from '../run/live';
import { REPLACED } from '../run/replaced';
import { batchJson, batchRead, missing, withBatchJournal, type BatchJournal } from './batchJournal';
import { BatchStoppedError } from './batchSupervisor';
import { emptyTallyWithHeld, tallyAlreadyDone, tallyFailed, tallyFinished, tallyText, type BatchTally } from './batchTally';
import type { TriagePhoto } from './batchTriage';
import { CatalogueUsageError } from './spec';
import { withdrawRemovedPhotos } from './withdrawPictures';

const SETTINGS_FILE = 'batch-settings.json';
const SETTINGS_SCHEMA = 'batch-settings-v1';

export type BatchSettings = Readonly<Record<string, string | number | boolean | null>>;

export interface BatchContinueOptions {
  readonly resume?: boolean;
  readonly fresh?: boolean;
  readonly log?: (line: string) => void;
}

const shown = (value: BatchSettings[string]): string => value === null ? 'not set' : value === true ? 'on' : value === false ? 'off' : String(value);

function differences(saved: Readonly<Record<string, unknown>>, now: BatchSettings): string[] {
  return Object.entries(now).flatMap(([name, value]) => {
    if (!Object.hasOwn(saved, name) || saved[name] === value) return [];
    return [name.endsWith(' contents') ? name + ' changed' : `${name} was ${shown(saved[name] as BatchSettings[string])}, now ${shown(value)}`];
  });
}

async function savedSettings(root: string): Promise<Record<string, unknown> | null> {
  const bytes = await batchRead(join(root, SETTINGS_FILE)).catch(error => { if (!missing(error)) throw error; });
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    return isRecord(value) && value.schema === SETTINGS_SCHEMA && isRecord(value.settings) ? value.settings : null;
  } catch { return null; }
}

export class BatchRun {
  private readonly photos = new Map<string, { reused: boolean; retries: number; failed: string | null }>();
  private judged: ReadonlyMap<string, TriagePhoto> = new Map();

  constructor(readonly fresh: boolean, private readonly answered: (photo: string) => void = () => {}) {}

  record(photo: string, outcome: { reused: boolean; retries: number; failed: string | null }): void {
    this.photos.set(photo, outcome);
    this.answered(photo);
  }

  judge(photos: readonly TriagePhoto[]): void {
    this.judged = new Map(photos.map(photo => [photo.photo, photo]));
  }

  tally(verdicts?: ReadonlyMap<string, RunVerdict>): BatchTally {
    const tally = emptyTallyWithHeld();
    for (const [photo, { reused, retries, failed }] of [...this.photos].sort(([a], [b]) => a < b ? -1 : 1)) {
      const judged = this.judged.get(photo);
      const held = verdicts ? verdicts.get(photo) === 'held' : judged?.status === 'abstained';
      const needs = held ? 'held' : judged !== undefined && judged.status !== 'completed';
      if (failed !== null || judged?.status === 'failed') tallyFailed(tally, photo, failed ?? judged!.reasons.join('; '));
      else if (reused) tallyAlreadyDone(tally, needs);
      else tallyFinished(tally, photo, retries, needs);
    }
    return tally;
  }
}

export async function withContinuedBatch<T, R>(
  root: string, binding: { readonly stage: string; readonly input: string }, settings: BatchSettings, options: BatchContinueOptions,
  work: (journal: BatchJournal<T>, run: BatchRun) => Promise<R>,
): Promise<R> {
  const log = options.log ?? ((line: string) => console.error(line));
  return withBatchJournal<T, R>(root, binding, true, async journal => {
    const finishedEarlier = [...journal.rows()].filter(row => row.status !== 'failed').map(row => row.key), holdsPhotos = finishedEarlier.length > 0;
    const saved = await savedSettings(root);
    const changed = saved ? differences(saved, settings) : [];
    if (holdsPhotos && changed.length && !options.resume && !options.fresh) {
      throw new CatalogueUsageError(`--out holds photos made with different settings (${changed.join('; ')}). Use --resume to continue with `
        + 'the new settings (photos they change are made again), --fresh to make every photo again, or another --out.');
    }
    await batchJson(root, SETTINGS_FILE, { schema: SETTINGS_SCHEMA, settings });
    const live = new LiveRun(log);
    if (options.fresh) await live.goesOn(holdsPhotos ? GO_ON.startOver : GO_ON.withoutFresh);
    live.finishedEarlier(finishedEarlier);
    if (holdsPhotos && !options.fresh) log('Continuing the run in --out: finished photos are kept. Use --fresh to make every photo again.');
    const run = new BatchRun(options.fresh ?? false, photo => live.answered(photo));
    const modelHere = !['none', undefined].includes(settings['--sam'] as string | undefined);
    journal.stopping = {
      beforePhoto: () => live.signal.throwIfAborted(),
      afterPhoto: failed => { if (failed || modelHere) live.signal.throwIfAborted(); },
    };
    const report = async (finished: boolean) => {
      const record = await readRunIn(root).catch(() => null);
      const tally = run.tally(finished && record ? new Map(record.photos.map(({ key, verdict }) => [key.split('/').join(sep), verdict])) : undefined);
      if (holdsPhotos && !saved && !options.fresh) {
        const made = tally.done + tally.retriedAndDone.length + tally.failed.length;
        log(`--out had no record of its settings, so each finished photo was checked by itself: ${tally.alreadyDone} kept, ${made} made again or new.`);
      }
      log(tallyText(tally, finished ? undefined : live.progress));
    };
    try {
      await live.open(root);
      // Must run before work, never after: preserves outputs from this run and frees case-insensitive rename targets on macOS (e.g. Blue_Mug.png vs blue_mug.png).
      const withdrawn = await withdrawRemovedPhotos(root, binding.input, journal);
      if (withdrawn) log(`Pictures whose photo is no longer in the photo folder: ${withdrawn}, moved to ${REPLACED}/ in --out.`);
      const result = await work(journal, run);
      await live.end();
      await report(true);
      return result;
    } catch (error) {
      const reason = live.reason(error);
      await live.end(reason);
      if (reason instanceof BatchStoppedError) await report(false);
      throw reason;
    }
  });
}
