import { PRODUCT_REVIEW_COPY } from './productReviewCopy';
import type { ProductReviewFact } from './productReviewMeasurements';
import { comparableProductFacts } from './productReviewRanking';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS,
  GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE,
  generalImageVerificationMaxCropPairs,
  pixelRectToNormRect,
  type UncoveredChange,
} from './criticCoverageKernel';
import type {
  CandidateLabel,
  CandidateRankDecision,
  CandidateRankInput,
  CandidateRankSummary,
  Check,
  CropPair,
  DeltaReviewRequest,
  FindingResolution,
  Doubt,
  DoubtAbout,
  DoubtSuggestedFix,
  Layer,
  LayerIntent,
  LayerProgram,
  NormRect,
  PixelRect,
  Primitive,
  Raster,
  ReframeSpec,
  ResolvedMatte,
  ReviewDraftFn,
  ReviewOverview,
  ReviewSeverity,
  Verdict,
  VerdictState,
} from './layerProgramTypes';
import {
  NORM_RECT_GRID,
  REFRAME_LAYER_ID,
  isDeterministicOnlyProgram,
  normRectToPixelRect,
} from './measuredVerificationGeometry';
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Review Vocabulary and Layer Eligibility — Primitive and layer kinds, calibration bars, and review skip rules.
//   2. Review Prompts and Model Findings — Builds review inputs and validates returned defects.
//   3. Control Subtraction and Evidence Crops — Measures affected regions and removes findings also present in the control.
//   4. Calibration and Primitive Gates — Calibration tables and criteria for admitting findings by layer kind.
//   5. Doubt and Verdict Handling — Converts findings to doubts, merges repair evidence, and prepares outcomes.
//   6. Draft Review Transport — Calls the reviewer and produces a verdict from bounded evidence.
//   7. Candidate Contact Sheets — Labels and crops comparable previews around areas of disagreement.
//   8. Candidate Ranking and Concrete Fixes — Ranking payloads, response admission, and repair actions for findings.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Review Vocabulary and Layer Eligibility ─────────────────────────────────

/** Six-primitive review and calibration vocabulary (§3 / D4). */
export const REVIEW_PRIMITIVES: readonly Primitive[] = Object.freeze([
  'edit-effect',
  'seam',
  'protected-detail',
  'surface',
  'composition',
  'intent',
]);

/** Layer kinds tracked for D4 per-(primitive × layer kind) calibration bars. */
export type ReviewLayerKind =
  | 'adjust'
  | 'patch-fill'
  | 'patch-op'
  | 'patch-inpaint'
  | 'patch-asset'
  | 'patch-generative'
  | 'reframe-frame'
  | 'reframe-crop'
  | 'reframe-straighten'
  | 'reframe-upscale'
  | 'unknown';

export const REVIEW_LAYER_KINDS: readonly ReviewLayerKind[] = Object.freeze([
  'adjust',
  'patch-fill',
  'patch-op',
  'patch-inpaint',
  'patch-asset',
  'patch-generative',
  'reframe-frame',
  'reframe-crop',
  'reframe-straighten',
  'reframe-upscale',
  'unknown',
]);

/** Three review prompt arms evaluated by KT4 (D5); `'matched-pairs-control'` is the default. */
export type ReviewPromptArm = 'matched-pairs-control' | 'matched-pairs-only' | 'four-up-strip';
export const DEFAULT_REVIEW_PROMPT_ARM: ReviewPromptArm = 'matched-pairs-control';

/** D4 calibration gating thresholds. */
export const D4_OVERALL_BAR = 0.85;
export const D4_LAYER_KIND_BAR = 0.75;
export const D4_FORGED_REAL_MAX_GAP = 0.10;
export const D4_MIN_OVERALL_SUPPORT = 20;
export const D4_MIN_KIND_SUPPORT = 5;

/** D3 minimum consensus-pass coverage for three-state `clean` before falling back to binary. */
export const D3_MIN_CLEAN_COVERAGE = 0.50;

const CONTROL_UNCHANGED_MAX_DELTA = 3;
const MAX_REVIEW_FINDINGS = 24;
const MAX_NOTE_LENGTH = 400;

export function isPrimitive(value: unknown): value is Primitive {
  return typeof value === 'string' && (REVIEW_PRIMITIVES as readonly string[]).includes(value);
}

/** Classifies a `Layer` into its D4 calibration layer kind. */
export function layerKindOf(layer: Layer): ReviewLayerKind {
  if (layer.kind === 'adjust') return 'adjust';
  if ('fill' in layer.source) return 'patch-fill';
  if ('op' in layer.source) return 'patch-op';
  if ('inpaint' in layer.source) return 'patch-inpaint';
  if ('asset' in layer.source) return 'patch-asset';
  return 'patch-generative';
}

/** Classifies a `ReframeSpec` into its D4 calibration layer kind. */
export function reframeKindOf(reframe: ReframeSpec): ReviewLayerKind {
  if (reframe.kind === 'frame') return 'reframe-frame';
  if (reframe.kind === 'crop') return 'reframe-crop';
  if (reframe.kind === 'straighten' || reframe.kind === 'perspective') return 'reframe-straighten';
  return 'reframe-upscale';
}

/** Builds a `layerId -> ReviewLayerKind` map covering `pre`, `reframe`, and `post`. */
export function programLayerKindMap(program: LayerProgram): Readonly<Record<string, ReviewLayerKind>> {
  const map: Record<string, ReviewLayerKind> = {};
  for (const layer of program.pre) map[layer.id] = layerKindOf(layer);
  if (program.reframe) map[REFRAME_LAYER_ID] = reframeKindOf(program.reframe);
  for (const layer of program.post) map[layer.id] = layerKindOf(layer);
  return Object.freeze(map);
}

/**
 * True when visual model review can be skipped because the program is deterministic-only
 * and every derived check has already been decided deterministically.
 */
export function shouldSkipReview(program: LayerProgram, openChecks: readonly Check[]): boolean {
  if (openChecks.length === 0) return true;
  return isDeterministicOnlyProgram(program) && openChecks.every(check => check.deterministic);
}

// ── 2. Review Prompts and Model Findings ───────────────────────────────────────
export interface ReviewCropDescriptor {
  readonly id: string;
  readonly layerId: string;
  readonly reason: CropPair['reason'];
  readonly normRect: NormRect;
  readonly roi: CropPair['roi'];
}

export interface ReviewPromptPayload {
  readonly arm: ReviewPromptArm;
  readonly instructions: string;
  readonly overview: Readonly<{
    beforeWidth: number;
    beforeHeight: number;
    afterWidth: number;
    afterHeight: number;
    maxEdge: number;
  }>;
  readonly crops: readonly ReviewCropDescriptor[];
  readonly intent: readonly LayerIntent[];
  readonly checks: readonly Check[];
  readonly previewCount: number;
  readonly schema: Readonly<Record<string, unknown>>;
}

export interface BuildReviewPromptOptions {
  readonly arm?: ReviewPromptArm;
  readonly checks?: readonly Check[];
  readonly hasReference?: boolean;
  readonly packedCropPairs?: boolean;
  /** `false` builds main's pre-diet request (size comparisons only); the runtime never sets it. */
  readonly previewDiet?: boolean;
  readonly goalParts?: readonly Readonly<{ layerId: string; quote: string }>[];
}

/**
 * Overview edge of a packed, aligned review whose every changed pixel is inside an attached 1:1 crop: the overview
 * then only places the crops, so it drops from 1024 to 768 px (one 768 px tile instead of up to four).
 */
export const REVIEW_DIET_OVERVIEW_EDGE = 768;

type DietCrop = CropPair & Readonly<{ difference?: unknown }>;

const rectInside = (inner: PixelRect, outer: PixelRect): boolean =>
  inner.x >= outer.x && inner.y >= outer.y
  && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/**
 * Changed pixels (any channel differs) of an aligned `before`/`after` that no non-control crop ROI contains;
 * `Infinity` when the rasters are not on one grid.
 */
export function changedPixelsOutsideCrops(before: Raster, after: Raster, crops: readonly CropPair[]): number {
  const { width, height } = before;
  if (width !== after.width || height !== after.height || before.data.length !== after.data.length) return Infinity;
  const covered = new Uint8Array(width * height);
  for (const { roi, reason } of crops) {
    if (reason === 'control') continue;
    const x0 = Math.max(0, roi.x), y0 = Math.max(0, roi.y);
    const x1 = Math.min(width, roi.x + roi.width), y1 = Math.min(height, roi.y + roi.height);
    for (let y = y0; y < y1; y += 1) if (x1 > x0) covered.fill(1, y * width + x0, y * width + x1);
  }
  let outside = 0;
  const a = before.data, b = after.data;
  for (let i = 0, o = 0; i < covered.length; i += 1, o += 4) {
    if (!covered[i] && (a[o] !== b[o] || a[o + 1] !== b[o + 1] || a[o + 2] !== b[o + 2] || a[o + 3] !== b[o + 3])) outside += 1;
  }
  return outside;
}

/**
 * Spends preview slots by need on a packed, aligned review (the runtime's default critic request): a trailing crop
 * whose ROI lies inside an earlier attached crop repeats pixels already shown 1:1 and is dropped (control crops and a
 * crop adding a difference panel its container lacks are kept; only the tail is trimmed, so the kept crops stay a
 * prefix of `attached` in the same order), and the overview pair is sized to 768 px when every changed pixel is inside
 * a kept crop and no changed region or flagged spot is listed as uncovered. Anything else returns main's request.
 */
export function reviewPreviewDiet(
  overview: ReviewOverview & Readonly<{ uncovered?: readonly UncoveredChange[] }>,
  attached: readonly CropPair[],
): Readonly<{ crops: readonly CropPair[]; overviewEdge: number }> {
  const kept = [...attached] as DietCrop[];
  while (kept.length > 1) {
    const last = kept[kept.length - 1]!;
    if (last.reason === 'control') break;
    const container = kept.slice(0, -1).find(crop => crop.reason !== 'control' && rectInside(last.roi, crop.roi)
      && (!last.difference || Boolean(crop.difference)));
    if (!container) break;
    kept.pop();
  }
  const shrink = (overview.uncovered?.length ?? 0) === 0
    && kept.some(crop => crop.reason !== 'control')
    && Math.max(overview.after.width, overview.after.height) > REVIEW_DIET_OVERVIEW_EDGE
    && changedPixelsOutsideCrops(overview.before, overview.after, kept) === 0;
  return {
    crops: kept.length === attached.length ? attached : kept,
    overviewEdge: shrink ? REVIEW_DIET_OVERVIEW_EDGE : overview.maxEdge,
  };
}

const DEFECT_FIELDS = ['l', 'd', 'b', 'n'] as const;
/** Optional so replies saved before severity existed still parse (absent: major, actionable, not pre-existing). */
const DEFECT_OPTIONAL_FIELDS = ['s', 'a', 'p'] as const;
const LEGACY_FINDING_FIELDS = ['layerId', 'primitive', 'about', 'result', 'box', 'note', 'preExisting', 'matchesControl'] as const;
const LEGACY_OPTIONAL_FIELDS = ['severity', 'actionable'] as const;
const DEFECT_SEVERITIES = { m: 'minor', j: 'major', c: 'critical' } as const satisfies Readonly<Record<string, ReviewSeverity>>;
const REVIEW_SEVERITIES: readonly ReviewSeverity[] = Object.values(DEFECT_SEVERITIES);
const DEFECT_PRIMITIVES = {
  e: 'edit-effect', s: 'seam', p: 'protected-detail', t: 'surface', c: 'composition', i: 'intent',
} as const satisfies Readonly<Record<string, Primitive>>;
const DEFECT_ASPECTS = { w: 'where', o: 'what', i: 'intent' } as const satisfies Readonly<Record<string, DoubtAbout>>;
const DEFECT_RESULTS = { f: 'fail', u: 'unclear' } as const;
const DEFECT_CODES = Object.keys(DEFECT_PRIMITIVES).flatMap(primitive =>
  Object.keys(DEFECT_ASPECTS).flatMap(about => Object.keys(DEFECT_RESULTS).map(result => primitive + about + result)));

