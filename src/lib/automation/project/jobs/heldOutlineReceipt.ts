import type { LocalMethodCapabilityVerdictRecord, LocalMethodFailedCapability } from '@/lib/automation/generalImage/methodLocalRunner';

/** What a held photo's receipt says about its outline: whether a click or a shown outline may answer it. Read on demand only. */
const POINT_CUTOUT_FAILURES = new Set([
  'more-than-one-product', 'not-separated', 'low-contrast', 'matte-confidence-unavailable', 'matte-confidence-too-low',
  'edge-disagreement', 'model-unsure', 'split-subject', 'contradicts-classical-mask',
  'implausible-subject-size', 'admitted-matte-required', 'subject-evidence-unavailable', 'subject-prompt-not-found',
]);
const POINT_CUTOUT_DETAILS = new Set(['local-object-model-unavailable']);
/**
 * The person-or-pet flag can be wrong on a product. The person's click on the product overrides it, as Ask's
 * "Choose the Product" does; the click cut still refuses a face it finds itself. Offering the click stays limited to
 * plain backdrops (see `canRetryNeedCheckCutout`).
 */
const PERSON_FLAG = 'person-or-animal';

/** A point can disambiguate a product outline. Other holds require their own review action. */
export function isMethodPointCutoutFailure(failures: readonly string[]): boolean {
  if (failures.length !== 1) return false;
  const [reason, ...details] = failures[0]!.split('; ');
  return (POINT_CUTOUT_FAILURES.has(reason!) || reason === PERSON_FLAG)
    && details.every(token => POINT_CUTOUT_FAILURES.has(token) || POINT_CUTOUT_DETAILS.has(token) || token === PERSON_FLAG);
}

/** Whether a held failure carries the person-or-pet flag, which a point may override only on a plain backdrop. */
export function isMethodPersonFlagFailure(failures: readonly string[]): boolean {
  return failures.some(failure => failure.split('; ').includes(PERSON_FLAG));
}

/** Holds about where the product ends, beyond those a click may answer; a person who draws the outline answers them. */
const SHOWN_OUTLINE_FAILURES = new Set([PERSON_FLAG, 'local-object-model-unavailable', 'no-subject', 'empty-subject', 'detached-ink-islands',
  'incomplete-pair', 'cropped-at-source-frame', 'background-residual', 'mask-sanity-failed', 'words-and-pictures', 'outline-ragged', 'part-torn']);

/** Whether every reason of a hold is about the outline. Marks, print, size and color are other questions. */
export function isMethodOutlineFailure(failures: readonly string[]): boolean {
  return failures.length > 0 && failures.every(failure => failure.split('; ').every(token => {
    const reason = token.replace(/^supplied-matte: /, '').split(':')[0]!;
    return POINT_CUTOUT_FAILURES.has(reason) || SHOWN_OUTLINE_FAILURES.has(reason) || reason.startsWith('mask covers');
  }));
}

/** The pixels a hold was about, when nothing but `answers` stands in its way. */
function heldPixels(receipt: string | undefined, answers: (failures: readonly string[]) => boolean): string | null {
  if (!receipt) return null;
  try {
    const { failures, pixelDigest, failedCapability, capabilityVerdicts } = JSON.parse(receipt) as {
      failures: unknown; pixelDigest: unknown; failedCapability?: LocalMethodFailedCapability;
      capabilityVerdicts?: readonly LocalMethodCapabilityVerdictRecord[];
    };
    return !failedCapability && !capabilityVerdicts?.some(verdict => !verdict.pass)
      && Array.isArray(failures) && failures.every(failure => typeof failure === 'string') && answers(failures)
      && typeof pixelDigest === 'string' && /^[0-9a-f]{64}$/.test(pixelDigest) ? pixelDigest : null;
  } catch { return null; }
}

/** The pixels a hold was about, when a click on the product may answer it. */
export const methodProductPointDigest = (receipt: string | undefined): string | null => heldPixels(receipt, isMethodPointCutoutFailure);

/** The pixels a hold was about, when a person's own outline may answer it. */
export const methodShownOutlineDigest = (receipt: string | undefined): string | null => heldPixels(receipt, isMethodOutlineFailure);
