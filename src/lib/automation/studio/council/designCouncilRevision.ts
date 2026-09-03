/**
 * The closed vocabulary a critique replies in, and the consent rule that decides
 * whether a rendered preview may ride with the request (DT2).
 *
 * ## Why a critique is a revision request and not an opinion
 *
 * `DesignCritiqueV1.rationale` is free text. Free text is the channel ADR 0041
 * closes: it is where "the hierarchy feels weak" arrives, unfalsifiable and
 * unactionable, and where a provider's prose gets quoted into a receipt as if it
 * were a finding. So a V2 critique turn returns a **revision request**: a
 * disposition, and a bounded list of `(elementId, code, evidenceMetric)` rows.
 *
 * Three refusals do the work:
 *
 * - an `elementId` the candidate does not contain is refused, so a critique
 *   cannot address a composition it did not read;
 * - a non-null `evidenceMetric` that was not measured on that element (or on the
 *   whole composition) is refused, so a critique cannot cite a number nobody
 *   took. Findings are harness-computed and not model-writable, which is exactly
 *   what makes this check possible;
 * - an item count over budget is refused whole. Nothing is truncated to fit.
 *
 * `evidenceMetric: null` stays lawful. A reviewer that sees something no
 * evaluator measures should be able to say so — and the null is what makes the
 * difference between "measured" and "observed" visible instead of blurred.
 *
 * ## Why the preview has a disposition rather than a boolean
 *
 * Sending a rendered preview to a provider is image egress, and image egress is
 * ADR 0023 territory: it needs an itemised grant naming the image and the role.
 * DT2 does not implement image egress, so this module computes a *disposition*
 * and nothing else. A grant that names a different preview is a REFUSAL, not a
 * quiet downgrade to `withheld`: a mismatched grant means the caller believes it
 * has consent for something it does not have, and silently proceeding on the
 * safe path would leave that belief uncorrected.
 */