export function reviewDefectArraySchema(allowedLayerIds: readonly string[] = [], requireBox = false) {
  const box = { type: 'array', minItems: 4, maxItems: 4, items: { type: 'integer', minimum: 0, maximum: NORM_RECT_GRID } };
  return {
    type: 'array',
    maxItems: MAX_REVIEW_FINDINGS,
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['l', 'd', ...DEFECT_OPTIONAL_FIELDS, 'b', 'n'],
      properties: {
        l: { type: 'string', minLength: 1, maxLength: 64, ...(allowedLayerIds.length ? { enum: [...allowedLayerIds] } : {}) },
        d: { type: 'string', enum: DEFECT_CODES },
        s: { type: 'string', enum: Object.keys(DEFECT_SEVERITIES) },
        a: { type: 'integer', enum: [0, 1] },
        p: { type: 'integer', enum: [0, 1] },
        b: requireBox ? box : { anyOf: [{ type: 'null' }, box] },
        n: { type: 'string', minLength: 1, maxLength: MAX_NOTE_LENGTH },
      },
    },
  };
}

/** Uncovered changed regions named in the review text; the rest are counted. */
export const REVIEW_UNCOVERED_LISTED = 6;

/**
 * The review line naming changed regions no attached crop shows at 1:1 (`overview.uncovered`, draft px on
 * `overview.after`), largest first, as 0..10000 boxes; null when there are none, so such reviews are unchanged.
 * A 0-pixel entry with a positive box is a supplied hotspot (a flagged spot) no crop shows whose pixels the draft did
 * not change outside the crops, e.g. a missed removal: it is named in one clause after the changed regions, in the
 * kernel's order, and keeps up to half the listed slots when larger changed regions would otherwise fill them.
 * Without such entries the line is byte-identical to the changed-regions-only form.
 */
export function uncoveredChangesLine(overview: ReviewOverview & Readonly<{ uncovered?: readonly UncoveredChange[] }>): string | null {
  const boxed = (overview.uncovered ?? []).filter(item => item.roi.width > 0 && item.roi.height > 0);
  const changed = boxed.filter(item => item.changedPixels > 0);
  const flagged = boxed.filter(item => item.changedPixels === 0);
  if (!changed.length && !flagged.length) return null;
  const { width, height } = overview.after;
  const boxText = (item: UncoveredChange) => {
    const box = pixelRectToNormRect(item.roi, width, height);
    return `${box.left},${box.top},${box.right},${box.bottom}`;
  };
  const changedSlots = Math.min(changed.length, REVIEW_UNCOVERED_LISTED - Math.min(flagged.length, Math.floor(REVIEW_UNCOVERED_LISTED / 2)));
  const listed = [...changed].sort((a, b) => b.changedPixels - a.changedPixels).slice(0, changedSlots)
    .map(item => `${boxText(item)} (${item.changedPixels} px)`);
  const flaggedListed = flagged.slice(0, REVIEW_UNCOVERED_LISTED - listed.length).map(boxText);
  const more = changed.length + flagged.length - listed.length - flaggedListed.length;
  const tail = more > 0 ? `; and ${more} more` : '';
  if (!flaggedListed.length) return `Changed regions no attached crop shows at 1:1 (check them on overview-after): ${listed.join('; ')}${tail}.`;
  if (!listed.length) return `Flagged spots no attached crop shows at 1:1, unchanged outside the crops (check them on overview-after): ${flaggedListed.join('; ')}${tail}.`;
  return `Changed regions no attached crop shows at 1:1 (check them on overview-after): ${listed.join('; ')}; flagged spots unchanged outside the crops: ${flaggedListed.join('; ')}${tail}.`;
}

export const DEFECT_ONLY_REVIEW_INSTRUCTIONS = [
  'Return only visible edit defects or uncertainty about a required check in findings. Omit passed checks and flaws already visible identically in before or the unchanged control. Use findings=[] when clear.',
  'For each finding copy the layer ID into l. Put the box in b as [left, top, right, bottom] on the full draft’s 0..10000 grid or null when permitted. Give one short note in n.',
  'Use three letters in d: primitive (e edit-effect, s seam, p protected-detail, t surface, c composition, i intent), aspect (w where, o what, i intent), result (f fail, u unclear). For example, swf means a clear seam-location defect.',
  'Grade each finding in s. s=c critical: the target is unedited or destroyed, or protected hardware, lettering or a person is damaged.',
  's=j major: a ghost, halo, seam or smear visible at normal viewing size.',
  's=m minor: a subtle pixel-level nit visible only when zoomed to 200%.',
  'Set a=1 when another edit of that layer could fix it, a=0 when it is a judgement call or a limit of the photo. Set p=1 when the same flaw is already visible in before or the unchanged control, else p=0.',
].join(' ');

/**
 * Builds the single-turn review payload for one of the three D5/KT4 arms while enforcing the 10-preview cap.
 */
export function buildReviewPromptPayload(
  overview: ReviewOverview,
  crops: readonly CropPair[],
  intent: readonly LayerIntent[],
  options: BuildReviewPromptOptions = {},
): ReviewPromptPayload {
  const arm = options.arm ?? DEFAULT_REVIEW_PROMPT_ARM;
  const overviewCount = options.hasReference ? 3 : 2;
  const maxPairs = options.packedCropPairs
    ? GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS - overviewCount
    : generalImageVerificationMaxCropPairs(Boolean(options.hasReference));
  const filtered = arm === 'matched-pairs-only'
    ? crops.filter(crop => crop.reason !== 'control')
    : crops;
  const diet = arm !== 'four-up-strip' && options.packedCropPairs && overview.aligned && options.previewDiet !== false
    ? reviewPreviewDiet(overview, filtered.slice(0, maxPairs))
    : null;
  const attached = diet ? diet.crops : filtered.slice(0, maxPairs);
  const previewCount = arm === 'four-up-strip'
    ? Math.min(GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS, overviewCount + Math.min(4, attached.length))
    : Math.min(GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS, overviewCount + attached.length * (options.packedCropPairs ? 1 : 2));

  const hasControl = attached.some(crop => crop.reason === 'control');
  const armGuidance = arm === 'matched-pairs-control'
    ? hasControl
      ? 'Compare the before/after overview and EVERY attached 1:1 native before/after crop pair against the layer intent. An unchanged control crop outside the edit is attached: pre-existing flaws already visible in before or matching the control crop are NOT edit defects.'
      : 'Compare the before/after overview and EVERY attached 1:1 native before/after crop pair against the layer intent. Ignore flaws already present identically in before.'
    : arm === 'matched-pairs-only'
      ? 'Compare the before/after overview and EVERY attached 1:1 native before/after crop pair against the layer intent. Locate each reported defect with a tight 0..10000 box.'
      : 'Inspect the 4-panel native strip alongside the before/after overview against the layer intent. Locate each reported defect with a tight 0..10000 box.';

  const openVisualChecks = (options.checks ?? []).filter(check => !check.deterministic);
  const checkLines = openVisualChecks.map(
    check => `- [${check.layerId} / ${check.primitive}] ${check.description}`,
  );
  const intentLines = intent.map(item => `- [${item.layerId}] ${item.say}`);
  const cropLines = attached.map(crop =>
    `- ${crop.id} (layer=${crop.layerId}, reason=${crop.reason}, box=${crop.normRect.left},${crop.normRect.top},${crop.normRect.right},${crop.normRect.bottom})`,
  );
  const instructions = [
    'Single-turn visual review (no inspection calls). Be strict on real introduced or missed defects at 1:1, and disciplined against false alarms on clean edits.',
    armGuidance,
    DEFECT_ONLY_REVIEW_INSTRUCTIONS,
    'Primitive rubric (use result code f only for a clear visible defect, with a tight 0..10000 box):',
    '- edit-effect: fail for skipped targets, faint mark/text/shadow ghosts, or unedited pockets inside the target (e.g. unrecolored vent/mesh patches).',
    '- seam: fail for old-colour halos or fringes along edges or around hardware/locks/handles, jagged/aliased cutout edges, colour spill outside the target, or hard unfeathered tonal/shadow cutoff lines.',
    '- protected-detail: fail for colour bleed, jagged mask bites, blur, or smearing on untouched hardware, handles, locks, labels, lettering, people, or background.',
    '- surface: fail for blotchy/smeared inpainting, broken repeating textures, artificial speckles/banding/clipped white highlight streaks, or soft/blurry upscaled detail.',
    '- composition: fail for visibly off-centre framing, uneven/clipped margins, residual vertical tilt, or broken cutout silhouettes.',
    '- intent: fail when the visible edit applied the wrong colour/direction/padding or missed a requested clause.',
    'Calibration discipline: Do NOT invent hypothetical flaws on clean edits—natural shading, original camera grain, pre-existing source imperfections, and requested colour/tone changes are PASS. Conversely, do NOT overlook localized 1:1 defects (2–4 px halos/fringes, faint ghost outlines, jagged handle edges, unrecolored pockets, blurry upscaled features) just because the overview looks acceptable.',
    'Use aspect w for mask/boundary/halo/spill/placement faults, o for ghost/texture/speckle/blur/blending faults, or i for wrong target/colour/direction or missed clauses.',
    ...(intentLines.length > 0 ? ['Layer intent:', ...intentLines] : []),
    ...(options.goalParts?.length ? [
      'Requested parts, in the person’s words. Decide yes or no for each: is it visibly done on overview-after? For every no, return a finding on its layer with d="iif", s="j", a=1 and a note naming the part.',
      ...options.goalParts.map(part => `- [${part.layerId}] "${part.quote}"`),
    ] : []),
    ...(checkLines.length > 0 ? ['Open checks:', ...checkLines] : []),
    ...(overview.measurements?.length ? ['Device measurements (visual quality still requires review):', ...overview.measurements] : []),
    ...(cropLines.length > 0 ? ['Attached native crops:', ...cropLines] : []),
    ...[uncoveredChangesLine(overview)].filter((line): line is string => line !== null),
  ].join('\n');

  return Object.freeze({
    arm,
    instructions,
    overview: Object.freeze({
      beforeWidth: overview.before.width,
      beforeHeight: overview.before.height,
      afterWidth: overview.after.width,
      afterHeight: overview.after.height,
      maxEdge: Math.min(diet ? diet.overviewEdge : overview.maxEdge, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE),
    }),
    crops: Object.freeze(attached.map(crop => Object.freeze({
      id: crop.id,
      layerId: crop.layerId,
      reason: crop.reason,
      normRect: crop.normRect,
      roi: crop.roi,
    }))),
    intent: Object.freeze([...intent]),
    checks: Object.freeze([...(options.checks ?? [])]),
    previewCount,
    schema: { type: 'object', additionalProperties: false, required: ['findings'], properties: { findings: reviewDefectArraySchema() } },
  });
}

