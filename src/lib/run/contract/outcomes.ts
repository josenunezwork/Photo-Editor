import { runReason, RUN_REASONS, type RunReasonCode } from './reasons';
import type { RunNote, RunPlace, RunVerdict } from './types';

/**
 * What the words the tools and the app use today mean in `run-v1`. `null` is a word that is no answer of the computer's:
 * the work is still going, or a person decided. scripts/run/runContract.test.ts holds each group against the type or
 * constant it came from, so a tool that gains a word does not compile until the word is here.
 */
type Meaning = readonly [verdict: RunVerdict, code: RunReasonCode | null] | null;
const pass: Meaning = ['pass', null];
const look = (code: RunReasonCode = 'needs-a-look'): Meaning => ['look', code];
const held = (code: RunReasonCode = 'needs-a-look'): Meaning => ['held', code];
const failed = (code: RunReasonCode = 'tool-error'): Meaning => ['failed', code];

const ENGINE_ENDINGS = {
  idle: null, planning: null, experimenting: null, reviewing: null, publishing: null, published: null, stopped: null,
  ready: look(), partial: look('corrected-in-part'), unsupported: held('step-not-possible'), expired: failed('outcome-unknown'), failed: failed(),
} as const;

export const RUN_OUTCOMES = {
  /** The plain answer of `marketplace:batch`, `catalogue:fix`, `catalogue:one-shape` and `studio:crops`. */
  answer: { pass, look: look(), held: held() },
  /** The other `verdict` column of the `marketplace:batch` CSV and contact sheet: the checker, not the photo. */
  marketplaceCheck: { pass, warn: look('check-not-passed'), fail: look('check-not-passed'), held: held(), error: failed() },
  /** `rows.ndjson` of the batch journal. Its `completed` says the work was done, not that the picture is right. */
  batchJournal: { completed: look(), abstained: held(), failed: failed() },
  triage: { completed: pass, review: look(), 'needs-clean-source': look('clean-original-needed'), rejected: null, abstained: held(), failed: failed() },
  /** A prepared photo passes only when it is also approved for release: use `approved` for those. */
  cataloguePrepare: { approved: pass, prepared: look(), held: held(), error: failed() },
  /** What was done to the photo, before the damage check. The verdict beside it is the answer: use `answer`. */
  catalogueFix: { 'corrected-fully': look(), 'corrected-partly': look('corrected-in-part'), skipped: held() },
  catalogueRelease: { released: pass, held: held() },
  releasePersonCheck: { clear: pass, 'set-aside': pass, person: held('person-in-photo'), unavailable: held('check-unavailable') },
  /** `admitted` is a reply that fits the photo, not a finished picture: nothing says that the outline holds the whole product. */
  paidOutline: { admitted: look(), refused: held('service-refused'), failed: failed('service-failed'), 'not-sent': held('spending-limit'), 'kept-here': held(), 'outcome-unknown': failed('outcome-unknown') },
  methodRun: { planned: null, written: pass, 'needs-check': held() },
  catalogueTone: { ok: pass, look: look(), held: held(), error: failed() },
  recordedRun: { released: pass, held: held() },
  cropPhoto: { admitted: null, held: held() },
  cropSize: { ready: pass, held: held() },
  /** A photo in a job of the app. `skipped` with `needsCheck` and without it are both "not made". */
  appJobItem: { pending: null, running: null, succeeded: pass, skipped: held(), uncertain: failed('outcome-unknown') },
  appPhotoUnderLook: {
    none: null, 'left-alone': null, queued: null, draft: look(), ready: pass, 'needs-you': held(),
    // "Set aside" is the person's, and shows as "held" in the grid: it must not become the computer's `held`.
    'set-aside': null, fixed: null, kept: null,
  },
  appGrid: { none: null, ready: pass, 'needs-check': held(), held: null, fixed: null, kept: null },
  /** Nothing measured an Ask result: a model's own review is advice, so `ready` is for a person to look at. */
  askSetTile: { preparing: null, ready: look(), 'needs-engine': held('step-not-possible'), kept: null, undone: null, error: failed() },
  /** `needs-input` is a turn still open; `held` is paused at a point the person chose, not judged unfit. */
  engineTask: { ...ENGINE_ENDINGS, 'needs-input': null, held: null },
  /** The same task when a command sent the photo: nobody is there to answer or go on, so what waits for a person is how it ends. */
  engineSend: { ...ENGINE_ENDINGS, 'needs-input': held('needs-an-answer'), held: held('engine-paused') },
} as const satisfies Readonly<Record<string, Readonly<Record<string, Meaning>>>>;
export type RunOutcomeGroup = keyof typeof RUN_OUTCOMES;

