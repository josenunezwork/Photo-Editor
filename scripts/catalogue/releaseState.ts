import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchRead, missing } from './batchJournal';
import { atomic } from './storage';

/**
 * The one record of whether a release, flat or recursive, is complete. It says `working` before a run changes anything
 * else and `complete` as the run's very last write, so a stopped run is known by it wherever it stopped.
 */
export const RELEASE_STATE = 'release-state.json';
const SCHEMA = 'catalogue-release-state-v1';

export const markRelease = (out: string, state: 'working' | 'complete') => atomic(out, RELEASE_STATE, { schema: SCHEMA, state });

/** Refuses a release a run has started on and not finished. A folder from before this record has only its report to say so. */
export async function refuseWorkingRelease(out: string): Promise<void> {
  const bytes = await batchRead(join(out, RELEASE_STATE)).catch(error => { if (missing(error)) return null; throw error; });
  if (!bytes) return;
  let value: unknown;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { value = null; }
  // A damaged or newer record proves nothing finished.
  if (isRecord(value) && value.schema === SCHEMA && value.state === 'complete') return;
  throw new Error('This release is not finished: its last run stopped early or is still going. Run the same catalogue:release command again to finish it. Nothing was changed: ' + out);
}