export interface ReviewModelFinding {
  readonly layerId: string;
  readonly primitive: Primitive;
  readonly about: DoubtAbout;
  readonly result: 'pass' | 'fail' | 'unclear';
  readonly box: NormRect | null;
  readonly preExisting: boolean;
  readonly matchesControl: boolean;
  readonly note: string;
  /** Present only when the reply graded it; read with `findingSeverity`. */
  readonly severity?: ReviewSeverity;
  /** Present only when the reply said so; read with `findingActionable`. */
  readonly actionable?: boolean;
}

export function findingSeverity(finding: Readonly<{ severity?: ReviewSeverity }>): ReviewSeverity {
  return finding.severity ?? 'major';
}

export function findingActionable(finding: Readonly<{ actionable?: boolean }>): boolean {
  return finding.actionable !== false;
}

function parseNormRect(value: unknown): NormRect | null {
  const raw = readExactDataRecord(value, { required: ['left', 'top', 'right', 'bottom'] });
  if (!raw) return null;
  const { left, top, right, bottom } = raw;
  if (
    typeof left !== 'number' || typeof top !== 'number' || typeof right !== 'number' || typeof bottom !== 'number'
    || ![left, top, right, bottom].every(Number.isSafeInteger)
    || left < 0 || top < 0 || right > NORM_RECT_GRID || bottom > NORM_RECT_GRID
    || left >= right || top >= bottom
  ) {
    return null;
  }
  return Object.freeze({ left, top, right, bottom });
}

/** Strictly parses a single-turn model review response; returns `null` on any schema violation (fail-closed). */
export function parseReviewModelResponse(
  value: unknown,
  allowedLayerIds?: readonly string[],
): readonly ReviewModelFinding[] | null {
  const envelope = readExactDataRecord(value, { required: ['findings'] });
  if (!envelope) return null;
  const rows = readDenseDataArray(envelope.findings, MAX_REVIEW_FINDINGS);
  if (!rows) return null;
  const allowedSet = allowedLayerIds ? new Set(allowedLayerIds) : null;
  const parsed: ReviewModelFinding[] = [];
  for (const entry of rows) {
    const defect = readExactDataRecord(entry, { required: DEFECT_FIELDS, optional: DEFECT_OPTIONAL_FIELDS });
    // Worker adapters normalize replies before the controller sees them. Saved replies use that
    // same expanded shape and still need control subtraction when replayed.
    let row: Record<string, unknown> | null;
    if (defect) {
      if (typeof defect.d !== 'string' || !DEFECT_CODES.includes(defect.d)) return null;
      const coords = defect.b === null ? null : readDenseDataArray(defect.b, 4);
      if (defect.b !== null && coords?.length !== 4) return null;
      if ((defect.s !== undefined && (typeof defect.s !== 'string' || !Object.hasOwn(DEFECT_SEVERITIES, defect.s)))
        || (defect.a !== undefined && defect.a !== 0 && defect.a !== 1)
        || (defect.p !== undefined && defect.p !== 0 && defect.p !== 1)) return null;
      row = {
        layerId: defect.l, note: defect.n,
        primitive: DEFECT_PRIMITIVES[defect.d[0] as keyof typeof DEFECT_PRIMITIVES],
        about: DEFECT_ASPECTS[defect.d[1] as keyof typeof DEFECT_ASPECTS],
        result: DEFECT_RESULTS[defect.d[2] as keyof typeof DEFECT_RESULTS],
        box: coords ? { left: coords[0], top: coords[1], right: coords[2], bottom: coords[3] } : null,
        preExisting: defect.p === 1, matchesControl: false,
        ...(defect.s !== undefined ? { severity: DEFECT_SEVERITIES[defect.s as keyof typeof DEFECT_SEVERITIES] } : {}),
        ...(defect.a !== undefined ? { actionable: defect.a === 1 } : {}),
      };
    } else {
      row = readExactDataRecord(entry, { required: LEGACY_FINDING_FIELDS, optional: LEGACY_OPTIONAL_FIELDS });
      if (!row || typeof row.preExisting !== 'boolean' || typeof row.matchesControl !== 'boolean') return null;
      if ((row.severity !== undefined && !REVIEW_SEVERITIES.includes(row.severity as ReviewSeverity))
        || (row.actionable !== undefined && typeof row.actionable !== 'boolean')) return null;
    }
    if (
      typeof row.layerId !== 'string' || !row.layerId.trim() || row.layerId.length > 64
      || (allowedSet && !allowedSet.has(row.layerId))
      || !isPrimitive(row.primitive)
      || (row.about !== 'where' && row.about !== 'what' && row.about !== 'intent')
      || (row.result !== 'fail' && row.result !== 'unclear' && row.result !== 'pass')
      || typeof row.note !== 'string' || !row.note.trim() || row.note.length > MAX_NOTE_LENGTH
    ) {
      return null;
    }
    const box = row.box === null ? null : parseNormRect(row.box);
    if (row.box !== null && !box) return null;
    parsed.push(Object.freeze({
      layerId: row.layerId.trim(),
      primitive: row.primitive,
      about: row.about,
      result: row.result,
      box,
      preExisting: row.preExisting === true,
      matchesControl: row.matchesControl === true,
      note: row.note.trim(),
      ...(row.severity !== undefined ? { severity: row.severity as ReviewSeverity } : {}),
      ...(typeof row.actionable === 'boolean' ? { actionable: row.actionable } : {}),
    }));
  }
  return Object.freeze(parsed);
}

// ── 3. Control Subtraction and Evidence Crops ──────────────────────────────────
export type ControlSubtractionReason =
  | 'model-preexisting'
  | 'matches-control'
  | 'unchanged-box'
  | 'inside-control-crop';

export interface ControlSubtractionResult {
  readonly kept: readonly ReviewModelFinding[];
  readonly dropped: readonly Readonly<{ finding: ReviewModelFinding; reason: ControlSubtractionReason }>[];
}

function normRectInside(inner: NormRect, outer: NormRect): boolean {
  return inner.left >= outer.left && inner.top >= outer.top && inner.right <= outer.right && inner.bottom <= outer.bottom;
}

export function measureFindingRegionDelta(before: Raster, after: Raster, box: NormRect, padPx = 8) {
  if (before.width !== after.width || before.height !== after.height) return null;
  const pixelBox = normRectToPixelRect(box, before.width, before.height);
  if (pixelBox.width < 1 || pixelBox.height < 1) return null;
  const left = Math.max(0, pixelBox.x - padPx);
  const top = Math.max(0, pixelBox.y - padPx);
  const right = Math.min(before.width, pixelBox.x + pixelBox.width + padPx);
  const bottom = Math.min(before.height, pixelBox.y + pixelBox.height + padPx);
  let maxDelta = 0;
  let changedPixelsGt3 = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let offset = (y * before.width + left) * 4; offset < (y * before.width + right) * 4; offset += 4) {
      const delta = pixelDelta(before.data, after.data, offset);
      maxDelta = Math.max(maxDelta, delta);
      if (delta > 3) changedPixelsGt3 += 1;
    }
  }
  return { maxDelta, changedPixelsGt3, area: (right - left) * (bottom - top) };
}

function pixelDelta(before: Raster['data'], after: Raster['data'], offset: number): number {
  return Math.max(
    Math.abs(before[offset]! - after[offset]!),
    Math.abs(before[offset + 1]! - after[offset + 1]!),
    Math.abs(before[offset + 2]! - after[offset + 2]!),
    Math.abs(before[offset + 3]! - after[offset + 3]!),
  );
}

export function changedPixelBoundingBox(before: Raster, after: Raster, threshold: number): PixelRect | null {
  const { width, height } = before;
  if (width !== after.width || height !== after.height) return null;
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixelDelta(before.data, after.data, (y * width + x) * 4) <= threshold) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = y + 1;
    }
  }
  return right > left ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