const each = (code: RunReasonCode, ...words: readonly string[]): (readonly [string, RunReasonCode])[] => words.map(word => [word, code] as const);

/** Reason words the tools write today, bare or before a `:`, `(` or `;`. */
const WORDS: ReadonlyMap<string, RunReasonCode> = new Map([
  // Every code means itself, so mapping twice changes nothing.
  ...(Object.keys(RUN_REASONS) as RunReasonCode[]).map(code => [code, code] as const),
  // Files: scripts/marketplaceBatch/decode.ts and sourceGuard.ts, scripts/photoCrops/admission.ts, the run lists
  ...each('file-unreadable', 'source-unreadable', 'source-unavailable', 'source-could-not-be-decoded', 'could-not-read', 'unreadable', 'photo-unreadable',
    'photo-not-read', 'decode-failed', 'jpeg-no-frame-header', 'png-no-ihdr', 'source-not-a-regular-file', 'source-not-readable'),
  ...each('file-not-supported', 'unsupported-format', 'unsupported-extension', 'unsupported-input-format', 'unsupported-source-intake', 'not-a-photo', 'not-an-image',
    'heic-unsupported', 'jpeg-precision-unsupported', '16-bit-unsupported', 'png-16-bit', 'animated', 'png-rotated', 'source-alpha-not-opaque'),
  ...each('file-too-large', 'too-large', 'source-exceeds-byte-limit', 'source-resource-limit'),
  ...each('file-unsafe', 'photo-unsafe'),
  ...each('color-unknown', 'cmyk-unsupported', 'cmyk-without-profile', 'colour-profile-conflicting', 'colour-profile-mismatch', 'colour-profile-unreadable',
    'colour-profile-unsupported', 'colour-space-unsupported'),
  ...each('photo-changed', 'stale-source', 'source-changed', 'original-changed-during-run', 'The photo changed while the batch was running'),
  // The tool
  ...each('tool-part-missing', 'heic-requires-decoder', 'heic-decoder-unavailable', 'webp-requires-browser', 'icc-lut-requires-browser', 'cmyk-decoder-unavailable',
    'cmyk-icc-requires-managed-decode', 'local-object-model-unavailable', 'local-segmenter-unavailable', 'capability-sandbox-unavailable',
    'native-tone-node-unavailable', 'local-capability-mismatch', 'missing-key'),
  ...each('tool-error', 'internal-method-error', 'local-execution-failed', 'duplicate-helper', 'capability-output-invalid', 'capability-invalid-set-summary',
    'capability-subject-mask', 'capability-subject-mask-invalid-excluded-masks', 'no-output', 'encoded-dimensions-mismatch', 'missing-presentation-plan', 'worker-lost', 'error', 'planned'),
  ...each('took-too-long', 'execution-time-limit'),
  ...each('not-reached', 'run-incomplete'),
  ...each('result-not-saved', 'output-readback-hash-mismatch', 'output-verification-failed'),
  ...each('recipe-invalid', 'invalid-local-method', 'invalid-baseline', 'parameter-out-of-range', 'unknown-parameter', 'reference-profile-required', 'invalid-dimensions'),
  ...each('check-unavailable', 'person-check-unavailable', 'source-mark-check-unavailable', 'people-unchecked', 'subject-evidence-unavailable', 'stale-subject-evidence',
    'stale-mark-evidence', 'invalid-mark-evidence', 'mark-clearance-unverified'),
  // Finding the product
  ...each('product-not-found', 'empty-subject', 'empty-matte', 'no-subject', 'subject-missing', 'subject-prompt-not-found', 'part-missing', 'subject-unmeasurable'),
  ...each('not-cut-out', 'not-separated', 'low-contrast', 'no-qualified-subject-matte', 'admitted-matte-required', 'mask-sanity-failed', 'cutout failed'),
  ...each('outline-uncertain', 'outline-ragged', 'part-torn', 'contradicts-classical-mask', 'edge-disagreement', 'implausible-subject-size', 'matte-confidence-too-low', 'matte-confidence-unavailable',
    'model-unsure', 'split-subject', 'detached-ink-islands', 'subject-unreliable', 'gating-doubt', 'outside-matte-delta', 'segmentation', 'subjectContrast', 'coverage',
    'contrast-subject-needs-check', 'subject-matte-needs-check', 'disconnected-subject-or-debris', 'thin-parts', 'shadow-or-reflective-subject',
    'interior-background-or-product-detail', 'edge-colour-not-a-background-mixture', 'low-contrast-subject-boundary', 'frame-or-low-contrast-subject',
    'frame-or-background-subject', 'components', 'subject-confidence', 'outline-speck-sets-framing', 'outline-soft-patch', 'unverified-product-matte'),
  ...each('more-than-one-product', 'part-ambiguous', 'incomplete-pair'),
  ...each('words-and-pictures', 'words-and-pictures'),
  ...each('person-in-photo', 'person-or-animal', 'has-a-person', 'has-person', 'person-detected'),
  ...each('scene-photo', 'lifestyle-source', 'room-scene', 'busy-scene', 'cluttered-surroundings'),
  ...each('product-cut-off', 'cropped-at-source-frame', 'sourceFrame', 'product-touches-photo-edge', 'source-clip'),
  ...each('needs-marks', 'no-explicit-photo-crop-grant', 'missing-or-invalid-protection'),
  ...each('mask-unusable', 'mask-unreadable', 'mask-size-mismatch', 'mask-empty', 'mask-covers-whole-photo', 'supplied-matte-size-mismatch', 'box-outside-photo'),
  // Damage and leftovers
  ...each('lettering-damaged', 'lettering-ragged'),
  ...each('product-changed', 'product-body-altered', 'capability-mask-touched-product', 'source-preservation', 'mark-product', 'hardware', 'hardware-inventory'),
  ...each('color-changed', 'drift', 'tone-clipping', 'white-balance-outlier'),
  ...each('backdrop-left', 'backdropLeak', 'holes'),
  ...each('backdrop-not-clean', 'background', 'background-evenness', 'background-residual', 'background-residual-outlier', 'subjectVisible', 'background-colour'),
  ...each('edge-rim', 'halo', 'fringe'),
  ...each('loose-bits', 'loose-piece', 'specks', 'debris'),
  ...each('shadow-wrong', 'shadow', 'shadow-policy-conflict'),
  // Size and framing
  ...each('photo-too-small', 'source-enlargement-required', 'source-too-small', 'native-size-too-small', 'frame-enlarges', 'canvas-larger', 'size-withheld', 'subjectArea'),
  ...each('enlarged', 'enlargement', 'enlargement-exceeded'),
  ...each('does-not-fit', 'no-size-fits', 'some-sizes-do-not-fit', 'protected-regions-or-margin-do-not-fit', 'text-does-not-fit', 'box-outside', 'box-too-thin', 'canvas-cuts',
    'canvas-too-large'),
  ...each('wrong-size', 'size', 'aspect', 'output-size', 'output-size-mismatch', 'pixel-size'),
  ...each('wrong-position', 'fill', 'centre', 'framing', 'subject-fill', 'subject-position', 'fill-outlier', 'centering-outlier', 'baseline-unavailable', 'baseline-clamped', 'crop-anchor', 'groundline'),
  ...each('crop-too-close', 'product-close-to-crop-edge', 'crop-cuts-through-something'),
  // Logos and text
  ...each('logo-or-text', 'vendor-mark-present', 'overlay-text', 'possible-overlay-text', 'margin-text', 'adjacent-text-or-marks', 'edge-text-or-marks'),
  ...each('logo-not-removed', 'logo-residual', 'logo-uncertain', 'corner-mark-residual', 'invalid-margin-marks', 'patch', 'mark-not-on-plain-background',
    'capability-mask-not-on-plain-background'),
  ...each('logo-kept', 'logo-kept-not-native', 'logo kept'),
  ...each('added-logo-problem', 'invalid-replacement-mark', 'logo-aspect-mismatch', 'logo-differs', 'logo-changed', 'logo-pixel-limit', 'mark', 'mark-overlap', 'mark-not-visible',
    'mark-clearance', 'placement-out-of-bounds', 'minimum-height-applied', 'replacement-logo-low-contrast'),
  ...each('clean-original-needed', 'needs-clean-source', 'feasibility'),
  // The set and the recipe
  ...each('light-not-matched', 'comparable-tone-evidence-unavailable', 'reference-tone-cap-exceeded', 'reference-white-point-unavailable', 'white-balance-unmeasurable',
    'exposure-unmeasurable', 'exposure-against-set', 'white-balance-against-set', 'neutral-cast', 'tone kept', 'backdrop kept', 'White balance unchanged',
    'no-trustworthy-anchor', 'no-comparable-view-peer', 'wb-anchor-disagreement', 'hardware-albedo-mismatch-skipped', 'exposure-anchor-conflict', 'paint-hue-guard',
    'no-invariant-exposure-anchor', 'no-neutral-wb-anchor'),
  ...each('unlike-the-rest', 'exposure-outlier'),
  ...each('step-not-possible', 'needs-the-app', 'cannot-repeat', 'font-missing', 'look-missing', 'step-failed', 'unsupported-fixed-step', 'editing-plan-incomplete', 'cannot-meet'),
  // Sending and paying (`paid-outline-*` in a release row)
  ...each('service-refused', 'paid-outline-refused', 'reply-not-rgba'),
  ...each('service-failed', 'paid-outline-failed'),
  ...each('outcome-unknown', 'paid-outline-outcome-unknown', 'transport-unknown'),
  ...each('spending-limit', 'paid-outline-not-sent', 'spend-cap', 'photo-limit'),
  // Checks nothing finer is known about
  ...each('check-not-passed', 'method-check-failed', 'failed-checks', 'capability-verdict', 'srgb', 'outside-method-threshold', 'measurement-unavailable'),
  ...each('needs-a-look', 'held', 'prepared', 'paid-outline-kept-here'),
]);

