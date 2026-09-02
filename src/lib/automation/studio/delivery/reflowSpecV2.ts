/**
 * Declared reflow behaviour for a Design Spec V2 (DT7).
 *
 * A poster squashed into a story frame is not an adaptation. V2 geometry is
 * permille of the canvas, so re-rendering a spec at a new aspect without further
 * instruction is a non-uniform STRETCH: every frame keeps its fractions and
 * nothing keeps its shape. Reflow is the alternative, and it needs one decision
 * per element that the geometry cannot supply — which edge the element holds,
 * how it grows, and the aspect at which it should leave the composition rather
 * than be crushed.
 *
 * **That decision is declared, never inferred.** An inferred reflow is a silent
 * design decision taken on the person's behalf, which is the one thing this
 * program refuses to do. An element with no rule still reflows — proportionally,
 * the least opinionated behaviour available — and the deliverable is FLAGGED, so
 * "nobody decided this" is visible instead of indistinguishable from "somebody
 * decided proportional".
 *
 * ## Why this is a sidecar and not a field on `DesignCandidateSpecV2`
 *
 * Reflow belongs in the grammar. It is not there because the grammar is DT0/DT1
 * territory with five parsers already reading it, and the program's exact-shape
 * rule requires every new optional field to be admitted in EVERY reader with a
 * parity test — a change DT7 cannot make without editing three other lanes'
 * files. The sidecar pins itself to one specification by digest, so it cannot be
 * silently applied to a spec it was not authored for. Folding it into V2 as a
 * `reflow` field on each element is the stated deferred alternative.
 *
 * Refusal, never repair: an unknown element id, a duplicate rule, an inverted
 * aspect window, or a spec-digest mismatch refuses the whole record.
 */
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { DESIGN_SPEC_BUDGETS_V2, type DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';

export const DESIGN_REFLOW_V2 = 'design-reflow-spec-v2' as const;

/**
 * The point of the frame that keeps its distance to the canvas.
 *
 * Nine positions, not four: a headline that holds the top-left and a caption
 * that holds the bottom-right are the two ends of the same composition, and a
 * four-way anchor would force one of them to be described as something it is not.
 */
export type DesignReflowAnchorV2 =
  | 'top-left' | 'top' | 'top-right'
  | 'left' | 'center' | 'right'
  | 'bottom-left' | 'bottom' | 'bottom-right';

/**
 * How the frame's own size responds.
 *
 * - `proportional` — both edges scale by the canvas MIN-EDGE ratio, so the
 *   element keeps its shape. This is the type-consistent choice, because
 *   `DESIGN_TYPE_SIZE_REFERENCE_V2` already sizes type off the min edge: a
 *   proportional box and the type inside it scale together.
 * - `fill-width` — the frame spans the canvas minus its (min-edge-scaled) left
 *   and right insets; its height still scales proportionally. A rule for bands.
 * - `fill-height` — the transpose.
 * - `fill` — both axes span minus their scaled insets. A rule for grounds and
 *   full-bleed imagery.
 *
 * There is deliberately no `stretch`: stretching is what happens WITHOUT reflow,
 * and naming it would make the silent behaviour look like a choice.
 */
export type DesignReflowGrowthV2 = 'proportional' | 'fill-width' | 'fill-height' | 'fill';

export interface DesignReflowRuleV2 {
  readonly elementId: string;
  readonly anchor: DesignReflowAnchorV2;
  readonly growth: DesignReflowGrowthV2;
  /**
   * Omit this element when the target aspect (width x 10000 / height) is at or
   * below `dropBelowAspectBp`, or at or above `dropAboveAspectBp`. `null`
   * disables that side. A caption that only works on a wide banner declares
   * `dropBelowAspectBp`; a decorative column that only works on a tall page
   * declares `dropAboveAspectBp`.
   *
   * Omission, not shrinking: an element crushed to nothing still costs contrast,
   * still counts in an alignment cluster, and still looks like a mistake.
   */
  readonly dropBelowAspectBp: number | null;
  readonly dropAboveAspectBp: number | null;
}

export interface DesignReflowSpecV2 {
  readonly version: typeof DESIGN_REFLOW_V2;
  readonly kind: 'design-reflow-spec-v2';
  /** The specification this record describes. A mismatch is refused, not ignored. */
  readonly specDigest: Sha256Hex;
  readonly rules: readonly DesignReflowRuleV2[];
}

const ANCHORS = [
  'top-left', 'top', 'top-right',
  'left', 'center', 'right',
  'bottom-left', 'bottom', 'bottom-right',
] as const;
const GROWTHS = ['proportional', 'fill-width', 'fill-height', 'fill'] as const;

export const DESIGN_REFLOW_ANCHORS_V2: readonly DesignReflowAnchorV2[] = Object.freeze([...ANCHORS]);
export const DESIGN_REFLOW_GROWTHS_V2: readonly DesignReflowGrowthV2[] = Object.freeze([...GROWTHS]);

/**
 * The behaviour an element with no rule gets, named once so the flag and the
 * arithmetic cannot drift apart. Centre-anchored and proportional: it keeps its
 * shape and its position relative to the middle of the page, which is the least
 * opinionated reading of "nobody said".
 */
export const DESIGN_REFLOW_UNDECLARED_V2: Readonly<{
  readonly anchor: DesignReflowAnchorV2;
  readonly growth: DesignReflowGrowthV2;
}> = Object.freeze({ anchor: 'center', growth: 'proportional' });

/** Aspect bp bounds: a 1:100 sliver through a 100:1 sliver, inclusive. */
const MIN_ASPECT_BP = 100;
const MAX_ASPECT_BP = 1_000_000;

const ID = /^[a-z][a-z0-9-]{0,23}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;

function oneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === 'string' && values.includes(value as T);
}