/** Maps all repair changes to 1:1 review pairs and keeps collateral changes separate from the repair. */
export function repairReviewCrops(request: DeltaReviewRequest, after: Raster, maxEdge: number): readonly PixelRect[] {
  const { width, height } = after;
  const padding = 8;
  const tileWidth = Math.floor(maxEdge / 2) - 2 * padding;
  const tileHeight = maxEdge - 2 * padding;
  const expected = request.expectedBox && normRectToPixelRect(request.expectedBox, width, height);
  const crops: PixelRect[] = [];
  const addCrop = (rect: PixelRect) => {
    const x = Math.max(0, rect.x - padding), y = Math.max(0, rect.y - padding);
    const right = Math.min(width, rect.x + rect.width + padding);
    const bottom = Math.min(height, rect.y + rect.height + padding);
    if (crops.some(prior => x >= prior.x && y >= prior.y
      && right <= prior.x + prior.width && bottom <= prior.y + prior.height)) return;
    crops.push({ x, y, width: right - x, height: bottom - y });
  };
  for (const box of [request.expectedBox, ...request.affected.map(finding => finding.box)]) {
    if (!box) continue;
    const rect = normRectToPixelRect(box, width, height);
    for (let y = rect.y; y < rect.y + rect.height; y += tileHeight) {
      for (let x = rect.x; x < rect.x + rect.width; x += tileWidth) {
        addCrop({ x, y, width: Math.min(tileWidth, rect.x + rect.width - x), height: Math.min(tileHeight, rect.y + rect.height - y) });
      }
    }
  }
  for (let y = 0; y < height; y += tileHeight) {
    for (let x = 0; x < width; x += tileWidth) {
      const right = Math.min(width, x + tileWidth), bottom = Math.min(height, y + tileHeight);
      let minX = right, minY = bottom, maxX = -1, maxY = -1;
      for (let py = y; py < bottom; py += 1) {
        const expectedRow = expected && py >= expected.y && py < expected.y + expected.height;
        for (let px = x; px < right; px += 1) {
          if (expectedRow && px >= expected.x && px < expected.x + expected.width) continue;
          if (!pixelDelta(request.previous.data, after.data, (py * width + px) * 4)) continue;
          minX = Math.min(minX, px);
          minY = Math.min(minY, py);
          maxX = Math.max(maxX, px);
          maxY = py;
        }
      }
      if (maxX >= minX) addCrop({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
    }
  }
  return crops;
}

/**
 * Drops pre-existing photo flaws from reviewer findings (D5 control subtraction).
 * Never drops `'edit-effect'` or `'intent'` failures because an unchanged region is a valid missed-edit defect.
 */
export function subtractControlFlaws(
  findings: readonly ReviewModelFinding[],
  input: Readonly<{ before?: Raster; after?: Raster; crops: readonly CropPair[]; exactChange?: boolean }>,
): ControlSubtractionResult {
  const controlCrops = input.crops.filter(crop => crop.reason === 'control');
  const kept: ReviewModelFinding[] = [];
  const dropped: { finding: ReviewModelFinding; reason: ControlSubtractionReason }[] = [];

  for (const finding of findings) {
    if (finding.result === 'pass') {
      kept.push(finding);
      continue;
    }
    const canBePreExisting = finding.primitive !== 'edit-effect' && finding.primitive !== 'intent';
    if (canBePreExisting && finding.preExisting) {
      dropped.push(Object.freeze({ finding, reason: 'model-preexisting' as const }));
      continue;
    }
    if (canBePreExisting && finding.matchesControl) {
      dropped.push(Object.freeze({ finding, reason: 'matches-control' as const }));
      continue;
    }
    if (canBePreExisting && finding.box) {
      if (controlCrops.some(crop => normRectInside(finding.box!, crop.normRect))) {
        dropped.push(Object.freeze({ finding, reason: 'inside-control-crop' as const }));
        continue;
      }
      if (input.before && input.after) {
        // An unchanged edge can become a visible seam when the adjacent pixel changes.
        const seam = finding.primitive === 'seam';
        const maxDelta = measureFindingRegionDelta(input.before, input.after, finding.box, seam ? 1 : 0)?.maxDelta ?? null;
        if (maxDelta !== null && maxDelta <= (seam || input.exactChange ? 0 : CONTROL_UNCHANGED_MAX_DELTA)) {
          dropped.push(Object.freeze({ finding, reason: 'unchanged-box' as const }));
          continue;
        }
      }
    }
    kept.push(finding);
  }

  return Object.freeze({ kept: Object.freeze(kept), dropped: Object.freeze(dropped) });
}
// ── 4. Calibration and Primitive Gates ─────────────────────────────────────────

/** Precision/recall calibration record for one primitive or `(primitive × layerKind)` cell (D4). */
export interface PrimitiveCalibrationMetrics {
  readonly precision: number;
  readonly recall: number;
  readonly support: number;
  /** Optional real-only vs forged-only metrics to enforce D4's >10 pp negative-disagreement reverse rule. */
  readonly realPrecision?: number;
  readonly realRecall?: number;
  readonly realSupport?: number;
  readonly realSpecificity?: number;
  readonly forgedPrecision?: number;
  readonly forgedRecall?: number;
  readonly forgedSupport?: number;
  readonly forgedSpecificity?: number;
}

export interface PrimitiveCalibrationTable {
  readonly overall: Readonly<Partial<Record<Primitive, PrimitiveCalibrationMetrics>>>;
  readonly byLayerKind: Readonly<Partial<Record<ReviewLayerKind, Readonly<Partial<Record<Primitive, PrimitiveCalibrationMetrics>>>>>>;
  /** Share of consensus-pass drafts marked `clean`; if below `D3_MIN_CLEAN_COVERAGE` (0.50), D3 reverses to binary. */
  readonly cleanCoverageRate?: number;
}

/** Fail-closed default calibration table (all review primitives advisory until KT4 populates proven cells). */
export const EMPTY_PRIMITIVE_CALIBRATION: PrimitiveCalibrationTable = Object.freeze({
  overall: Object.freeze({}),
  byLayerKind: Object.freeze({}),
});

/**
 * Archived two-family consensus calibration over 217 unique DEV drafts (1,578 Sol + Gemini rejudges,
 * real consensus labels only per KT0). Only `surface × patch-generative` clears both D4 bars
 * (overall >= 85% P/R and kind >= 75% P/R); all other cells remain advisory until KT4 live replay.
 */
export const ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION: PrimitiveCalibrationTable = Object.freeze({
  overall: Object.freeze({
    'edit-effect': Object.freeze({ precision: 8 / 16, recall: 8 / 8, support: 48, realPrecision: 8 / 16, realRecall: 8 / 8, realSupport: 48, realSpecificity: 32 / 40 }),
    seam: Object.freeze({ precision: 15 / 18, recall: 15 / 15, support: 32, realPrecision: 15 / 18, realRecall: 15 / 15, realSupport: 32, realSpecificity: 14 / 17 }),
    'protected-detail': Object.freeze({ precision: 56 / 68, recall: 56 / 56, support: 229, realPrecision: 56 / 68, realRecall: 56 / 56, realSupport: 229, realSpecificity: 161 / 173 }),
    surface: Object.freeze({ precision: 52 / 55, recall: 52 / 53, support: 61, realPrecision: 52 / 55, realRecall: 52 / 53, realSupport: 61, realSpecificity: 5 / 8 }),
  }),
  byLayerKind: Object.freeze({
    'patch-inpaint': Object.freeze({
      'edit-effect': Object.freeze({ precision: 8 / 16, recall: 8 / 8, support: 48, realPrecision: 8 / 16, realRecall: 8 / 8, realSupport: 48, realSpecificity: 32 / 40 }),
      'protected-detail': Object.freeze({ precision: 39 / 47, recall: 39 / 39, support: 92, realPrecision: 39 / 47, realRecall: 39 / 39, realSupport: 92, realSpecificity: 45 / 53 }),
      seam: Object.freeze({ precision: 7 / 10, recall: 7 / 7, support: 24, realPrecision: 7 / 10, realRecall: 7 / 7, realSupport: 24, realSpecificity: 14 / 17 }),
    }),
    'patch-generative': Object.freeze({
      'protected-detail': Object.freeze({ precision: 1 / 2, recall: 1 / 1, support: 50, realPrecision: 1 / 2, realRecall: 1 / 1, realSupport: 50, realSpecificity: 48 / 49 }),
      seam: Object.freeze({ precision: 8 / 8, recall: 8 / 8, support: 8, realPrecision: 8 / 8, realRecall: 8 / 8, realSupport: 8 }),
      surface: Object.freeze({ precision: 45 / 45, recall: 45 / 46, support: 46, realPrecision: 45 / 45, realRecall: 45 / 46, realSupport: 46 }),
    }),
    'patch-op': Object.freeze({
      'protected-detail': Object.freeze({ precision: 10 / 12, recall: 10 / 10, support: 38, realPrecision: 10 / 12, realRecall: 10 / 10, realSupport: 38, realSpecificity: 26 / 28 }),
      surface: Object.freeze({ precision: 5 / 8, recall: 5 / 5, support: 13, realPrecision: 5 / 8, realRecall: 5 / 5, realSupport: 13, realSpecificity: 5 / 8 }),
    }),
    'reframe-frame': Object.freeze({
      'protected-detail': Object.freeze({ precision: 6 / 7, recall: 6 / 6, support: 48, realPrecision: 6 / 7, realRecall: 6 / 6, realSupport: 48, realSpecificity: 41 / 42 }),
    }),
    'reframe-upscale': Object.freeze({
      surface: Object.freeze({ precision: 2 / 2, recall: 2 / 2, support: 2, realPrecision: 2 / 2, realRecall: 2 / 2, realSupport: 2 }),
    }),
  }),
  cleanCoverageRate: 27 / 33,
});

/**
 * Dual-bar D4 calibration table combining the 169-case Truth Factory forged calibration
 * (matched-pairs-control arm, real DEV shop photos, graded mild/moderate/severe defects)
 * with the saved two-family DEV consensus archive (217 unique drafts, 1,578 Sol + Gemini votes).
 *
 * Cells clearing BOTH the D4 forged bars AND saved two-family consensus agreement (gating):
 * - `surface × patch-generative` (forged 100%/100% n=9; real 100%/97.8% n=46)
 * - `protected-detail × patch-op` (forged 100%/100% n=13; real 83.3%/100% n=38, overall neg gap 6.9 pp)
 * - `protected-detail × patch-inpaint` (forged 100%/100% n=16; real 83.0%/100% n=92, overall neg gap 6.9 pp)
 *
 * All other cells remain fail-closed advisory until real consensus confirms them within D4 bars.
 */
export const CALIBRATED_PRIMITIVE_CALIBRATION: PrimitiveCalibrationTable = Object.freeze({
  overall: Object.freeze({
    'edit-effect': Object.freeze({
      precision: 14 / 15, recall: 14 / 15, support: 54,
      forgedPrecision: 14 / 15, forgedRecall: 14 / 15, forgedSupport: 54, forgedSpecificity: 38 / 39,
      realPrecision: 8 / 16, realRecall: 8 / 8, realSupport: 48, realSpecificity: 32 / 40,
    }),
    seam: Object.freeze({
      precision: 29 / 29, recall: 29 / 30, support: 76,
      forgedPrecision: 29 / 29, forgedRecall: 29 / 30, forgedSupport: 76, forgedSpecificity: 46 / 46,
      realPrecision: 15 / 18, realRecall: 15 / 15, realSupport: 32, realSpecificity: 14 / 17,
    }),
    'protected-detail': Object.freeze({
      precision: 21 / 21, recall: 21 / 21, support: 65,
      forgedPrecision: 21 / 21, forgedRecall: 21 / 21, forgedSupport: 65, forgedSpecificity: 44 / 44,
      realPrecision: 56 / 68, realRecall: 56 / 56, realSupport: 229, realSpecificity: 161 / 173,
    }),
    surface: Object.freeze({
      precision: 18 / 18, recall: 18 / 18, support: 62,
      forgedPrecision: 18 / 18, forgedRecall: 18 / 18, forgedSupport: 62, forgedSpecificity: 44 / 44,
      realPrecision: 52 / 55, realRecall: 52 / 53, realSupport: 61, realSpecificity: 5 / 8,
    }),
    composition: Object.freeze({
      precision: 9 / 10, recall: 9 / 9, support: 23,
      forgedPrecision: 9 / 10, forgedRecall: 9 / 9, forgedSupport: 23, forgedSpecificity: 13 / 14,
    }),
    intent: Object.freeze({
      precision: 15 / 15, recall: 15 / 18, support: 76,
      forgedPrecision: 15 / 15, forgedRecall: 15 / 18, forgedSupport: 76, forgedSpecificity: 58 / 58,
    }),
  }),
  byLayerKind: Object.freeze({
    adjust: Object.freeze({
      'edit-effect': Object.freeze({ precision: 1, recall: 1, support: 9, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1 }),
      'protected-detail': Object.freeze({ precision: 1, recall: 1, support: 9, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1 }),
      surface: Object.freeze({ precision: 1, recall: 1, support: 9, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1 }),
      intent: Object.freeze({ precision: 1, recall: 1, support: 9, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1 }),
    }),
    'patch-fill': Object.freeze({
      seam: Object.freeze({ precision: 1, recall: 1, support: 12, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 12, forgedSpecificity: 1 }),
      'protected-detail': Object.freeze({ precision: 1, recall: 1, support: 9, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1 }),
      intent: Object.freeze({ precision: 1, recall: 1, support: 9, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1 }),
    }),
    'patch-generative': Object.freeze({
      'edit-effect': Object.freeze({ precision: 1, recall: 1, support: 9, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1 }),
      seam: Object.freeze({
        precision: 1, recall: 1, support: 9,
        forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1,
        realPrecision: 8 / 8, realRecall: 8 / 8, realSupport: 8,
      }),
      'protected-detail': Object.freeze({
        precision: 1, recall: 1, support: 9,
        forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1,
        realPrecision: 1 / 2, realRecall: 1 / 1, realSupport: 50, realSpecificity: 48 / 49,
      }),
      surface: Object.freeze({
        precision: 1, recall: 1, support: 9,
        forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1,
        realPrecision: 45 / 45, realRecall: 45 / 46, realSupport: 46,
      }),
      intent: Object.freeze({ precision: 1, recall: 1, support: 9, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1 }),
    }),
    'patch-inpaint': Object.freeze({
      'edit-effect': Object.freeze({
        precision: 1, recall: 1, support: 16,
        forgedPrecision: 1, forgedRecall: 1, forgedSupport: 16, forgedSpecificity: 1,
        realPrecision: 8 / 16, realRecall: 8 / 8, realSupport: 48, realSpecificity: 32 / 40,
      }),
      seam: Object.freeze({
        precision: 1, recall: 1, support: 19,
        forgedPrecision: 1, forgedRecall: 1, forgedSupport: 19, forgedSpecificity: 1,
        realPrecision: 7 / 10, realRecall: 7 / 7, realSupport: 24, realSpecificity: 14 / 17,
      }),
      'protected-detail': Object.freeze({
        precision: 1, recall: 1, support: 16,
        forgedPrecision: 1, forgedRecall: 1, forgedSupport: 16, forgedSpecificity: 1,
        realPrecision: 39 / 47, realRecall: 39 / 39, realSupport: 92, realSpecificity: 45 / 53,
      }),
      surface: Object.freeze({ precision: 1, recall: 1, support: 16, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 16, forgedSpecificity: 1 }),
      intent: Object.freeze({ precision: 1, recall: 1, support: 13, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 13, forgedSpecificity: 1 }),
    }),
    'patch-op': Object.freeze({
      'edit-effect': Object.freeze({ precision: 1, recall: 2 / 3, support: 13, forgedPrecision: 1, forgedRecall: 2 / 3, forgedSupport: 13, forgedSpecificity: 1 }),
      seam: Object.freeze({ precision: 1, recall: 1, support: 16, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 16, forgedSpecificity: 1 }),
      'protected-detail': Object.freeze({
        precision: 1, recall: 1, support: 13,
        forgedPrecision: 1, forgedRecall: 1, forgedSupport: 13, forgedSpecificity: 1,
        realPrecision: 10 / 12, realRecall: 10 / 10, realSupport: 38, realSpecificity: 26 / 28,
      }),
      surface: Object.freeze({
        precision: 1, recall: 1, support: 13,
        forgedPrecision: 1, forgedRecall: 1, forgedSupport: 13, forgedSpecificity: 1,
        realPrecision: 5 / 8, realRecall: 5 / 5, realSupport: 13, realSpecificity: 5 / 8,
      }),
      intent: Object.freeze({ precision: 1, recall: 1, support: 13, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 13, forgedSpecificity: 1 }),
    }),
    'reframe-frame': Object.freeze({
      seam: Object.freeze({ precision: 1, recall: 5 / 6, support: 15, forgedPrecision: 1, forgedRecall: 5 / 6, forgedSupport: 15, forgedSpecificity: 1 }),
      'protected-detail': Object.freeze({
        precision: 6 / 7, recall: 6 / 6, support: 48,
        realPrecision: 6 / 7, realRecall: 6 / 6, realSupport: 48, realSpecificity: 41 / 42,
      }),
      composition: Object.freeze({ precision: 6 / 7, recall: 1, support: 15, forgedPrecision: 6 / 7, forgedRecall: 1, forgedSupport: 15, forgedSpecificity: 8 / 9 }),
    }),
    'reframe-straighten': Object.freeze({
      composition: Object.freeze({ precision: 1, recall: 1, support: 8, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 8, forgedSpecificity: 1 }),
    }),
    'reframe-upscale': Object.freeze({
      'protected-detail': Object.freeze({ precision: 1, recall: 1, support: 9, forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1 }),
      surface: Object.freeze({
        precision: 1, recall: 1, support: 9,
        forgedPrecision: 1, forgedRecall: 1, forgedSupport: 9, forgedSpecificity: 1,
        realPrecision: 2 / 2, realRecall: 2 / 2, realSupport: 2,
      }),
    }),
  }),
  cleanCoverageRate: 27 / 33,
});

/**
 * Dual-bar D4 gating is now the default: cells with both forged and saved two-family consensus metrics
 * must clear the D4 forged bars and agree with saved consensus within `D4_FORGED_REAL_MAX_GAP` (10 pp),
 * falling back to real consensus only when forged and real negatives disagree by more than 10 pp.
 */
export const KT0_REAL_ONLY_GATING = false;

export interface PrimitiveGatingDecision {
  readonly gating: boolean;
  readonly usedRealOnly: boolean;
  readonly reason: string;
}

interface BarEvaluation {
  readonly passed: boolean;
  readonly usedRealOnly: boolean;
  readonly reason: string;
}

function evaluateD4Bar(
  metrics: PrimitiveCalibrationMetrics,
  minSupport: number,
  bar: number,
  label: string,
  requireRealKindBar = false,
): BarEvaluation {
  const hasForged = metrics.forgedPrecision !== undefined && metrics.forgedRecall !== undefined;
  const hasReal = metrics.realPrecision !== undefined && metrics.realRecall !== undefined;

  if (hasForged) {
    const forgedSupport = metrics.forgedSupport ?? metrics.support;
    if (forgedSupport < minSupport) {
      return {
        passed: false,
        usedRealOnly: false,
        reason: `${label} forged support (${forgedSupport}) is below ${minSupport}.`,
      };
    }
    if (metrics.forgedPrecision! < bar || metrics.forgedRecall! < bar) {
      return {
        passed: false,
        usedRealOnly: false,
        reason: `${label} forged P=${(metrics.forgedPrecision! * 100).toFixed(1)}% R=${(metrics.forgedRecall! * 100).toFixed(1)}% is below ${Math.round(bar * 100)}%.`,
      };
    }
    if (!hasReal) {
      return {
        passed: false,
        usedRealOnly: false,
        reason: `${label} has no saved two-family consensus metrics to confirm forged calibration.`,
      };
    }
    const realSupport = metrics.realSupport ?? metrics.support;
    if (realSupport < minSupport) {
      return {
        passed: false,
        usedRealOnly: true,
        reason: `${label} saved two-family consensus support (${realSupport}) is below ${minSupport}.`,
      };
    }
    // D4 compares forged and real negatives (specificity = TN / (TN + FP)) when available, falling back to precision.
    const negGap = metrics.forgedSpecificity !== undefined && metrics.realSpecificity !== undefined
      ? Math.abs(metrics.forgedSpecificity - metrics.realSpecificity)
      : Math.abs(metrics.forgedPrecision! - metrics.realPrecision!);
    const recallGap = Math.abs(metrics.forgedRecall! - metrics.realRecall!);
    if (negGap > D4_FORGED_REAL_MAX_GAP || recallGap > D4_FORGED_REAL_MAX_GAP) {
      if (metrics.realPrecision! < bar || metrics.realRecall! < bar) {
        return {
          passed: false,
          usedRealOnly: true,
          reason: `${label} forged/real disagreement exceeds 10 pp and real P=${(metrics.realPrecision! * 100).toFixed(1)}% R=${(metrics.realRecall! * 100).toFixed(1)}% is below ${Math.round(bar * 100)}%.`,
        };
      }
      return {
        passed: true,
        usedRealOnly: true,
        reason: `${label} cleared real two-family consensus bar under D4 >10 pp reverse rule.`,
      };
    }
    if (requireRealKindBar && (metrics.realPrecision! < bar || metrics.realRecall! < bar)) {
      return {
        passed: false,
        usedRealOnly: true,
        reason: `${label} real consensus P=${(metrics.realPrecision! * 100).toFixed(1)}% R=${(metrics.realRecall! * 100).toFixed(1)}% is below ${Math.round(bar * 100)}%.`,
      };
    }
    return {
      passed: true,
      usedRealOnly: false,
      reason: `${label} cleared forged bar and agreed with saved two-family consensus.`,
    };
  }

  if (hasReal) {
    const realSupport = metrics.realSupport ?? metrics.support;
    if (realSupport < minSupport) {
      return {
        passed: false,
        usedRealOnly: true,
        reason: `${label} real support (${realSupport}) is below ${minSupport}.`,
      };
    }
    if (metrics.realPrecision! < bar || metrics.realRecall! < bar) {
      return {
        passed: false,
        usedRealOnly: true,
        reason: `${label} real P=${(metrics.realPrecision! * 100).toFixed(1)}% R=${(metrics.realRecall! * 100).toFixed(1)}% is below ${Math.round(bar * 100)}%.`,
      };
    }
    return {
      passed: true,
      usedRealOnly: true,
      reason: `${label} cleared real two-family consensus bar.`,
    };
  }

  if (metrics.support < minSupport) {
    return {
      passed: false,
      usedRealOnly: false,
      reason: `${label} support (${metrics.support}) is below ${minSupport}.`,
    };
  }
  if (metrics.precision < bar || metrics.recall < bar) {
    return {
      passed: false,
      usedRealOnly: false,
      reason: `${label} P=${(metrics.precision * 100).toFixed(1)}% R=${(metrics.recall * 100).toFixed(1)}% is below ${Math.round(bar * 100)}%.`,
    };
  }
  return {
    passed: true,
    usedRealOnly: false,
    reason: `${label} cleared D4 bar.`,
  };
}

/**
 * Evaluates D4 gating eligibility for one `(primitive, layerKind)` pair:
 * requires >= 85% precision and recall overall AND >= 75% precision and recall for that layer kind.
 * When forged calibration metrics are supplied, requires both forged D4 bars AND agreement with the
 * saved two-family consensus drafts (falling back to real consensus only when gap > 10 pp).
 */
export function isPrimitiveGatingForKind(
  primitive: Primitive,
  layerKind: ReviewLayerKind,
  table: PrimitiveCalibrationTable,
): PrimitiveGatingDecision {
  const overallRaw = table.overall[primitive];
  if (!overallRaw) {
    return Object.freeze({ gating: false, usedRealOnly: false, reason: `Primitive ${primitive} has no overall calibration.` });
  }
  const overall = evaluateD4Bar(overallRaw, D4_MIN_OVERALL_SUPPORT, D4_OVERALL_BAR, `Primitive ${primitive} overall`, false);
  if (!overall.passed) {
    return Object.freeze({
      gating: false,
      usedRealOnly: overall.usedRealOnly,
      reason: overall.reason,
    });
  }

  const kindRaw = table.byLayerKind[layerKind]?.[primitive];
  if (!kindRaw) {
    return Object.freeze({
      gating: false,
      usedRealOnly: overall.usedRealOnly,
      reason: `Primitive ${primitive} has no calibration for layer kind ${layerKind}.`,
    });
  }
  const kind = evaluateD4Bar(kindRaw, D4_MIN_KIND_SUPPORT, D4_LAYER_KIND_BAR, `Layer kind ${layerKind}/${primitive}`, true);
  // Fail-closed: if overall used forged calibration, require forged measurement for the layerKind too.
  const overallHasForged = overallRaw.forgedPrecision !== undefined && overallRaw.forgedRecall !== undefined;
  const kindHasForged = kindRaw.forgedPrecision !== undefined && kindRaw.forgedRecall !== undefined;
  if (overallHasForged && !kindHasForged) {
    return Object.freeze({
      gating: false,
      usedRealOnly: true,
      reason: `Layer kind ${layerKind}/${primitive} has no forged calibration support.`,
    });
  }
  const usedRealOnly = overall.usedRealOnly || kind.usedRealOnly;
  if (!kind.passed) {
    return Object.freeze({
      gating: false,
      usedRealOnly,
      reason: kind.reason,
    });
  }

  return Object.freeze({
    gating: true,
    usedRealOnly,
    reason: `Cleared D4 bars (${layerKind}/${primitive}).`,
  });
}
// ── 5. Doubt and Verdict Handling ──────────────────────────────────────────────

/** Converts non-passing reviewer findings into calibration-gated `Doubt` entries. */
export function reviewFindingsToDoubts(
  findings: readonly ReviewModelFinding[],
  layerKinds: Readonly<Record<string, ReviewLayerKind>>,
  calibration: PrimitiveCalibrationTable,
): readonly Doubt[] {
  const doubts: Doubt[] = [];
  for (const finding of findings) {
    if (finding.result === 'pass') continue;
    const layerKind = layerKinds[finding.layerId] ?? 'unknown';
    const decision = finding.result === 'fail'
      ? isPrimitiveGatingForKind(finding.primitive, layerKind, calibration)
      : { gating: false, usedRealOnly: false, reason: 'Unclear findings advise rather than gate.' };
    // A minor or non-actionable nit stays on the verdict (it still blocks Ready) but does not start an automatic
    // repair. Gating findings and protected-detail (people, hardware, lettering) always stay repairable.
    const autoRepair = decision.gating || finding.primitive === 'protected-detail'
      || (findingActionable(finding) && findingSeverity(finding) !== 'minor');
    doubts.push(Object.freeze({
      layerId: finding.layerId,
      primitive: finding.primitive,
      about: finding.about,
      box: finding.box,
      from: 'review' as const,
      gating: decision.gating,
      ...(finding.result === 'fail' && autoRepair ? { repairable: true as const } : {}),
      ...(finding.severity !== undefined ? { severity: finding.severity } : {}),
      ...(finding.actionable !== undefined ? { actionable: finding.actionable } : {}),
      note: finding.note,
    }));
  }
  return Object.freeze(doubts);
}

export function mergeDeltaReviewVerdict(
  request: DeltaReviewRequest,
  resolutions: readonly FindingResolution[] | undefined,
  regressions: readonly ReviewModelFinding[],
  overview: ReviewOverview,
  layerKinds: Readonly<Record<string, ReviewLayerKind>>,
  calibration: PrimitiveCalibrationTable,
): Verdict {
  const status = new Map(resolutions?.map(entry => [entry.findingId, entry.status]));
  if (!resolutions || status.size !== resolutions.length || status.size !== request.affected.length
    || request.affected.some(doubt => !status.has(doubt.findingId))) {
    return { state: 'look', doubts: request.affected, reviewIncomplete: true };
  }
  const persisted = request.affected.filter(doubt => status.get(doubt.findingId) !== 'resolved');
  const { kept } = subtractControlFlaws(regressions, {
    before: request.previous, after: overview.after, crops: [], exactChange: true,
  });
  return {
    ...synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [...persisted, ...reviewFindingsToDoubts(kept, layerKinds, calibration)], calibration }),
    worsenedFindingIds: resolutions.filter(entry => entry.status === 'worsened').map(entry => entry.findingId),
  };
}