/** Sentences written without a code, by how they begin. The tools should send codes instead; then these can go. */
const SENTENCES: readonly (readonly [string, RunReasonCode])[] = [
  ...each('backdrop-not-plain', 'The backdrop is not plain', 'The backdrop at the '),
  ...each('product-cut-off', 'The product touches the edge of the photo', 'The product is too close to the edge'),
  ...each('photo-too-small', 'The photo is too small for this size', 'Source too small'),
  ...each('does-not-fit', 'Something beside the product would be cut off'),
  ...each('enlarged', 'Enlarged '),
  ...each('not-cut-out', 'Could not cut the product out', 'Original background retained', 'mask covers ', 'final matte'),
  ...each('product-cut-off', 'mask touches ', 'Full frame retained on normalized white background'),
  ...each('not-cut-out', 'Full frame fitted without cropping'),
  ...each('tool-error', 'No picture was made', 'marketplace cutout ', 'Worker lost on all ', 'Image worker failed', 'Renderer did not return pixels', 'Missing source'),
  ...each('mask-unusable', 'No mask was found for this photo'),
  ...each('outline-uncertain', 'no mask candidate passed', 'Hero backdrop and shadow withheld', 'Something faint was counted with the product'),
  ...each('pale-turned-white', 'Pale or gray parts of the product may have been lightened', 'A white hole inside the product'),
  ...each('light-not-matched', 'Exposure match limited'),
  ...each('wrong-position', 'Hero baseline ', 'The product is smaller', 'The product is off center'),
  ...each('backdrop-not-clean', 'The join with the added backdrop may show'),
  ...each('crop-too-close', 'Something faint at the edge may be cut'),
  ...each('needs-a-look', 'The transparent background was made white'),
  ...each('logo-or-text', 'vendor mark '),
  ...each('product-not-found', 'No visible pixels in source alpha'),
  ...each('photo-changed', 'This photo changed after the run started', 'The source photo changed', 'Source changed ', 'Source hash changed since report'),
  ...each('file-unreadable', 'This photo could not be read', 'The photo could not be read', 'Source must be a regular file'),
  ...each('file-too-large', 'Missing or excessive image dimensions'),
  ...each('file-not-supported', 'Unsupported image format'),
  ...each('result-not-saved', 'The result for this photo could not be saved'),
  ...each('check-unavailable', 'Logos could not be checked', 'View approval has ', 'Source could not be read to verify'),
  ...each('check-not-passed', 'Source differs from the approved view'),
  ...each('check-not-passed', 'This photo needs a check before it can continue', 'The full-size result needs a check'),
  ...each('outcome-unknown', 'Lease expired', 'Cancellation was requested while target completion'),
];
const WRAPPERS = /^(?:qualification|render|crop-anchor|needs-a-check|supplied-matte|prepare): ?/u;