function aspect(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
    && value >= MIN_ASPECT_BP && value <= MAX_ASPECT_BP;
}

function reflowRule(value: unknown): DesignReflowRuleV2 | null {
  const r = readExactDataRecord(value, {
    required: ['elementId', 'anchor', 'growth', 'dropBelowAspectBp', 'dropAboveAspectBp'],
  });
  if (!r || typeof r.elementId !== 'string' || !ID.test(r.elementId)) return null;
  if (!oneOf(r.anchor, ANCHORS) || !oneOf(r.growth, GROWTHS)) return null;
  if (!(r.dropBelowAspectBp === null || aspect(r.dropBelowAspectBp))) return null;
  if (!(r.dropAboveAspectBp === null || aspect(r.dropAboveAspectBp))) return null;
  // A window that drops everything is not a threshold, it is a deletion written
  // in two numbers. Refusing it says so where an author can still fix it.
  if (r.dropBelowAspectBp !== null && r.dropAboveAspectBp !== null
    && r.dropBelowAspectBp >= r.dropAboveAspectBp) return null;
  return Object.freeze({
    elementId: r.elementId, anchor: r.anchor, growth: r.growth,
    dropBelowAspectBp: r.dropBelowAspectBp, dropAboveAspectBp: r.dropAboveAspectBp,
  });
}

/**
 * Parse a reflow sidecar. Nothing here reads the specification itself — binding
 * a record to its spec is `bindDesignReflowSpecV2`, which is a separate, checked
 * step so an unbound record can never be mistaken for a bound one.
 */