/** The local detector supplies the defect geometry. Reviewer replies cannot enter this channel. */
export type MeasuredRepairHit = Readonly<Pick<Doubt, 'layerId' | 'primitive' | 'about' | 'note'> & { box: NormRect }>;

/**
 * Synthesizes the internal three-state D3 `Verdict` (`clean` | `look` | `partial`) from measured and reviewer doubts.
 * When `binaryFallback` is enabled (D3 reverse condition: `clean` coverage < 50% of consensus passes),
 * advisory-only doubts do not block `clean`.
 */
export function synthesizeVerdict(input: Readonly<{
  measuredDoubts: readonly Doubt[];
  detectorHits?: readonly MeasuredRepairHit[];
  reviewDoubts: readonly Doubt[];
  cannotMeet?: boolean;
  calibration?: PrimitiveCalibrationTable;
  binaryFallback?: boolean;
}>): Verdict {
  const triggered: readonly Doubt[] = (input.detectorHits ?? []).map(hit => Object.freeze({
    ...hit, from: 'measured' as const, gating: true, repairable: true as const,
  }));
  const allDoubts = Object.freeze([...triggered, ...input.measuredDoubts, ...input.reviewDoubts]);
  if (input.cannotMeet) {
    return Object.freeze({ state: 'partial' as const, doubts: allDoubts });
  }
  const useBinary = input.binaryFallback
    ?? (input.calibration?.cleanCoverageRate !== undefined && input.calibration.cleanCoverageRate < D3_MIN_CLEAN_COVERAGE);
  if (useBinary) {
    const hasGating = allDoubts.some(doubt => doubt.gating);
    return Object.freeze({
      state: hasGating ? 'partial' : 'clean',
      doubts: allDoubts,
    });
  }
  const state: VerdictState = allDoubts.length === 0 ? 'clean' : 'look';
  return Object.freeze({ state, doubts: allDoubts });
}