/** The code for a reason a tool gives today, or null when this list does not know it. */
export function reasonCodeOf(raw: string): RunReasonCode | null {
  const whole = raw.split('\n', 1)[0]!.trim(), inner = whole.replace(WRAPPERS, '');
  for (const text of [whole, inner, inner.split(/[:;(]/u, 1)[0]!.trim(), whole.split(/[:;(]/u, 1)[0]!.trim()]) {
    const code = WORDS.get(text);
    if (code) return code;
  }
  return SENTENCES.find(([start]) => inner.startsWith(start))?.[1] ?? null;
}

export interface RunAnswer {
  readonly verdict: RunVerdict;
  readonly code: RunReasonCode | null;
  readonly reason: string | null;
  readonly notes?: readonly RunNote[];
  readonly at?: readonly RunPlace[];
  readonly detail?: string;
}

/** A reason a tool gives, with the place or the number it found, when it has one. */
export interface RunFinding extends Omit<RunPlace, 'code'> { readonly reason: string }

/**
 * One tool outcome in the shared words, or null when the word is no answer (see RUN_OUTCOMES). Give the reasons with the
 * deciding one first: it sets the code, and turns `held` into `failed` when it says the photo was never judged. A word or
 * reason this list does not know can only make the answer stricter, never a `pass`.
 */
export function runAnswer(group: RunOutcomeGroup, word: string, reasons: readonly (string | RunFinding)[] = []): RunAnswer | null {
  const words: Readonly<Record<string, Meaning>> = RUN_OUTCOMES[group];
  const meaning = Object.prototype.hasOwnProperty.call(words, word) ? words[word]! : held();
  if (!meaning) return null;
  const found = reasons.map((entry): RunFinding & { code: RunReasonCode | null } => {
    const finding = typeof entry === 'string' ? { reason: entry } : entry;
    return { ...finding, code: reasonCodeOf(finding.reason) };
  });
  const given = [...new Set(found.flatMap(({ code }) => code === null ? [] : [code]))];
  const detail = found.length ? { detail: found.map(({ reason }) => reason).join('; ') } : {};
  const notesOf = (codes: readonly RunReasonCode[]) => codes.length ? { notes: codes.map(code => ({ code, reason: RUN_REASONS[code].sentence })) } : {};
  /** A word that is not in the list belongs to `own`, the line's code, only when no other reason gave that code. */
  const placesFor = (own: RunReasonCode | null) => {
    const at = found.flatMap(({ code: known, box, value, limit }): RunPlace[] => {
      const code = known ?? (given.length ? null : own);
      return code === null || !box && value === undefined ? []
        : [{ code, ...(box ? { box } : {}), ...(value === undefined ? {} : { value }), ...(limit === undefined ? {} : { limit }) }];
    });
    return at.length ? { at } : {};
  };
  if (meaning[0] === 'pass') return { verdict: 'pass', code: null, reason: null, ...notesOf(given), ...placesFor(null), ...detail };
  const code = given[0] ?? meaning[1]!;
  const { verdicts, sentence } = runReason(code)!;
  // A tool that failed did not judge the photo, whatever reason it gives.
  if (meaning[0] === 'failed' && !verdicts.includes('failed')) {
    const own = meaning[1]!;
    return { verdict: 'failed', code: own, reason: RUN_REASONS[own].sentence, ...notesOf(given), ...placesFor(own), ...detail };
  }
  const verdict = verdicts.includes(meaning[0]) ? meaning[0] : 'failed';
  return { verdict, code, reason: sentence, ...notesOf(given.slice(1)), ...placesFor(code), ...detail };
}