export function parseDesignReflowSpecV2(value: unknown): DesignReflowSpecV2 | null {
  const r = readExactDataRecord(value, { required: ['version', 'kind', 'specDigest', 'rules'] });
  if (!r || r.version !== DESIGN_REFLOW_V2 || r.kind !== DESIGN_REFLOW_V2) return null;
  if (typeof r.specDigest !== 'string' || !DIGEST.test(r.specDigest)) return null;
  const values = readDenseDataArray(r.rules, DESIGN_SPEC_BUDGETS_V2.maxElements);
  if (!values) return null;
  const rules: DesignReflowRuleV2[] = [];
  const seen = new Set<string>();
  for (const entry of values) {
    const rule = reflowRule(entry);
    if (!rule || seen.has(rule.elementId)) return null;
    seen.add(rule.elementId);
    rules.push(rule);
  }
  return Object.freeze({
    version: DESIGN_REFLOW_V2, kind: DESIGN_REFLOW_V2 as 'design-reflow-spec-v2',
    specDigest: r.specDigest, rules: Object.freeze(rules),
  });
}

export function canonicalDesignReflowSpecV2(value: unknown): string {
  const parsed = parseDesignReflowSpecV2(value);
  if (!parsed) throw new TypeError('Invalid Design Reflow Spec V2 record.');
  return canonicalStableJson(parsed, AUTOMATION_CORE_BUDGETS.parser);
}

export async function digestDesignReflowSpecV2(value: unknown): Promise<Sha256Hex> {
  return digestCanonicalJson(
    JSON.parse(canonicalDesignReflowSpecV2(value)),
    AUTOMATION_CORE_BUDGETS.parser,
    { domain: DESIGN_REFLOW_V2 },
  );
}

export type DesignReflowBindingCodeV1 =
  | 'bound'
  | 'invalid-reflow-spec'
  | 'spec-digest-mismatch'
  | 'unknown-element'
  | 'treatment-rule';

export type BindDesignReflowSpecResultV2 =
  | Readonly<{ readonly code: 'bound'; readonly reflow: DesignReflowSpecV2 }>
  | Readonly<{
    readonly code: Exclude<DesignReflowBindingCodeV1, 'bound'>;
    readonly elementId: string | null;
  }>;

/**
 * Bind a reflow record to the specification it claims to describe.
 *
 * Two checks that both have to be here rather than in the parser, because the
 * parser sees one record at a time:
 *
 * - the digest must be the digest of THIS spec, so a record authored against an
 *   earlier revision cannot be reused after the geometry moved underneath it;
 * - every rule must name an element that exists, and never a `treatment` — a
 *   treatment is document-wide and has no frame, so an anchor for one is an
 *   instruction with nothing to act on.
 *
 * A spec element with no rule is NOT an error. It is the flagged default, and
 * turning it into a refusal would make declaring behaviour compulsory for
 * decorative elements nobody cares about.
 */
export function bindDesignReflowSpecV2(
  spec: DesignCandidateSpecV2,
  specDigest: Sha256Hex,
  value: unknown,
): BindDesignReflowSpecResultV2 {
  const reflow = parseDesignReflowSpecV2(value);
  if (!reflow) return Object.freeze({ code: 'invalid-reflow-spec' as const, elementId: null });
  if (reflow.specDigest !== specDigest) {
    return Object.freeze({ code: 'spec-digest-mismatch' as const, elementId: null });
  }
  const kinds = new Map(spec.elements.map((element) => [element.id, element.kind]));
  for (const rule of reflow.rules) {
    const kind = kinds.get(rule.elementId);
    if (kind === undefined) return Object.freeze({ code: 'unknown-element' as const, elementId: rule.elementId });
    if (kind === 'treatment') return Object.freeze({ code: 'treatment-rule' as const, elementId: rule.elementId });
  }
  return Object.freeze({ code: 'bound' as const, reflow });
}

/**
 * Should this element be omitted at this target aspect?
 *
 * Inclusive on both sides, matching the field comments: a rule that says "drop
 * below 10000" drops at a square. Written as one function so the delivery
 * planner and any UI preview cannot disagree about the boundary.
 */
export function designReflowDropsAtAspectV2(rule: DesignReflowRuleV2, targetAspectBp: number): boolean {
  if (rule.dropBelowAspectBp !== null && targetAspectBp <= rule.dropBelowAspectBp) return true;
  return rule.dropAboveAspectBp !== null && targetAspectBp >= rule.dropAboveAspectBp;
}