const SEVERITY_WEIGHT: Readonly<Record<ReviewSeverity, number>> = { minor: 1, major: 4, critical: 10 };

/** Severity-weighted doubt count; doubts without a severity weigh as major, so old verdicts keep plain count order. */
function severityWeight(verdict: Verdict): number {
  return verdict.doubts.reduce((sum, doubt) => sum + SEVERITY_WEIGHT[findingSeverity(doubt)], 0);
}

/** Order review verdicts after the flow checks for measurable regressions, which doubt counts cannot represent. */
export function compareLayerProgramVerdicts(a: Verdict, b: Verdict, options?: { readonly resolvedTargetFinding?: string }): number {
  const target = options?.resolvedTargetFinding;
  const resolvedWithoutRegression = (next: Verdict, prior: Verdict): boolean => Boolean(target
    && prior.doubts.some(doubt => doubt.findingId === target)
    && !next.doubts.some(doubt => doubt.findingId === target)
    && !next.doubts.some(doubt => ((doubt.gating && doubt.primitive !== 'seam') || doubt.primitive === 'protected-detail')
      && !prior.doubts.some(old => old.findingId === doubt.findingId && old.gating === doubt.gating)));

  const gating = (verdict: Verdict) => verdict.doubts.filter(doubt => doubt.gating).length;
  return Number(Boolean(a.reviewIncomplete)) - Number(Boolean(b.reviewIncomplete))
    || gating(a) - gating(b)
    || Number(a.state === 'partial') - Number(b.state === 'partial')
    || a.doubts.filter(d => d.primitive === 'protected-detail').length
      - b.doubts.filter(d => d.primitive === 'protected-detail').length
    || a.doubts.filter(d => d.primitive === 'intent' || d.primitive === 'edit-effect').length
      - b.doubts.filter(d => d.primitive === 'intent' || d.primitive === 'edit-effect').length
    || severityWeight(a) - severityWeight(b)
    || Number(resolvedWithoutRegression(b, a)) - Number(resolvedWithoutRegression(a, b));
}

/**
 * Orders a paid draft's verdict against the local draft's on the reviewer-decided path (a soft measured showdown loss
 * sent to the critic, `reviewerDecidesPaidShowdown`): the critic's reading decides. A review finding's `gating` flag
 * comes from the calibration of the finding's layer kind, and the two drafts are different kinds (patch-generative vs
 * patch-inpaint), so the same `surface` finding gates on the paid draft and advises on the local one. Live g-nearmiss
 * short-2/short-3 (watch cable, 2026-12-09): paid 1 major + 1 minor surface (2 gating) lost to local 4 majors (0
 * gating). Gating review findings therefore do not rank by count here. In order, the paid draft loses on:
 * an unreviewed reply; more measured gating doubts (failed checks, grounding, surgery); a `partial` state no gating
 * review finding explains (cannot-meet); a protected-detail finding the local verdict does not carry under the same
 * findingId; more critical gating review findings (the calibrated cells are the best-proven ones); more intent or
 * edit-effect findings (goal not met); then the severity weight of the critic's reading.
 */
export function compareReviewerDecidedPaidVerdicts(paid: Verdict, local: Verdict, options?: { readonly resolvedTargetFinding?: string }): number {
  const measuredGating = (verdict: Verdict) => verdict.doubts.filter(doubt => doubt.gating && doubt.from !== 'review').length;
  const unexplainedPartial = (verdict: Verdict) => Number(verdict.state === 'partial'
    && !verdict.doubts.some(doubt => doubt.gating && doubt.from === 'review'));
  const protectedDetail = (verdict: Verdict) => verdict.doubts.filter(doubt => doubt.primitive === 'protected-detail');
  const newProtectedDetail = protectedDetail(paid).some(doubt => doubt.findingId === undefined
    || !protectedDetail(local).some(old => old.findingId === doubt.findingId));
  const criticalGating = (verdict: Verdict) => verdict.doubts.filter(doubt => doubt.gating && doubt.severity === 'critical').length;
  const goalNotMet = (verdict: Verdict) => verdict.doubts.filter(doubt => doubt.primitive === 'intent' || doubt.primitive === 'edit-effect').length;
  // A doubt without a severity weighs as major when the critic wrote it and as minor otherwise (an advisory measured note).
  const readingWeight = (verdict: Verdict) => verdict.doubts.reduce((sum, doubt) =>
    sum + (doubt.severity ? SEVERITY_WEIGHT[doubt.severity] : doubt.from === 'review' ? SEVERITY_WEIGHT.major : SEVERITY_WEIGHT.minor), 0);
  return Number(Boolean(paid.reviewIncomplete)) - Number(Boolean(local.reviewIncomplete))
    || measuredGating(paid) - measuredGating(local)
    || unexplainedPartial(paid) - unexplainedPartial(local)
    || (newProtectedDetail ? 1 : protectedDetail(paid).length - protectedDetail(local).length)
    || criticalGating(paid) - criticalGating(local)
    || goalNotMet(paid) - goalNotMet(local)
    || readingWeight(paid) - readingWeight(local)
    || compareLayerProgramVerdicts(paid, local, options);
}

export function withProductReviewConcerns(verdict: Verdict, facts: readonly ProductReviewFact[]): Verdict {
  // Only verdict doubts participate in delivery, repair, and reuse. Keep these notes out of that path.
  const notes = new Set(facts.filter(fact => fact.concern).map(fact => fact.note));
  return notes.size ? Object.freeze({ ...verdict, productConcerns: Object.freeze([...notes]) }) : verdict;
}

/** Maps the internal three-state `Verdict` to the unchanged external Ready / CLI exit-code contract (D3). */
export function verdictToExternalOutcome(
  verdict: Verdict,
): Readonly<{ phase: 'ready' | 'keepable-with-doubts' | 'partial'; exitCode: 0 | 2 }> {
  if (verdict.state === 'clean') return Object.freeze({ phase: 'ready' as const, exitCode: 0 as const });
  if (verdict.state === 'partial') return Object.freeze({ phase: 'partial' as const, exitCode: 2 as const });
  return Object.freeze({ phase: 'keepable-with-doubts' as const, exitCode: 2 as const });
}

// ── 6. Draft Review Transport ──────────────────────────────────────────────────
export type ReviewModelTransport = (payload: ReviewPromptPayload) => Promise<unknown>;

export interface ReviewDraftOptions {
  readonly packedCropPairs?: boolean;
  readonly arm?: ReviewPromptArm;
  readonly checks?: readonly Check[];
  readonly measuredDoubts?: readonly Doubt[];
  readonly detectorHits?: readonly MeasuredRepairHit[];
  readonly layerKinds?: Readonly<Record<string, ReviewLayerKind>>;
  readonly calibration?: PrimitiveCalibrationTable;
  readonly hasReference?: boolean;
  readonly cannotMeet?: boolean;
  readonly binaryFallback?: boolean;
  /** Request parts a planned intent claims (goalCoverage.ts); the critic answers each one in this same turn. */
  readonly goalParts?: BuildReviewPromptOptions['goalParts'];
}

/**
 * Runs one stateless single-turn review over `overview`, `crops`, and `intent` through the supplied `transport`,
 * applies strict schema parsing, control subtraction (D5), D4 calibration gating, and D3 verdict synthesis.
 */
