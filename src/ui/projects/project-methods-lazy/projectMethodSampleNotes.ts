import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

/**
 * The one check reason most shown photos share, so Choose Samples can say it once above the grid instead of on every
 * tile. `reasons` holds one entry per shown tile (null when that tile needs no check). Mixed or rare reasons stay on
 * their tiles.
 */
export function sharedSampleReason(reasons: readonly (string | null)[]): { readonly reason: string; readonly count: number } | null {
  const counts = new Map<string, number>();
  for (const reason of reasons) if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  let best: { reason: string; count: number } | null = null;
  for (const [reason, count] of counts) if (!best || count > best.count) best = { reason, count };
  return best && best.count >= 3 && best.count * 2 > reasons.length ? best : null;
}

/** The Choose Samples footer: how many are chosen and what is still needed to continue, nothing per photo. */
export function sampleReadinessText(count: number, canTry: boolean | undefined, tooFewPassed: number | null): string {
  if (count > 5) return `${COPY.sampleCount(count)} ${COPY.sampleMaximum}`;
  if (tooFewPassed !== null) return `${COPY.sampleChosenOfMinimum(count)} ${COPY.sampleTooFewPassed(tooFewPassed)}`;
  if (count < 3) return COPY.sampleChosenOfMinimum(count);
  return canTry === false ? `${COPY.sampleCount(count)} ${COPY.sampleMinimum}` : COPY.sampleCount(count);
}
