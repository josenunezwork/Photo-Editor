/**
 * The council itself: N role-scoped provider calls, measured distinctness, and a
 * labelled preset fallback (DT2).
 *
 * ## What replaced what
 *
 * `planCreativeCouncilDirectionsV1` loops three frozen preset ids and builds a
 * "rationale" by interpolating `hierarchy[0]` and `hierarchy[1]` into a template
 * literal. That is not a council with weak output; it is a council with no
 * output. This module runs one independent, role-scoped call per direction —
 * different mandate, different slice of the brief, different reference facts —
 * so the directions differ because the questions differed, not because a sampler
 * was warm.
 *
 * ## Three properties this module refuses to fake
 *
 * 1. **Partial success is a result.** Two of three roles returning a valid
 *    specification produces two directions and says so. It is not an error, and
 *    it is emphatically not a reason to fall back to a preset and present it as
 *    authored — that substitution is the single most dishonest thing this
 *    program could ship. Only an *empty* council falls back.
 * 2. **Distinctness is measured before the person is told they have choices.**
 *    `assessDesignSetDistinctnessV2` runs over the returned set, and a collapsed
 *    board is shown short, with the maximal distinct subset surfaced and the
 *    rest withheld under the measured reason. A set of one is reported
 *    `not-comparable`, never `distinct`: `assessDesignSetDistinctnessV2` answers
 *    `distinct: true` for a single entry, which is true and proves nothing.
 * 3. **The tier is in the data.** `provider-authored` and `local-system-preset`
 *    are different arms of the returned union carrying different record types,
 *    so a preset cannot reach a caller through a field that says a model wrote
 *    it. There is no field to misread.
 *
 * ## Verification is per provenance arm
 *
 * The preset arm is regenerable, so it keeps V1's byte-identity check: rebuild
 * the set locally and compare canonical JSON. The authored arm is not
 * regenerable — a provider reply happens once — so it is checked structurally:
 * the closed reply grammar, the pinned specification parser, harness-owned
 * bindings, and a re-run of the distinctness measurement against what the board
 * claims. Loosening the preset arm to accommodate the authored one would have
 * deleted the only check the preset arm can actually make.
 *
 * Node/loopback only: `councilDispatch` is a Node-side module and a browser path
 * must not import it. Authority: none (ADR 0041). Budgets are cost, never
 * authority (ADR 0025) — nothing here reads telemetry to decide a status, an
 * order, or a value.
 */
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import {
  CouncilCallRefusedError,
  dispatchCouncilCallsV1,
  type CouncilCallContextV1,
  type CouncilCallRefusalV1,
  type CouncilCallTelemetryV1,
  type CouncilCallV1,
} from '@/lib/automation/provider/councilDispatch';
import {
  requireStructuredOutputV1,
  StructuredOutputRefusedError,
  type StructuredOutputCorrectionV1,
} from '@/lib/automation/provider/structuredOutcome';
import type { AutomationProvider } from '@/lib/automation/provider/providerModelSelection';
import {
  assessDesignSetDistinctnessV2,
  type DesignSetEntryV2,
  type DesignSetReportV2,
} from '@/lib/automation/studio/candidates/v2/distinctnessV2';
import type { StudioDigestV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import type { ReferenceFactsV1 } from '@/lib/automation/studio/references/referenceFacts';
import type {
  BrandPolicyV1,
  CreativeStudioBriefV1,
  ReferenceBoardV1,
  StudioRoleV1,
} from '@/lib/automation/studio/contracts';
import {
  planCreativeCouncilDirectionsV1,
  type CreativeCouncilDirectionV1,
} from './creativeCouncil';
import {
  DESIGN_COUNCIL_BUDGETS_V2,
  DESIGN_COUNCIL_V2,
  projectDesignCouncilRoleBriefV2,
  selectDesignCouncilRolesV2,
  type DesignCouncilKitViewV2,
} from './designCouncilRoles';
import {
  createDesignCouncilReplyParserV2,
  designCouncilDirectionDigestV2,
  sealDesignCouncilDirectionV2,
  verifyDesignCouncilDirectionV2,
  type DesignCouncilBindingsV2,
  type DesignCouncilDirectionV2,
  type DesignCouncilReplyRefusalV2,
} from './designCouncilReply';
import {
  buildDesignCouncilDirectionRequestV2,
  renderDesignCouncilSectionsV2,
  type DesignCouncilSectionV2,
} from './designCouncilPrompt';

export const DESIGN_COUNCIL_DEFAULT_TIMEOUT_MS_V2 = 120_000;
export const DESIGN_COUNCIL_DEFAULT_MAX_OUTPUT_TOKENS_V2 = 32_000;

/**
 * One role-scoped authoring turn. The transport is the caller's; this lane binds
 * none.
 *
 * Cost telemetry comes from `context.reportUsage`, which only the port can call
 * because only the port sees the provider response. A port that never calls it
 * leaves the board's token counts at zero, and that is the honest reading: no
 * usage was observed. Nothing on the board reads those numbers back to decide a
 * status, an order or a value (ADR 0025).
 */
export interface DesignCouncilTurnPortV2 {
  ask(input: Readonly<{
    role: StudioRoleV1;
    sections: readonly DesignCouncilSectionV2[];
    prompt: string;
    attempt: 1 | 2;
    /** Harness-authored, and never assembled from a rejected reply. */
    correction: StructuredOutputCorrectionV1 | null;
    context: CouncilCallContextV1;
  }>): Promise<string>;
}

export type DesignCouncilTierV2 = 'provider-authored' | 'local-system-preset';

export const DESIGN_COUNCIL_FALLBACK_REASONS_V2 = ['no-provider', 'all-directions-refused'] as const;
export type DesignCouncilFallbackReasonV2 = (typeof DESIGN_COUNCIL_FALLBACK_REASONS_V2)[number];

export interface DesignCouncilRefusalV2 {
  readonly role: StudioRoleV1;
  readonly refusal: CouncilCallRefusalV1;
  /** Which grammar rule the reply broke, when the dispatch code is not specific enough. */
  readonly detail: DesignCouncilReplyRefusalV2 | null;
}

/**
 * A direction the measurement refused to surface.
 *
 * It carries the whole direction, not just its digest, and that is deliberate:
 * a withheld record is the provenance of a refusal, and a refusal nobody can
 * re-measure is an assertion. `verifyDesignCouncilBoardV2` recomputes the
 * collapse from `directions` plus these, which is only possible if the
 * specification is still here.
 *
 * A surface renders `directions`. `withheld` is the receipt, never a second
 * board — that is the whole point of showing the board short.
 */
export interface DesignCouncilWithheldV2 {
  readonly direction: DesignCouncilDirectionV2;
  readonly reason: string;
}

/**
 * What the board knows about how far apart its directions are.
 *
 * Four states, because four different things can be true and collapsing any two
 * of them would let the board report success about something broken:
 *
 * - `distinct` — at least two directions, every pair measured, none collapsed.
 * - `collapsed` — measured, and some pair is a variation of one composition.
 * - `not-comparable` — fewer than two directions survived, so there was nothing
 *   to compare. A single direction is never a distinct board.
 * - `not-measured` — the preset tier, whose V1 layouts the V2 metric does not
 *   take. Saying `distinct` there would be an unmeasured claim.
 */
export type DesignCouncilDistinctnessV2 =
  | Readonly<{
    state: 'distinct'; pairsMeasured: number; report: DesignSetReportV2;
    distinctSubset: readonly string[]; reason: null;
  }>
  | Readonly<{
    state: 'collapsed'; pairsMeasured: number; report: DesignSetReportV2;
    distinctSubset: readonly string[]; reason: string;
  }>
  | Readonly<{
    state: 'not-comparable'; pairsMeasured: 0; report: null;
    distinctSubset: readonly string[]; reason: string;
  }>
  | Readonly<{
    state: 'not-measured'; pairsMeasured: 0; report: null;
    distinctSubset: readonly string[]; reason: string;
  }>;

interface DesignCouncilBoardCommonV2 {
  readonly version: typeof DESIGN_COUNCIL_V2;
  readonly kind: 'design-council-board';
  /** How many directions were asked for, which is not how many arrived. */
  readonly requested: number;
  readonly refusals: readonly DesignCouncilRefusalV2[];
  readonly distinctness: DesignCouncilDistinctnessV2;
  readonly telemetry: CouncilCallTelemetryV1;
  readonly summary: string;
}

export interface DesignCouncilAuthoredBoardV2 extends DesignCouncilBoardCommonV2 {
  readonly tier: 'provider-authored';
  readonly fallbackReason: null;
  readonly directions: readonly DesignCouncilDirectionV2[];
  readonly withheld: readonly DesignCouncilWithheldV2[];
}

export interface DesignCouncilPresetBoardV2 extends DesignCouncilBoardCommonV2 {
  readonly tier: 'local-system-preset';
  readonly fallbackReason: DesignCouncilFallbackReasonV2;
  /** Shipped system presets. Nothing here was authored by a model. */
  readonly presets: readonly CreativeCouncilDirectionV1[];
}

export type DesignCouncilBoardV2 = DesignCouncilAuthoredBoardV2 | DesignCouncilPresetBoardV2;

const ZERO_TELEMETRY: CouncilCallTelemetryV1 = Object.freeze({
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
  inputTokens: 0,
  latencyMs: 0,
  outputTokens: 0,
  requestCount: 0,
});

function notComparable(reason: string): DesignCouncilDistinctnessV2 {
  return Object.freeze({
    distinctSubset: Object.freeze([]), pairsMeasured: 0, reason, report: null, state: 'not-comparable' as const,
  });
}

/**
 * Distinctness over a set of directions.
 *
 * The pair-count check is not paranoia about `assessDesignSetDistinctnessV2`; it
 * is the question this program keeps asking of every number — what would this
 * report if the thing it describes were broken? A verdict computed over a
 * partial pair set would still answer `distinct: true`, and would be wrong in
 * exactly the direction that matters. So the count is stated and checked.
 */
export function assessDesignCouncilDistinctnessV2(
  entries: readonly DesignSetEntryV2[],
): DesignCouncilDistinctnessV2 {
  if (entries.length < 2) {
    return notComparable(`${entries.length} of the requested directions parsed, so no pair could be measured;`
      + ' a board of one is not a distinct board.');
  }
  const assessment = assessDesignSetDistinctnessV2(entries);
  if (!assessment) return notComparable('the distinctness metric refused this set, so nothing was measured.');
  const expectedPairs = (entries.length * (entries.length - 1)) / 2;
  if (assessment.pairs.length !== expectedPairs) {
    return notComparable(`the distinctness metric returned ${assessment.pairs.length} of ${expectedPairs}`
      + ' pairs, so the set was not fully measured.');
  }
  const report: DesignSetReportV2 = Object.freeze({
    collapsedPairs: assessment.collapsedPairs,
    distinctSubset: assessment.distinctSubset,
    pairs: assessment.pairs,
    version: assessment.version,
  });
  return assessment.distinct
    ? Object.freeze({
      distinctSubset: assessment.distinctSubset,
      pairsMeasured: assessment.pairs.length,
      reason: null,
      report,
      state: 'distinct' as const,
    })
    : Object.freeze({
      distinctSubset: assessment.distinctSubset,
      pairsMeasured: assessment.pairs.length,
      reason: assessment.reason,
      report,
      state: 'collapsed' as const,
    });
}

/**
 * The one line a UI may show without inventing wording.
 *
 * Every number is counted from the arrays actually on the board, never from
 * `requested`: a summary derived from the request would keep saying "3 of 3"
 * while showing one direction.
 */
export function designCouncilSummaryV2(board: DesignCouncilBoardV2): string {
  if (board.tier === 'local-system-preset') {
    return `${board.presets.length} shipped system presets, not authored directions`
      + ` (${board.fallbackReason}); 0 of ${board.requested} directions valid`;
  }
  const shown = board.directions.length;
  const valid = shown + board.withheld.length;
  const independence = board.distinctness.state === 'distinct'
    ? `${shown} structurally independent`
    : board.distinctness.state === 'collapsed'
      ? `${shown} structurally independent, ${board.withheld.length} withheld as variations`
      : 'independence not measured';
  return `${valid} of ${board.requested} directions valid; ${independence}`;
}

export interface DesignCouncilFallbackInputV2 {
  readonly brandPolicy: BrandPolicyV1 | null;
  readonly references: ReferenceBoardV1;
}

/**
 * The offline / keyless / everything-refused tier.
 *
 * Labelled twice over: `tier: 'local-system-preset'` on the board, and
 * `authoredBy: 'local-system-preset'` on every direction inside it, which is the
 * V1 record's own field. Its distinctness is `not-measured` because the V2
 * metric takes V2 specifications and a preset carries a V1 layout — reporting a
 * verdict it did not compute is precisely the defect class this lane deletes.
 */
export async function planDesignCouncilPresetTierV2(input: Readonly<{
  brief: CreativeStudioBriefV1;
  fallback: DesignCouncilFallbackInputV2;
  requested: number;
  reason: DesignCouncilFallbackReasonV2;
  refusals?: readonly DesignCouncilRefusalV2[];
  telemetry?: CouncilCallTelemetryV1;
  signal?: AbortSignal;
}>): Promise<DesignCouncilPresetBoardV2 | null> {
  const presets = await planCreativeCouncilDirectionsV1({
    brandPolicy: input.fallback.brandPolicy,
    brief: input.brief,
    references: input.fallback.references,
    signal: input.signal,
  });
  if (!presets) return null;
  const board: DesignCouncilPresetBoardV2 = {
    distinctness: Object.freeze({
      distinctSubset: Object.freeze([]),
      pairsMeasured: 0,
      reason: 'the preset tier carries V1 layouts, which the V2 distinctness metric does not take;'
        + ' these are shipped system presets, not a measured board.',
      report: null,
      state: 'not-measured' as const,
    }),
    fallbackReason: input.reason,
    kind: 'design-council-board',
    presets,
    refusals: Object.freeze([...(input.refusals ?? [])]),
    requested: input.requested,
    summary: '',
    telemetry: input.telemetry ?? ZERO_TELEMETRY,
    tier: 'local-system-preset',
    version: DESIGN_COUNCIL_V2,
  };
  return Object.freeze({ ...board, summary: designCouncilSummaryV2(board) });
}

export interface DesignCouncilRunInputV2 {
  readonly brief: CreativeStudioBriefV1;
  readonly kit: DesignCouncilKitViewV2 | null;
  readonly referenceFacts: readonly ReferenceFactsV1[];
  readonly bindings: DesignCouncilBindingsV2;
  /** What the preset tier is built from when no direction is authored. */
  readonly fallback: DesignCouncilFallbackInputV2;
  /** Default 3, never more than 5. */
  readonly directions?: number;
  /** `null` means no provider is configured; the preset tier answers instead. */
  readonly turn: DesignCouncilTurnPortV2 | null;
  readonly provider: AutomationProvider;
  readonly model?: string | null;
  readonly timeoutMs?: number;
  readonly maxOutputTokens?: number;
  readonly maxConcurrency?: number;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
}

interface AuthoredCallV2 {
  readonly role: StudioRoleV1;
  readonly direction: DesignCouncilDirectionV2;
}

/**
 * Runs the council.
 *
 * Throws only for a malformed *request* — a direction count outside 1..5 — which
 * is a programming error in the caller. Every provider outcome, including every
 * call refusing, is reported rather than thrown.
 */
export async function runDesignCouncilV2(input: DesignCouncilRunInputV2): Promise<DesignCouncilBoardV2 | null> {
  const requested = input.directions ?? DESIGN_COUNCIL_BUDGETS_V2.defaultDirections;
  const roles = selectDesignCouncilRolesV2(requested);
  if (!roles) throw new TypeError('A design council seats 1 to 5 roles.');

  if (input.turn === null) {
    return planDesignCouncilPresetTierV2({
      brief: input.brief, fallback: input.fallback, reason: 'no-provider', requested, signal: input.signal,
    });
  }
  const turn = input.turn;

  // Known before any call: a direction digest is the identity of "this role,
  // this mandate, this brief", which is what lets the reply parser be fully
  // synchronous and therefore able to earn the single corrective re-ask.
  const directionDigests = new Map<StudioRoleV1, StudioDigestV2>();
  for (const role of roles) {
    directionDigests.set(role, await designCouncilDirectionDigestV2(role, input.bindings.briefDigest));
  }

  const details = new Map<StudioRoleV1, DesignCouncilReplyRefusalV2>();
  const calls: readonly CouncilCallV1[] = roles.map((role) => Object.freeze({
    callId: role,
    maxOutputTokens: input.maxOutputTokens ?? DESIGN_COUNCIL_DEFAULT_MAX_OUTPUT_TOKENS_V2,
    model: input.model ?? null,
    provider: input.provider,
    role,
    timeoutMs: input.timeoutMs ?? DESIGN_COUNCIL_DEFAULT_TIMEOUT_MS_V2,
  }));

  const report = await dispatchCouncilCallsV1<AuthoredCallV2>({
    calls,
    maxConcurrency: input.maxConcurrency,
    now: input.now,
    run: async (context) => {
      const role = context.call.role as StudioRoleV1;
      const roleBrief = projectDesignCouncilRoleBriefV2({
        brief: input.brief, referenceFacts: input.referenceFacts, role,
      });
      const sections = buildDesignCouncilDirectionRequestV2({ brief: roleBrief, kit: input.kit, role });
      const prompt = renderDesignCouncilSectionsV2(sections);
      const parser = createDesignCouncilReplyParserV2({
        bindings: input.bindings, directionDigest: directionDigests.get(role)!, role,
      });
      try {
        const result = await requireStructuredOutputV1({
          ask: (attempt) => turn.ask({
            attempt: attempt.attempt, context, correction: attempt.correction, prompt, role, sections,
          }),
          maxBytes: DESIGN_COUNCIL_BUDGETS_V2.maxReplyBytes,
          parse: parser.parse,
        });
        return { direction: await sealDesignCouncilDirectionV2(result.value, result.attempts), role };
      } catch (error) {
        // A structured-output refusal is a refused call, not a transport failure:
        // the provider answered, and what it answered was not admissible. Anything
        // else — a timeout, an abort, a transport throwing — is re-raised for the
        // dispatcher to classify. Reporting a dead socket as a bad reply would be
        // a status that says the wrong thing about the wrong party.
        if (error instanceof StructuredOutputRefusedError) {
          const detail = parser.lastRefusal();
          if (detail !== null) details.set(role, detail);
          throw new CouncilCallRefusedError('structured-output-invalid');
        }
        throw error;
      }
    },
    signal: input.signal,
  });

  const authored = report.calls.flatMap((call) => (call.status === 'fulfilled' && call.value ? [call.value] : []));
  const refusals: readonly DesignCouncilRefusalV2[] = Object.freeze(report.calls.flatMap((call) => (
    call.status === 'refused' && call.refusal
      ? [Object.freeze({
        detail: details.get(call.role as StudioRoleV1) ?? null,
        refusal: call.refusal,
        role: call.role as StudioRoleV1,
      })]
      : []
  )));

  if (authored.length === 0) {
    return planDesignCouncilPresetTierV2({
      brief: input.brief,
      fallback: input.fallback,
      reason: 'all-directions-refused',
      refusals,
      requested,
      signal: input.signal,
      telemetry: report.telemetry,
    });
  }

  return sealAuthoredBoardV2({ authored, refusals, requested, telemetry: report.telemetry });
}

function sealAuthoredBoardV2(input: Readonly<{
  authored: readonly AuthoredCallV2[];
  refusals: readonly DesignCouncilRefusalV2[];
  requested: number;
  telemetry: CouncilCallTelemetryV1;
}>): DesignCouncilAuthoredBoardV2 {
  const distinctness = assessDesignCouncilDistinctnessV2(input.authored.map((call) => ({
    id: call.direction.specDigest, spec: call.direction.spec,
  })));
  // A collapsed board is shown short: the maximal distinct subset is surfaced and
  // the rest are withheld under the measured reason. No substitution, no top-up.
  const collapsedReason = distinctness.state === 'collapsed' ? distinctness.reason : null;
  const keep = collapsedReason === null ? null : new Set(distinctness.distinctSubset);
  const shown = keep === null ? input.authored : input.authored.filter((call) => keep.has(call.direction.specDigest));
  const withheld: readonly DesignCouncilWithheldV2[] = Object.freeze(
    keep === null || collapsedReason === null ? [] : input.authored
      .filter((call) => !keep.has(call.direction.specDigest))
      .map((call) => Object.freeze({ direction: call.direction, reason: collapsedReason })),
  );
  const board: DesignCouncilAuthoredBoardV2 = {
    directions: Object.freeze(shown.map((call) => call.direction)),
    distinctness,
    fallbackReason: null,
    kind: 'design-council-board',
    refusals: input.refusals,
    requested: input.requested,
    summary: '',
    telemetry: input.telemetry,
    tier: 'provider-authored',
    version: DESIGN_COUNCIL_V2,
    withheld,
  };
  return Object.freeze({ ...board, summary: designCouncilSummaryV2(board) });
}

function sortedCanonical(values: readonly string[]): string {
  return canonicalStableJson([...values].sort(), AUTOMATION_CORE_BUDGETS.parser);
}

/**
 * Refuses a forged board, per provenance arm.
 *
 * The preset arm regenerates and compares canonical JSON, which is exactly what
 * V1's `verifyDirections` does and the only check a regenerable set can make.
 *
 * The authored arm cannot regenerate anything, so it re-derives every direction
 * from its own parts and — the part that matters — re-measures distinctness over
 * the SAME set the board measured, which is `directions` plus `withheld`, and
 * requires the recorded verdict, pair count and surfaced subset to match. A
 * board that says `distinct` about a set that collapses fails here; so does one
 * that surfaces a direction the measurement excluded.
 */
export async function verifyDesignCouncilBoardV2(
  board: DesignCouncilBoardV2,
  input: Readonly<{
    brief: CreativeStudioBriefV1;
    bindings: DesignCouncilBindingsV2;
    fallback: DesignCouncilFallbackInputV2;
  }>,
): Promise<boolean> {
  if (board.version !== DESIGN_COUNCIL_V2 || board.kind !== 'design-council-board') return false;
  if (board.summary !== designCouncilSummaryV2(board)) return false;

  if (board.tier === 'local-system-preset') {
    if (board.distinctness.state !== 'not-measured') return false;
    const expected = await planCreativeCouncilDirectionsV1({
      brandPolicy: input.fallback.brandPolicy, brief: input.brief, references: input.fallback.references,
    });
    if (!expected || expected.length !== board.presets.length) return false;
    return board.presets.every((direction, index) => direction.authoredBy === 'local-system-preset'
      && canonicalStableJson(direction, AUTOMATION_CORE_BUDGETS.parser)
        === canonicalStableJson(expected[index]!, AUTOMATION_CORE_BUDGETS.parser));
  }

  const measuredSet = [...board.directions, ...board.withheld.map((entry) => entry.direction)];
  for (const direction of measuredSet) {
    if (!await verifyDesignCouncilDirectionV2(direction, input.bindings)) return false;
  }
  // One role authors one direction; two from one role would mean a reply carried
  // two specifications past the parser.
  const roles = measuredSet.map((direction) => direction.role);
  if (new Set(roles).size !== roles.length) return false;

  const measured = assessDesignCouncilDistinctnessV2(measuredSet.map((direction) => ({
    id: direction.specDigest, spec: direction.spec,
  })));
  if (measured.state !== board.distinctness.state) return false;
  if (measured.pairsMeasured !== board.distinctness.pairsMeasured) return false;
  if (sortedCanonical(measured.distinctSubset) !== sortedCanonical(board.distinctness.distinctSubset)) return false;

  const shown = board.directions.map((direction) => direction.specDigest);
  if (measured.state === 'collapsed') {
    // The surfaced board is exactly what the measurement admitted, and every
    // withheld entry states why it was withheld.
    if (sortedCanonical(shown) !== sortedCanonical(measured.distinctSubset)) return false;
    return board.withheld.every((entry) => entry.reason === measured.reason);
  }
  // Nothing was refused, so nothing may be withheld and everything is shown.
  return board.withheld.length === 0 && shown.length === measuredSet.length;
}