export async function reviewDraft(
  overview: ReviewOverview,
  crops: readonly CropPair[],
  intent: readonly LayerIntent[],
  transport: ReviewModelTransport,
  options: ReviewDraftOptions = {},
): Promise<Verdict> {
  const measuredDoubts = options.measuredDoubts ?? [];
  const layerKinds = options.layerKinds ?? {};
  const calibration = options.calibration ?? EMPTY_PRIMITIVE_CALIBRATION;
  const payload = buildReviewPromptPayload(overview, crops, intent, {
    arm: options.arm,
    checks: options.checks,
    hasReference: options.hasReference,
    packedCropPairs: options.packedCropPairs,
    goalParts: options.goalParts,
  });

  const allowedLayerIds = [
    ...new Set([
      ...intent.map(entry => entry.layerId),
      ...crops.map(crop => crop.layerId),
      ...(options.checks ?? []).map(check => check.layerId),
    ]),
  ];

  const incompleteReview = (note: string): Verdict => {
    const verdict = synthesizeVerdict({
      measuredDoubts,
      detectorHits: options.detectorHits,
      reviewDoubts: Object.freeze([{
        layerId: intent[0]?.layerId ?? crops[0]?.layerId ?? REFRAME_LAYER_ID,
        primitive: 'intent',
        about: 'intent',
        box: null,
        from: 'review',
        gating: false,
        note,
      }]),
      cannotMeet: options.cannotMeet,
      calibration,
      binaryFallback: options.binaryFallback,
    });
    return Object.freeze({ ...verdict, reviewIncomplete: true });
  };

  let rawResponse: unknown;
  try {
    rawResponse = await transport(payload);
  } catch (error) {
    // A cancelled review is an abort, not an unfinished review: the caller stops instead of judging the draft.
    if ((error instanceof Error || error instanceof DOMException) && error.name === 'AbortError') throw error;
    return incompleteReview('Visual review could not complete. Inspect the draft before keeping.');
  }
  const parsed = parseReviewModelResponse(rawResponse, allowedLayerIds.length > 0 ? allowedLayerIds : undefined);
  if (!parsed) return incompleteReview('Visual review returned an invalid response. Inspect the draft before keeping.');

  const subtracted = payload.arm === 'matched-pairs-control'
    ? subtractControlFlaws(parsed, { before: overview.before, after: overview.after, crops })
    : { kept: parsed, dropped: [] };

  const reviewDoubts = reviewFindingsToDoubts(subtracted.kept, layerKinds, calibration);
  return synthesizeVerdict({
    measuredDoubts,
    detectorHits: options.detectorHits,
    reviewDoubts,
    cannotMeet: options.cannotMeet,
    calibration,
    binaryFallback: options.binaryFallback,
  });
}

/** Creates a §3 `ReviewDraftFn` bound to a model transport and calibration/arm options. */
export function createReviewer(
  transport: ReviewModelTransport,
  options: ReviewDraftOptions = {},
): ReviewDraftFn {
  return (overview, crops, intent) => reviewDraft(overview, crops, intent, transport, options);
}
// ── 7. Candidate Contact Sheets ────────────────────────────────────────────────

// ── Single-call contact-sheet candidate ranking & concrete `'look'` fixes ──

export const CANDIDATE_LABELS: readonly CandidateLabel[] = Object.freeze(['A', 'B', 'C', 'D']);

const CONTACT_TILE_MAX_EDGE = 384;
const CONTACT_BORDER_PX = 8;
const CONTACT_BADGE_PAD = 4;
const CONTACT_BEFORE_BADGE_MIN_CELL = 84;

/** Maximum native 1:1 edge of a 3×2 candidate contact sheet (shared by sheet builder, client, and worker protocol). */
export const CANDIDATE_CONTACT_SHEET_MAX_EDGE = 3 * CONTACT_TILE_MAX_EDGE + 4 * CONTACT_BORDER_PX;

// Minimal 5x7 uppercase glyphs for tile badges (`BEFORE`, `A`, `B`, `C`, `D`).
const SHEET_GLYPHS: Readonly<Record<string, readonly string[]>> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
};

function drawSheetBadge(
  data: Uint8Array,
  sheetW: number,
  sheetH: number,
  x0: number,
  y0: number,
  text: string,
): void {
  const scale = 2;
  const charW = 6 * scale;
  const textW = Math.max(1, text.length * charW - scale);
  const textH = 7 * scale;
  const bgW = textW + CONTACT_BADGE_PAD * 2;
  const bgH = textH + CONTACT_BADGE_PAD * 2;
  for (let y = y0; y < Math.min(sheetH, y0 + bgH); y += 1) {
    for (let x = x0; x < Math.min(sheetW, x0 + bgW); x += 1) {
      const o = (y * sheetW + x) * 4;
      data[o] = 18;
      data[o + 1] = 22;
      data[o + 2] = 28;
      data[o + 3] = 255;
    }
  }
  for (let ci = 0; ci < text.length; ci += 1) {
    const glyph = SHEET_GLYPHS[text[ci]!] ?? null;
    if (!glyph) continue;
    const gx = x0 + CONTACT_BADGE_PAD + ci * charW;
    const gy = y0 + CONTACT_BADGE_PAD;
    for (let ry = 0; ry < 7; ry += 1) {
      const row = glyph[ry]!;
      for (let rx = 0; rx < 5; rx += 1) {
        if (row[rx] !== '1') continue;
        for (let sy = 0; sy < scale; sy += 1) {
          for (let sx = 0; sx < scale; sx += 1) {
            const px = gx + rx * scale + sx;
            const py = gy + ry * scale + sy;
            if (px < 0 || py < 0 || px >= sheetW || py >= sheetH) continue;
            const o = (py * sheetW + px) * 4;
            data[o] = 248;
            data[o + 1] = 250;
            data[o + 2] = 252;
            data[o + 3] = 255;
          }
        }
      }
    }
  }
}

function selectPeakDisagreementCrop(
  before: Raster,
  candidates: readonly Raster[],
  matte: ResolvedMatte,
  tileMaxEdge: number,
): PixelRect {
  const { width, height } = before;
  const pad = 20;
  const baseX0 = Math.max(0, matte.roi.x - pad);
  const baseY0 = Math.max(0, matte.roi.y - pad);
  const baseX1 = Math.min(width, matte.roi.x + matte.roi.width + pad);
  const baseY1 = Math.min(height, matte.roi.y + matte.roi.height + pad);
  const baseW = Math.max(1, baseX1 - baseX0);
  const baseH = Math.max(1, baseY1 - baseY0);
  if (baseW <= tileMaxEdge && baseH <= tileMaxEdge) {
    return Object.freeze({ x: baseX0, y: baseY0, width: baseW, height: baseH });
  }

  // Find the highest-density disagreement window on a coarse grid so perimeter differences
  // (e.g. lock bezel, bevel highlight, base seam) lock onto the real hotspot rather than averaging to an empty center.
  const winW = Math.min(tileMaxEdge, width);
  const winH = Math.min(tileMaxEdge, height);
  const cell = 16;
  const gw = Math.max(1, Math.ceil(baseW / cell));
  const gh = Math.max(1, Math.ceil(baseH / cell));
  const grid = new Float64Array(gw * gh);
  let totalWeight = 0;

  for (let gy = 0; gy < gh; gy += 1) {
    const py0 = baseY0 + gy * cell;
    const py1 = Math.min(baseY1, py0 + cell);
    for (let gx = 0; gx < gw; gx += 1) {
      const px0 = baseX0 + gx * cell;
      const px1 = Math.min(baseX1, px0 + cell);
      let cellSum = 0;
      for (let y = py0; y < py1; y += 2) {
        for (let x = px0; x < px1; x += 2) {
          const o = (y * width + x) * 4;
          let maxDiff = 0;
          for (let i = 0; i < candidates.length; i += 1) {
            const ci = candidates[i]!;
            for (let j = i + 1; j < candidates.length; j += 1) {
              const cj = candidates[j]!;
              const d = Math.abs(ci.data[o]! - cj.data[o]!) + Math.abs(ci.data[o + 1]! - cj.data[o + 1]!) + Math.abs(ci.data[o + 2]! - cj.data[o + 2]!);
              if (d > maxDiff) maxDiff = d;
            }
          }
          if (maxDiff > 6) cellSum += maxDiff;
        }
      }
      grid[gy * gw + gx] = cellSum;
      totalWeight += cellSum;
    }
  }

  if (totalWeight <= 0) {
    const cx = Math.round((baseX0 + baseX1) / 2);
    const cy = Math.round((baseY0 + baseY1) / 2);
    return Object.freeze({
      x: Math.max(0, Math.min(width - winW, cx - Math.floor(winW / 2))),
      y: Math.max(0, Math.min(height - winH, cy - Math.floor(winH / 2))),
      width: winW,
      height: winH,
    });
  }

  // 2D integral image over the coarse disagreement grid to locate the exact peak window in O(gw * gh).
  const stride = gw + 1;
  const integral = new Float64Array((gw + 1) * (gh + 1));
  for (let y = 0; y < gh; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < gw; x += 1) {
      rowSum += grid[y * gw + x]!;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + rowSum;
    }
  }
  const spanX = Math.max(1, Math.min(gw, Math.round(winW / cell)));
  const spanY = Math.max(1, Math.min(gh, Math.round(winH / cell)));
  let bestSum = -1;
  let bestGx = 0;
  let bestGy = 0;
  for (let gy = 0; gy <= gh - spanY; gy += 1) {
    for (let gx = 0; gx <= gw - spanX; gx += 1) {
      const s = integral[(gy + spanY) * stride + gx + spanX]!
        - integral[gy * stride + gx + spanX]!
        - integral[(gy + spanY) * stride + gx]!
        + integral[gy * stride + gx]!;
      if (s > bestSum) {
        bestSum = s;
        bestGx = gx;
        bestGy = gy;
      }
    }
  }

  const x = Math.max(0, Math.min(width - winW, baseX0 + bestGx * cell));
  const y = Math.max(0, Math.min(height - winH, baseY0 + bestGy * cell));
  return Object.freeze({ x, y, width: winW, height: winH });
}

export interface ContactSheetTile {
  readonly label: 'BEFORE' | 'DIFF' | CandidateLabel;
  readonly candidateId: string | null;
  readonly rect: PixelRect;
}

export interface CandidateContactSheetResult {
  readonly sheet: Raster;
  readonly cropRoi: PixelRect;
  readonly cropNormRect: NormRect;
  readonly tiles: readonly ContactSheetTile[];
}

/**
 * Renders ONE native-crop contact sheet containing `BEFORE` plus 2–4 labeled candidates (`A`–`D`)
 * centered on their peak disagreement window so the reviewer ranks all candidates in one single call.
 */
