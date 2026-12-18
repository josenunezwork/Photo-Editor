/**
 * The spot-check sample. It depends only on the run id and each result's place in the run: no measurement, no
 * signal and no person's action can move a result into or out of it, so the sample's counts stay an honest estimate.
 */
import { sha256Text } from '@/lib/automation/core/digest';
import { RECORD_DIGEST_DOMAINS } from './recordPrimitives';

export const SAMPLE_MIN = 8;
export const SAMPLE_MAX = 25;
export const SAMPLE_SHARE = 0.08;

/** 0 when `ready <= 0`; else `Math.min(ready, SAMPLE_MAX, Math.max(SAMPLE_MIN, Math.ceil(SAMPLE_SHARE * ready)))`. */
export function sampleSize(ready: number): number {
  if (ready <= 0) return 0;
  return Math.min(ready, SAMPLE_MAX, Math.max(SAMPLE_MIN, Math.ceil(SAMPLE_SHARE * ready)));
}

export function sampleRank(jobId: string, ordinal: number): Promise<string> {
  return sha256Text(`${jobId}\n${ordinal}`, { domain: RECORD_DIGEST_DOMAINS.sample });
}

/** `readyOrdinals` sorted by rank ascending; equal ranks by ordinal ascending. */
export async function sampleOrder(jobId: string, readyOrdinals: readonly number[]): Promise<readonly number[]> {
  const ranked = await Promise.all(readyOrdinals.map(async ordinal => ({ ordinal, rank: await sampleRank(jobId, ordinal) })));
  ranked.sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.ordinal - b.ordinal));
  return ranked.map(entry => entry.ordinal);
}

/** The first `sampleSize(readyOrdinals.length)` of `sampleOrder`. */
export async function sampleOf(jobId: string, readyOrdinals: readonly number[]): Promise<readonly number[]> {
  return (await sampleOrder(jobId, readyOrdinals)).slice(0, sampleSize(readyOrdinals.length));
}
