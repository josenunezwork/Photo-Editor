/**
 * The engine's context record: what it knows about one photo and about a project's past decisions, in one small,
 * serialisable vocabulary. Pure types and an exact-match reason table; nothing here reads pixels or storage.
 */

/**
 * Hold reasons the project run emits today: Method refusals (`methodLocalRunner.ts`), subject and mark refusals
 * (`methodLocalSubject.ts`, `methodLocalSam.ts`), the point-cutout reasons (`projectMethodTypes.ts`), the prepare
 * step's own skips, and two families folded to one value each. Anything else is `'unknown'`.
 */
export const CONTEXT_HOLD_REASONS = [
  // Subject and cutout.
  'admitted-matte-required', 'contradicts-classical-mask', 'cropped-at-source-frame', 'edge-disagreement',
  'empty-subject', 'implausible-subject-size', 'local-object-model-unavailable', 'local-segmenter-unavailable',
  'low-contrast', 'matte-confidence-too-low', 'matte-confidence-unavailable', 'model-unsure', 'more-than-one-product',
  'no-subject', 'not-separated', 'person-or-animal', 'split-subject', 'stale-subject-evidence',
  'subject-evidence-unavailable', 'subject-prompt-not-found', 'words-and-pictures',
  // Marks, logos and text.
  'adjacent-text-or-marks', 'detached-ink-islands', 'edge-text-or-marks', 'invalid-margin-marks',
  'invalid-mark-evidence', 'invalid-replacement-mark', 'logo-aspect-mismatch', 'logo-differs', 'logo-residual',
  'logo-uncertain', 'margin-text', 'mark-not-on-plain-background', 'mark-not-visible', 'mark-overlap', 'overlay-text',
  'possible-overlay-text', 'stale-mark-evidence',
  // Size, tone and the rendered result.
  'comparable-tone-evidence-unavailable', 'native-tone-node-unavailable', 'product-body-altered',
  'reference-profile-required', 'reference-tone-cap-exceeded', 'reference-white-point-unavailable',
  'shadow-policy-conflict', 'source-enlargement-required', 'method-check-failed',
  // Saved capabilities.
  'capability-invalid-set-summary', 'capability-mask-not-on-plain-background', 'capability-mask-touched-product',
  'capability-output-invalid', 'capability-sandbox-unavailable', 'capability-subject-mask-invalid-excluded-masks',
  'capability-verdict',
  // Method, source and run limits.
  'duplicate-helper', 'editing-plan-incomplete', 'execution-time-limit', 'internal-method-error', 'invalid-baseline',
  'invalid-local-method', 'local-capability-mismatch', 'parameter-out-of-range', 'source-resource-limit',
  'unknown-parameter', 'unsupported-fixed-step', 'unsupported-source-intake',
  // The prepare step's own skips (Copy wording, see below).
  'stale-source', 'failed-checks',
  'unknown',
] as const;
export type ContextHoldReason = typeof CONTEXT_HOLD_REASONS[number];

/** `PROJECT_METHOD_COPY.staleSource` and `.failedChecks`: the prepare step reports these sentences as its reason. */
export const CONTEXT_STALE_SOURCE_COPY = 'This photo changed after the run started. Its result was not saved. Run the look again on it.';
/** The same reason as stored before it was reworded; saved records still carry it. */
export const CONTEXT_LEGACY_STALE_SOURCE_COPY = 'The source photo changed. Run the method again on this photo.';
export const CONTEXT_FAILED_CHECKS_COPY = 'This photo needs a check before it can continue.';

const HOLD_REASON_TABLE: ReadonlyMap<string, ContextHoldReason> = new Map<string, ContextHoldReason>([
  // Every closed token maps to itself, so normalising an already normalised reason is a no-op.
  ...CONTEXT_HOLD_REASONS.map(reason => [reason, reason] as const),
  ['capability-subject-mask:invalid-excluded-masks', 'capability-subject-mask-invalid-excluded-masks'],
  ['background-residual:glass-sweep', 'method-check-failed'],
  [CONTEXT_STALE_SOURCE_COPY, 'stale-source'],
  [CONTEXT_LEGACY_STALE_SOURCE_COPY, 'stale-source'],
  [CONTEXT_FAILED_CHECKS_COPY, 'failed-checks'],
]);

/** Reasons a required Method check reports; the run joins them to the metric as `<metric>:<reason>`. */
const CHECK_REASONS = new Set(['outside-method-threshold', 'measurement-unavailable']);
const METRIC = /^[a-z][a-z-]{0,63}$/;
const CAPABILITY_NAME = /^\S.{0,127}$/;

/**
 * Maps a raw hold reason to the closed vocabulary. Idempotent: every closed token maps to itself. Exact match only;
 * the three structured forms the run writes are parsed, never guessed: `<head>; <detail>…` (point-cutout failures)
 * keeps its head, `capability-verdict:<name>` is `'capability-verdict'`, and `<metric>:<check reason>` is
 * `'method-check-failed'`. A bare saved-capability name (the prepare step reports the failing verdict's name) is
 * engine-authored and therefore `'unknown'`.
 */