export function buildCandidateContactSheet(input: Readonly<{
  before: Raster;
  matte: ResolvedMatte;
  candidates: readonly Readonly<{ id: string; label: CandidateLabel; raster: Raster }>[];
  tileMaxEdge?: number;
  disagreementAt?: Readonly<{ x: number; y: number }>;
}>): CandidateContactSheetResult {
  const limited = input.candidates.slice(0, CANDIDATE_LABELS.length);
  const tileCap = Math.max(64, Math.min(CONTACT_TILE_MAX_EDGE, Math.floor(input.tileMaxEdge ?? CONTACT_TILE_MAX_EDGE)));
  const peak = limited.length === 2 ? input.disagreementAt : undefined;
  const pairwiseEdge = 256;
  const cropW = Math.min(pairwiseEdge, input.before.width);
  const cropH = Math.min(pairwiseEdge, input.before.height);
  const cropRoi = peak ? Object.freeze({
    x: Math.max(0, Math.min(input.before.width - cropW, peak.x - Math.floor(cropW / 2))),
    y: Math.max(0, Math.min(input.before.height - cropH, peak.y - Math.floor(cropH / 2))),
    width: cropW, height: cropH,
  }) : selectPeakDisagreementCrop(input.before, limited.map(c => c.raster), input.matte, tileCap);
  const tileW = cropRoi.width;
  const tileH = cropRoi.height;
  const entries: readonly { readonly label: ContactSheetTile['label']; readonly candidateId: string | null; readonly raster: Raster | null }[] = [
    { label: 'BEFORE', candidateId: null, raster: input.before },
    ...limited.map(c => ({ label: c.label, candidateId: c.id, raster: c.raster })),
    ...(peak ? [{ label: 'DIFF' as const, candidateId: null, raster: null }] : []),
  ];
  const cols = peak ? 4 : Math.min(entries.length, 3);
  const rows = Math.ceil(entries.length / cols);
  const header = peak ? 24 : 0;
  const cellW = peak ? Math.max(tileW, CONTACT_BEFORE_BADGE_MIN_CELL) : tileW;
  const sheetW = cols * cellW + (cols + 1) * CONTACT_BORDER_PX;
  const sheetH = rows * (tileH + header) + (rows + 1) * CONTACT_BORDER_PX;
  const data = new Uint8Array(sheetW * sheetH * 4);
  for (let i = 0; i < sheetW * sheetH; i += 1) {
    const o = i * 4;
    data[o] = 28;
    data[o + 1] = 31;
    data[o + 2] = 36;
    data[o + 3] = 255;
  }

  const tiles: ContactSheetTile[] = [];
  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx]!;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const dstX = CONTACT_BORDER_PX + col * (cellW + CONTACT_BORDER_PX);
    const dstY = CONTACT_BORDER_PX + header + row * (tileH + CONTACT_BORDER_PX);
    const rowBytes = tileW * 4;
    for (let ty = 0; ty < tileH; ty += 1) {
      const srcOff = ((cropRoi.y + ty) * input.before.width + cropRoi.x) * 4;
      const dstOff = ((dstY + ty) * sheetW + dstX) * 4;
      if (entry.raster) {
        data.set(entry.raster.data.subarray(srcOff, srcOff + rowBytes), dstOff);
        continue;
      }
      const left = limited[0]!.raster.data, right = limited[1]!.raster.data;
      for (let dx = 0; dx < rowBytes; dx += 4) {
        const src = srcOff + dx, dst = dstOff + dx;
        const sharedOpacity = Math.min(left[src + 3]!, right[src + 3]!) / 255;
        const alphaDifference = Math.abs(left[src + 3]! - right[src + 3]!);
        for (let c = 0; c < 3; c++) {
          data[dst + c] = Math.min(255, Math.round(4 * Math.max(alphaDifference,
            sharedOpacity * Math.abs(left[src + c]! - right[src + c]!))));
        }
        data[dst + 3] = 255;
      }
    }
    drawSheetBadge(data, sheetW, sheetH, dstX + 4, peak ? CONTACT_BORDER_PX : dstY + 4, entry.label);
    tiles.push(Object.freeze({
      label: entry.label,
      candidateId: entry.candidateId,
      rect: Object.freeze({ x: dstX, y: dstY, width: tileW, height: tileH }),
    }));
  }

  return Object.freeze({
    sheet: Object.freeze({ width: sheetW, height: sheetH, data }),
    cropRoi,
    cropNormRect: pixelRectToNormRect(cropRoi, input.before.width, input.before.height),
    tiles: Object.freeze(tiles),
  });
}

// ── 8. Candidate Ranking and Concrete Fixes ────────────────────────────────────
export interface CandidateRankPromptPayload {
  readonly instructions: string;
  readonly layerId: string;
  readonly intent: string;
  readonly cropNormRect: NormRect;
  readonly candidates: readonly CandidateRankSummary[];
  readonly previewCount: 1;
  readonly schema: Readonly<Record<string, unknown>>;
}

export const CANDIDATE_CONTACT_SHEET_ID = 'layer-candidate-contact-sheet';

export function candidateRankResponseSchema(labels: readonly CandidateLabel[], candidateRejections = false) {
  const normCoord = { type: 'integer', minimum: 0, maximum: NORM_RECT_GRID };
  return Object.freeze({
    type: 'object',
    additionalProperties: false,
    required: ['winner', 'ranking', 'reason', 'defectBox', ...(candidateRejections ? ['rejected'] : [])],
    properties: {
      winner: { type: 'string', enum: [...labels] },
      ranking: {
        type: 'array',
        minItems: 1,
        maxItems: labels.length,
        items: { type: 'string', enum: [...labels] },
      },
      ...(candidateRejections ? {
        rejected: { type: 'array', maxItems: labels.length - 1, items: { type: 'string', enum: [...labels] } },
      } : {}),
      reason: { type: 'string', minLength: 1, maxLength: MAX_NOTE_LENGTH },
      defectBox: {
        anyOf: [
          { type: 'null' },
          {
            type: 'object',
            additionalProperties: false,
            required: ['left', 'top', 'right', 'bottom'],
            properties: { left: normCoord, top: normCoord, right: normCoord, bottom: normCoord },
          },
        ],
      },
    },
  });
}

function productFactLines(facts: readonly ProductReviewFact[]): string[] {
  return facts.map(fact => `- [${fact.layerId} / ${fact.measurement}]${fact.concern ? ' Check:' : ''} ${fact.note}`);
}

/** Builds the single-call reviewer payload and strict JSON schema to rank 2–4 candidates on one contact sheet. */
export function buildCandidateRankPromptPayload(input: CandidateRankInput, candidateRejections = false): CandidateRankPromptPayload {
  const candidates = comparableProductFacts(input.candidates);
  const candidateLines = candidates.flatMap(c => [
    `- ${c.label} (${c.sourceKind}, measured=${c.measuredScore.toFixed(3)}): ${c.summary}`,
    ...productFactLines(c.productFacts ?? []).map(line => `  ${c.label} ${line}`),
  ]);
  const instructions = [
    input.pairwise
      ? 'Compare A (left finalist) and B (right finalist) on the 1:1 crop. The sheet reads BEFORE | A | B | DIFF. DIFF shows absolute pixel differences amplified four times; judge the unamplified tiles.'
      : 'Rank the rendered on-device layer candidates shown in the single attached native-crop contact sheet (BEFORE plus labeled tiles A..D).',
    'Choose the candidate that best fulfills the layer intent with the cleanest edges, fewest speckles/halos, and most natural texture/shading.',
    `Layer [${input.layerId}] intent: ${input.intent}`,
    `Crop region (0..10000): ${input.cropNormRect.left},${input.cropNormRect.top},${input.cropNormRect.right},${input.cropNormRect.bottom}`,
    'Measured $0 candidate summaries:',
    ...(candidates.some(candidate => candidate.productFacts?.length) ? [PRODUCT_REVIEW_COPY.ranker] : []),
    ...candidateLines,
    'Return winner (best tile letter), ranking (best to worst), a short reason, and defectBox (0..10000) if even the winner still has a localized flaw.',
    ...(input.pairwise ? [
      'For a tie or insufficient evidence, return winner A with ranking [A] and explain the tie. For a preference, include both finalists in ranking.',
    ] : []),
    ...(candidateRejections ? [
      'List losing tiles in rejected only if they plainly erase or corrupt required detail or introduce major texture damage. Leave rejected empty when candidates merely differ in quality.',
    ] : []),
  ].join('\n');

  return Object.freeze({
    instructions,
    layerId: input.layerId,
    intent: input.intent,
    cropNormRect: input.cropNormRect,
    candidates: Object.freeze([...candidates]),
    previewCount: 1 as const,
    schema: candidateRankResponseSchema(candidates.map(candidate => candidate.label), candidateRejections),
  });
}

/** Fail-closed parser for a single-call contact-sheet candidate ranking response. */
export function parseCandidateRankResponse(
  value: unknown,
  allowedLabels: readonly CandidateLabel[],
): CandidateRankDecision | null {
  const row = readExactDataRecord(value, { required: ['winner', 'ranking', 'reason', 'defectBox'], optional: ['rejected'] });
  if (!row) return null;
  const allowedSet = new Set<string>(allowedLabels);
  if (typeof row.winner !== 'string' || !allowedSet.has(row.winner)) return null;
  const rawRanking = readDenseDataArray(row.ranking, allowedLabels.length);
  if (!rawRanking || rawRanking.length === 0) return null;
  const seen = new Set<string>();
  const ranking: CandidateLabel[] = [];
  for (const item of rawRanking) {
    if (typeof item !== 'string' || !allowedSet.has(item) || seen.has(item)) return null;
    seen.add(item);
    ranking.push(item as CandidateLabel);
  }
  if (ranking[0] !== row.winner) return null;
  const rejected = row.rejected === undefined ? undefined : readDenseDataArray(row.rejected, allowedLabels.length - 1);
  if (rejected === null || rejected && (new Set(rejected).size !== rejected.length
    || rejected.some(label => typeof label !== 'string' || !allowedSet.has(label) || label === row.winner))) return null;
  if (typeof row.reason !== 'string' || !row.reason.trim() || row.reason.length > MAX_NOTE_LENGTH) return null;
  const defectBox = row.defectBox === null ? null : parseNormRect(row.defectBox);
  if (row.defectBox !== null && !defectBox) return null;
  return Object.freeze({
    winner: row.winner as CandidateLabel,
    ranking: Object.freeze(ranking),
    ...(rejected ? { rejected: Object.freeze(rejected as CandidateLabel[]) } : {}),
    reason: row.reason.trim(),
    defectBox,
  });
}

export type CandidateRankTransport = (
  payload: CandidateRankPromptPayload,
  contactSheet: Raster,
) => Promise<unknown>;

/**
 * Ranks 2–4 rendered candidates using ONE contact-sheet reviewer call; fails safe to the top measured-score
 * candidate on any transport error or malformed model reply.
 */
export async function rankCandidatesWithReviewer(
  input: CandidateRankInput,
  transport: CandidateRankTransport,
): Promise<Readonly<{ decision: CandidateRankDecision; usedReviewer: boolean }>> {
  const allowedLabels = input.candidates.map(c => c.label);
  const byMeasured = [...input.candidates].sort((a, b) => b.measuredScore - a.measuredScore);
  const fallbackDecision: CandidateRankDecision = Object.freeze({
    winner: byMeasured[0]!.label,
    ranking: Object.freeze(byMeasured.map(c => c.label)),
    reason: 'Selected highest $0 measured-score candidate.',
    defectBox: null,
  });
  if (allowedLabels.length <= 1) {
    return Object.freeze({ decision: fallbackDecision, usedReviewer: false });
  }
  const payload = buildCandidateRankPromptPayload(input);
  try {
    const raw = await transport(payload, input.contactSheet);
    const parsed = parseCandidateRankResponse(raw, allowedLabels);
    if (parsed) {
      return Object.freeze({ decision: parsed, usedReviewer: true });
    }
  } catch {
    // Fail safe to measured winner.
  }
  return Object.freeze({ decision: fallbackDecision, usedReviewer: false });
}

/**
 * Adds a person-choosable fix where a repair rung can address the finding's scope.
 */
export function attachConcreteFixesToVerdict(
  verdict: Verdict,
  resolveFix: (doubt: Doubt) => DoubtSuggestedFix,
): Verdict {
  if (verdict.doubts.length === 0) return verdict;
  const enriched = verdict.doubts.map(doubt =>
    doubt.suggestedFix || doubt.groundedMarkTargetId !== undefined
      ? doubt
      : Object.freeze({
          ...doubt,
          suggestedFix: resolveFix(doubt),
        }),
  );
  return Object.freeze({
    ...verdict,
    doubts: Object.freeze(enriched),
  });
}
