/**
 * The sentences behind a context adjustment, in plain words. Counts come from the evidence, never from a guess;
 * no internal names appear here.
 */
import { countNoun } from '@/lib/shell/copyFormat';
import type { ContextHoldReason, ContextOutcomeKind } from './contextTypes';

const SIZE: readonly ContextHoldReason[] = ['source-enlargement-required', 'source-resource-limit'];
const CUTOUT: readonly ContextHoldReason[] = [
  'admitted-matte-required', 'contradicts-classical-mask', 'cropped-at-source-frame', 'edge-disagreement',
  'empty-subject', 'implausible-subject-size', 'local-object-model-unavailable', 'local-segmenter-unavailable',
  'low-contrast', 'matte-confidence-too-low', 'matte-confidence-unavailable', 'model-unsure', 'more-than-one-product',
  'no-subject', 'not-separated', 'person-or-animal', 'split-subject', 'stale-subject-evidence',
  'subject-evidence-unavailable', 'subject-prompt-not-found',
];
const MARKS: readonly ContextHoldReason[] = [
  'adjacent-text-or-marks', 'detached-ink-islands', 'edge-text-or-marks', 'invalid-margin-marks',
  'invalid-mark-evidence', 'invalid-replacement-mark', 'logo-aspect-mismatch', 'logo-differs', 'logo-residual',
  'logo-uncertain', 'mark-not-on-plain-background', 'mark-not-visible', 'mark-overlap', 'overlay-text',
  'possible-overlay-text', 'stale-mark-evidence',
];
const TONE: readonly ContextHoldReason[] = [
  'comparable-tone-evidence-unavailable', 'native-tone-node-unavailable', 'reference-profile-required',
  'reference-tone-cap-exceeded', 'reference-white-point-unavailable', 'shadow-policy-conflict',
];

/** The one map from a hold reason to its plain name; every screen that says "held for ..." reads it. */
const REASON_PHRASE: ReadonlyMap<ContextHoldReason, string> = new Map<ContextHoldReason, string>([
  ...SIZE.map(reason => [reason, 'size'] as const),
  ...CUTOUT.map(reason => [reason, 'the cutout'] as const),
  ...MARKS.map(reason => [reason, 'logos or text'] as const),
  ...TONE.map(reason => [reason, 'tone'] as const),
  ['margin-text', 'margin text'],
  ['words-and-pictures', 'being words and pictures'],
  ['product-body-altered', 'a change to the product itself'],
  ['method-check-failed', 'a look step that did not pass'],
  ['failed-checks', 'a result that did not pass its checks'],
  ['stale-source', 'a changed photo'],
]);

/** The words after "held for", or null when the reason has no plain name. */
export function holdReasonPhrase(reason: ContextHoldReason): string | null {
  return REASON_PHRASE.get(reason) ?? null;
}

const lastRuns = (runs: number) => (runs === 1 ? 'the last run' : `the last ${runs} runs`);

/** The person-facing name of a hold reason; a neutral phrase when the reason has no plain name. */
export function reasonPhrase(reason: ContextHoldReason): string {
  return holdReasonPhrase(reason) ?? 'a check';
}

/** The sentence for a relaxed (default) or tightened (check first) adjustment. */
export function contextWhySentence(input: {
  readonly outcome: ContextOutcomeKind;
  readonly reason: ContextHoldReason;
  readonly photos: number;
  readonly runs: number;
  readonly tighten: boolean;
}): string {
  const photos = countNoun(input.photos, 'photo', 'photos');
  const phrase = reasonPhrase(input.reason);
  const runs = lastRuns(input.runs);
  if (input.tighten) {
    return `Checking these first: ${photos} held for ${phrase} were fixed by hand or in Ask after they were released, in ${runs}.`;
  }
  switch (input.outcome) {
    case 'keep-size':
      return `Kept their size: you chose Keep Size for ${photos} held for ${phrase} in ${runs}.`;
    case 'smaller-result':
      return `Made the result smaller: you chose Smaller Result for ${photos} held for ${phrase} in ${runs}.`;
    case 'margin-text-leave-out':
      return `Left the margin text out: you chose Leave Out for ${photos} held for ${phrase} in ${runs}.`;
    default:
      return `Followed your choice for ${photos} held for ${phrase} in ${runs}.`;
  }
}