export function normalizeHoldReason(raw: unknown): ContextHoldReason {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return 'unknown';
  const exact = HOLD_REASON_TABLE.get(raw);
  if (exact) return exact;
  const semicolon = raw.indexOf('; ');
  if (semicolon > 0) return HOLD_REASON_TABLE.get(raw.slice(0, semicolon)) ?? 'unknown';
  if (raw.startsWith('capability-verdict:')) {
    return CAPABILITY_NAME.test(raw.slice('capability-verdict:'.length)) ? 'capability-verdict' : 'unknown';
  }
  const colon = raw.indexOf(':');
  if (colon > 0 && METRIC.test(raw.slice(0, colon)) && CHECK_REASONS.has(raw.slice(colon + 1))) return 'method-check-failed';
  return 'unknown';
}

/** What happened to a held (or kept) photo afterwards, across group decisions, Review overrides, Fix and Keep. */
export const CONTEXT_OUTCOME_KINDS = [
  'original', 'omit', 'keep-size', 'smaller-result', 'margin-text-leave-out', 'fixed-by-hand', 'fixed-in-ask',
  'point-override', 'kept', 'discarded', 'undone',
] as const;
export type ContextOutcomeKind = typeof CONTEXT_OUTCOME_KINDS[number];

const OUTCOMES: ReadonlySet<string> = new Set(CONTEXT_OUTCOME_KINDS);
export function isContextOutcomeKind(value: unknown): value is ContextOutcomeKind {
  return typeof value === 'string' && OUTCOMES.has(value);
}

/** A sentence the engine can show, with the counted evidence behind it. */
export interface ContextWhyV1 {
  readonly sentence: string;
  readonly evidence: {
    readonly outcome: ContextOutcomeKind;
    readonly reason: ContextHoldReason;
    readonly photos: number;
    readonly runs: number;
  };
}

/** What a photo's backdrop looks like, from its border ring (`photoSceneClass`). */
export const PHOTO_SCENE_BACKDROPS = ['plain-light', 'plain-dark', 'plain-colour', 'textured'] as const;
export type PhotoSceneBackdrop = typeof PHOTO_SCENE_BACKDROPS[number];
/** How a photo is lit, from its frame (`photoSceneClass`). */
export const PHOTO_SCENE_LIGHTING = ['even', 'gradient', 'dim', 'bright'] as const;
export type PhotoSceneLighting = typeof PHOTO_SCENE_LIGHTING[number];

/** A photo's scene class: two closed values, measured on device and used only by shadow records. */
export interface PhotoSceneV1 {
  readonly backdrop: PhotoSceneBackdrop;
  readonly lighting: PhotoSceneLighting;
}

const BACKDROPS: ReadonlySet<string> = new Set(PHOTO_SCENE_BACKDROPS);
const LIGHTING: ReadonlySet<string> = new Set(PHOTO_SCENE_LIGHTING);
/** True for an object whose `backdrop` and `lighting` are both closed values (other keys are left alone). */
export function isPhotoScene(value: unknown): value is PhotoSceneV1 {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const scene = value as Partial<Record<keyof PhotoSceneV1, unknown>>;
  return typeof scene.backdrop === 'string' && BACKDROPS.has(scene.backdrop)
    && typeof scene.lighting === 'string' && LIGHTING.has(scene.lighting);
}

export interface ContextSize {
  readonly width: number;
  readonly height: number;
}

/** One photo, from plain values the prepare step already has. Optional fields are absent when unknown, never null. */
export interface PhotoContextV1 {
  readonly version: 1;
  readonly native: ContextSize;
  /** The Look's target canvas. */
  readonly target?: ContextSize;
  /** The Look's largest allowed enlargement factor. */
  readonly enlargementLimit?: number;
  /** Scale the native photo needs to cover the target, rounded to 3 decimals. */
  readonly requiredScale?: number;
  /** True when the required scale exceeds the enlargement limit. Present only when both are known. */
  readonly exceedsEnlargementLimit?: boolean;
  readonly evidenceRoute?: string;
  readonly refusalReason?: ContextHoldReason;
  /** Subject confidence in [0, 1], rounded to 3 decimals. */
  readonly confidence?: number;
  readonly markEvidence?: boolean;
  readonly faceEvidence?: boolean;
  readonly holdReason?: ContextHoldReason;
  /** The photo's backdrop and light, measured only for a held photo. */
  readonly scene?: PhotoSceneV1;
}

/** Counts per outcome for one hold reason, over the capped event window. */
export interface ProjectContextReasonV1 {
  readonly reason: ContextHoldReason;
  /** Keys in `CONTEXT_OUTCOME_KINDS` order; outcomes never seen are absent. */
  readonly outcomes: Readonly<Partial<Record<ContextOutcomeKind, number>>>;
  readonly runs: number;
  readonly photos: number;
  readonly newest: ContextOutcomeKind;
  readonly newestAt: number;
}

export interface ProjectContextV1 {
  readonly version: 1;
  readonly builtAt: number;
  /** Events counted after validation and the cap. */
  readonly events: number;
  /** Sorted by reason. */
  readonly reasons: readonly ProjectContextReasonV1[];
}

/** One photo's note: why it was held and what the project's history says would happen to it. */
export interface ContextNoteV1 {
  readonly jobId: string;
  readonly ordinal: number;
  readonly holdReason: ContextHoldReason;
  readonly wouldApply: ContextOutcomeKind | 'none';
  readonly why: ContextWhyV1;
  /** The held photo's scene class; absent when unknown (and in every note written before it existed). */
  readonly scene?: PhotoSceneV1;
}