import { readExactDataRecord, readDenseDataArray } from '@/lib/automation/core/exactData';
import { DESIGN_METRIC_IDS_V1, type DesignFindingV1, type DesignMetricIdV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import type { CreativeCouncilBriefClauseV1 } from './creativeCouncil';
import type { StudioCritiqueDispositionV1, StudioDigest, StudioRoleV1 } from '@/lib/automation/studio/contracts';
import { DESIGN_COUNCIL_BUDGETS_V2, DESIGN_COUNCIL_V2 } from './designCouncilRoles';

/**
 * How many revision rows the parser will look at before it stops counting.
 *
 * Comfortably above `maxRevisionItems` so an over-budget reply is reported as
 * over budget at any length, and still bounded so a hostile reply cannot make
 * the parser walk an unbounded array. Past this the count itself is the
 * refusal — `too-many-items` is true of a 7-row reply and of a 700-row one.
 */
export const DESIGN_COUNCIL_REVISION_ITEM_READ_LIMIT_V2 = 64;

export const DESIGN_COUNCIL_DISPOSITIONS_V2 = Object.freeze(
  ['support', 'concern', 'blocker'] as const,
) satisfies readonly StudioCritiqueDispositionV1[];

/**
 * Every revision a council role may ask for.
 *
 * Each one names a direction of change on one element, which is the smallest
 * thing an authoring role can act on without the reviewer having authored
 * anything. Note what is absent: no code carries a value. "increase-contrast"
 * is a request; "set the token to system-black" would be the reviewer authoring
 * the design, which is the authoring role's job and nobody else's.
 */
export const DESIGN_COUNCIL_REVISION_CODES_V2 = [
  'increase-contrast',
  'reduce-contrast',
  'increase-size',
  'reduce-size',
  'move-inside-safe-area',
  'align-to-grid',
  'increase-spacing',
  'reduce-spacing',
  'shorten-measure',
  'move-off-subject',
  'raise-in-hierarchy',
  'lower-in-hierarchy',
  'change-palette-token',
  'remove-element',
] as const;
export type DesignCouncilRevisionCodeV2 = (typeof DESIGN_COUNCIL_REVISION_CODES_V2)[number];

/**
 * The brief or brand clause each code is *about*.
 *
 * This table is harness-authored and fixed. It exists because `DesignCritiqueV1`
 * carries an `evidence: string[]` that the V1 council filters down to its closed
 * clause vocabulary, and the honest thing to put there is a classification of
 * the closed code — not provider prose, and not an empty array pretending the
 * critique cited nothing.
 */
export const DESIGN_COUNCIL_REVISION_CLAUSES_V2: Readonly<Record<DesignCouncilRevisionCodeV2, CreativeCouncilBriefClauseV1>> = Object.freeze({
  'align-to-grid': 'brief.constraints',
  'change-palette-token': 'brand.rules',
  'increase-contrast': 'brand.rules',
  'increase-size': 'brief.hierarchy',
  'increase-spacing': 'brief.constraints',
  'lower-in-hierarchy': 'brief.hierarchy',
  'move-inside-safe-area': 'brief.deliverable',
  'move-off-subject': 'brief.objective',
  'raise-in-hierarchy': 'brief.hierarchy',
  'reduce-contrast': 'brand.rules',
  'reduce-size': 'brief.hierarchy',
  'reduce-spacing': 'brief.constraints',
  'remove-element': 'brief.acceptance-criteria',
  'shorten-measure': 'brief.required-copy',
});

export interface DesignCouncilRevisionItemV2 {
  readonly elementId: string;
  readonly code: DesignCouncilRevisionCodeV2;
  /** A metric measured on this element or on the whole composition, or null. */
  readonly evidenceMetric: DesignMetricIdV1 | null;
}

export interface DesignCouncilRevisionRequestV2 {
  readonly version: typeof DESIGN_COUNCIL_V2;
  readonly kind: 'design-council-revision-request';
  readonly round: 1 | 2;
  readonly role: StudioRoleV1;
  readonly candidateDigest: StudioDigest;
  readonly disposition: StudioCritiqueDispositionV1;
  readonly items: readonly DesignCouncilRevisionItemV2[];
}

export const DESIGN_COUNCIL_REVISION_REFUSALS_V2 = [
  'revision-grammar-refused',
  'round-mismatch',
  'role-mismatch',
  'candidate-mismatch',
  'unknown-element-id',
  'uncited-metric',
  'too-many-items',
] as const;
export type DesignCouncilRevisionRefusalV2 = (typeof DESIGN_COUNCIL_REVISION_REFUSALS_V2)[number];

export class DesignCouncilRevisionRefusedError extends Error {
  readonly code: DesignCouncilRevisionRefusalV2;

  constructor(code: DesignCouncilRevisionRefusalV2) {
    super('Design council revision request refused: ' + code);
    this.name = 'DesignCouncilRevisionRefusedError';
    this.code = code;
  }
}

/**
 * The (metric, element) pairs a critique is allowed to cite for one candidate.
 *
 * A composition-level finding (`elementId: null`) is citable from any element:
 * "the whole board fails optical balance" is a lawful reason to move one block.
 * The reverse is not true — a metric measured on `hed-1` cannot be cited against
 * `cta-1`, because the number simply says nothing about `cta-1`.
 */
function citableMetrics(findings: readonly DesignFindingV1[]): Readonly<{
  anywhere: ReadonlySet<DesignMetricIdV1>;
  byElement: ReadonlyMap<string, ReadonlySet<DesignMetricIdV1>>;
}> {
  const anywhere = new Set<DesignMetricIdV1>();
  const byElement = new Map<string, Set<DesignMetricIdV1>>();
  for (const finding of findings) {
    if (finding.elementId === null) { anywhere.add(finding.metric); continue; }
    const set = byElement.get(finding.elementId) ?? new Set<DesignMetricIdV1>();
    set.add(finding.metric);
    byElement.set(finding.elementId, set);
  }
  return Object.freeze({ anywhere, byElement });
}

export interface DesignCouncilRevisionParserV2 {
  /** Throws `DesignCouncilRevisionRefusedError`; shaped for `requireStructuredOutputV1`. */
  readonly parse: (value: unknown) => DesignCouncilRevisionRequestV2;
  readonly lastRefusal: () => DesignCouncilRevisionRefusalV2 | null;
}

export function createDesignCouncilRevisionParserV2(expect: Readonly<{
  round: 1 | 2;
  role: StudioRoleV1;
  candidateDigest: StudioDigest;
  elementIds: readonly string[];
  findings: readonly DesignFindingV1[];
}>): DesignCouncilRevisionParserV2 {
  const ids = new Set(expect.elementIds);
  const citable = citableMetrics(expect.findings);
  let last: DesignCouncilRevisionRefusalV2 | null = null;
  const refuse = (code: DesignCouncilRevisionRefusalV2): DesignCouncilRevisionRefusedError => {
    last = code;
    return new DesignCouncilRevisionRefusedError(code);
  };

  const parse = (value: unknown): DesignCouncilRevisionRequestV2 => {
    const record = readExactDataRecord(value, {
      required: ['version', 'kind', 'round', 'role', 'candidateDigest', 'disposition', 'items'],
    });
    if (!record || record.version !== DESIGN_COUNCIL_V2 || record.kind !== 'design-council-revision-request') {
      throw refuse('revision-grammar-refused');
    }
    if (record.round !== expect.round) throw refuse('round-mismatch');
    if (record.role !== expect.role) throw refuse('role-mismatch');
    if (record.candidateDigest !== expect.candidateDigest) throw refuse('candidate-mismatch');
    if (!(DESIGN_COUNCIL_DISPOSITIONS_V2 as readonly unknown[]).includes(record.disposition)) {
      throw refuse('revision-grammar-refused');
    }
    // Read well past the budget so "too many" is distinguishable from "not an
    // array" for EVERY over-budget length, not just one.
    //
    // Reading at `max + 1` looked like it did that and did not:
    // `readDenseDataArray` returns null above its bound, so a 7-item reply
    // refused as `too-many-items` and an 8-item reply refused as
    // `revision-grammar-refused` — the exact conflation the comment claimed to
    // prevent, for every length but one. The reader still bounds the work; it
    // just bounds it far enough out that the count is the thing being reported.
    const rows = readDenseDataArray(record.items, DESIGN_COUNCIL_REVISION_ITEM_READ_LIMIT_V2);
    if (!rows) throw refuse('too-many-items');
    if (rows.length > DESIGN_COUNCIL_BUDGETS_V2.maxRevisionItems) throw refuse('too-many-items');

    const items: DesignCouncilRevisionItemV2[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const item = readExactDataRecord(row, { required: ['elementId', 'code', 'evidenceMetric'] });
      if (!item || typeof item.elementId !== 'string') throw refuse('revision-grammar-refused');
      if (!(DESIGN_COUNCIL_REVISION_CODES_V2 as readonly unknown[]).includes(item.code)) {
        throw refuse('revision-grammar-refused');
      }
      if (!ids.has(item.elementId)) throw refuse('unknown-element-id');
      const metric = item.evidenceMetric;
      if (metric !== null) {
        if (!(DESIGN_METRIC_IDS_V1 as readonly unknown[]).includes(metric)) throw refuse('revision-grammar-refused');
        const onElement = citable.byElement.get(item.elementId);
        const cited = metric as DesignMetricIdV1;
        if (!citable.anywhere.has(cited) && !(onElement?.has(cited) ?? false)) throw refuse('uncited-metric');
      }
      // One row per (element, code): the same request twice is a malformed reply,
      // not two votes, and deduplicating it silently would hide that.
      const key = `${item.elementId}\u0000${String(item.code)}`;
      if (seen.has(key)) throw refuse('revision-grammar-refused');
      seen.add(key);
      items.push(Object.freeze({
        code: item.code as DesignCouncilRevisionCodeV2,
        elementId: item.elementId,
        evidenceMetric: metric === null ? null : (metric as DesignMetricIdV1),
      }));
    }

    return Object.freeze({
      version: DESIGN_COUNCIL_V2,
      kind: 'design-council-revision-request' as const,
      round: expect.round,
      role: expect.role,
      candidateDigest: expect.candidateDigest,
      disposition: record.disposition as StudioCritiqueDispositionV1,
      items: Object.freeze(items),
    });
  };

  return Object.freeze({ lastRefusal: () => last, parse });
}

/**
 * The harness's own sentence about a closed revision request.
 *
 * `DesignCritiqueV1.rationale` has to be a string, so one is composed here from
 * the codes and the cited metrics. Not one character of it comes from the
 * provider: the whole point is that the V1 record carries a rendering of the
 * structured request rather than the prose the structured request replaced.
 */
export function describeDesignCouncilRevisionV2(request: DesignCouncilRevisionRequestV2): string {
  const items = request.items.map((item) => item.evidenceMetric === null
    ? `${item.code} on ${item.elementId} (observed, unmeasured)`
    : `${item.code} on ${item.elementId} (cites ${item.evidenceMetric})`);
  return `${request.role} ${request.disposition}: ${items.join('; ') || 'no revision requested'}`;
}

/** The closed clauses a request cites, deduplicated and ordered. */
export function designCouncilRevisionClausesV2(
  request: DesignCouncilRevisionRequestV2,
): readonly CreativeCouncilBriefClauseV1[] {
  const clauses = request.items.map((item) => DESIGN_COUNCIL_REVISION_CLAUSES_V2[item.code]);
  return Object.freeze([...new Set(clauses)].sort());
}

export interface DesignCouncilPreviewDescriptorV2 {
  readonly digest: StudioDigest;
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
}

/** One itemised ADR 0023 grant: this exact preview, to this exact role. */
export interface DesignCouncilPreviewGrantV2 {
  readonly previewDigest: StudioDigest;
  readonly role: StudioRoleV1;
}

/**
 * What CONSENT says about this preview for this role — not what was sent.
 *
 * The granted arm was once called `attached`, and that was a lie this module
 * told about itself. DT2 implements no image egress: the critique port is handed
 * a disposition and never the descriptor, let alone bytes. So `attached` named a
 * fact nobody had established, and the prompt built on it told the model the
 * image was "attached under an itemised consent grant" when the model was shown
 * nothing. Ask the diagnostic question — if egress were completely broken, that
 * field would still have read `attached`.
 *
 * `granted` says only what is actually known: a grant names this exact preview
 * for this role. Whether anything was transmitted is a separate fact, and until
 * a transport exists the answer is always no.
 */
export type DesignCouncilPreviewDispositionV2 = 'withheld' | 'granted';

export class DesignCouncilPreviewConsentError extends Error {
  readonly code: 'preview-consent-mismatch';

  constructor() {
    super('Design council preview consent grant does not name this preview.');
    this.name = 'DesignCouncilPreviewConsentError';
    this.code = 'preview-consent-mismatch';
  }
}

/**
 * Decides whether a preview may ride with a critique request.
 *
 * Withheld is the default and needs no grant. A grant naming this role must name
 * this preview; anything else throws. Note the asymmetry with the rest of this
 * lane: a bad *reply* is refused and the council carries on with fewer
 * directions, but a bad *consent grant* is a caller error and stops the turn,
 * because the caller is the harness and a harness that has the wrong idea about
 * what it may send is not a partial success.
 */
export function resolveDesignCouncilPreviewV2(input: Readonly<{
  preview: DesignCouncilPreviewDescriptorV2 | null;
  role: StudioRoleV1;
  grants?: readonly DesignCouncilPreviewGrantV2[];
}>): DesignCouncilPreviewDispositionV2 {
  const forRole = (input.grants ?? []).filter((grant) => grant.role === input.role);
  if (forRole.length === 0) return 'withheld';
  if (input.preview === null) throw new DesignCouncilPreviewConsentError();
  const digest = input.preview.digest;
  if (forRole.some((grant) => grant.previewDigest !== digest)) throw new DesignCouncilPreviewConsentError();
  return 'granted';
}
