/**
 * Critique rounds grounded in measurement, and the adapter that finally fills
 * `CreativeCouncilReadOnlyCritiquePortV1` (DT2).
 *
 * The port has been declared since CS4 with no implementation anywhere in the
 * tree. This module implements it — as read-only provider turns whose ordering
 * is the point.
 *
 * ## Why the ordering is the feature
 *
 * A critique turn receives DT3's findings first (numbers, units, legend), then
 * the candidate's own account of itself, and only then the preview; the last
 * section asks the model to reconcile the two. That order comes from the Sighted
 * Agent research and it is the reason the critique is worth running at all:
 * findings are harness-computed and not model-writable (ADR 0041), so a critique
 * that claims a candidate is legible can be checked against the number that says
 * it is not. Show the picture first and you get an opinion with the numbers read
 * as commentary; show the numbers first and the opinion has to survive them.
 *
 * The asymmetry is enforced, not hoped for. A revision request may cite only a
 * metric that was actually measured on the element it addresses (or on the whole
 * composition), and may address only an element the candidate actually contains.
 * `evidenceMetric: null` stays lawful for something no evaluator measures — the
 * null is what keeps "measured" and "observed" from blurring.
 *
 * ## What a critique may say
 *
 * A disposition and a bounded list of `(elementId, code)` rows. No prose. The
 * `rationale` on the projected `DesignCritiqueV1` is composed by the HARNESS
 * from those codes, so the V1 record carries a rendering of a structured request
 * rather than the free text the structured request replaced.
 *
 * Authority: none. A critique proposes; it cannot execute, publish, write
 * storage, author a value, or grade. The person still picks.
 */
import {
  digestCreativeStudioArtifactV1,
  parseDesignCritiqueV1,
  type CreativeStudioBriefV1,
  type DesignCandidateArtifactV1,
  type DesignCandidateSpecV1,
  type DesignCritiqueV1,
  type StudioCritiqueDispositionV1,
  type StudioDigest,
  type StudioRoleV1,
} from '@/lib/automation/studio/contracts';
import {
  requireStructuredOutputV1, StructuredOutputRefusedError,
  type StructuredOutputCorrectionV1,
} from '@/lib/automation/provider/structuredOutcome';
import type { DesignFindingV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import type { DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import type {
  CreativeCouncilAdvisoryStateV1,
  CreativeCouncilBriefClauseV1,
  CreativeCouncilConfidenceV1,
  CreativeCouncilReadOnlyCritiquePortV1,
} from './creativeCouncil';
import { DESIGN_COUNCIL_BUDGETS_V2, DESIGN_COUNCIL_V2 } from './designCouncilRoles';
import {
  buildDesignCouncilCritiqueRequestV2,
  renderDesignCouncilSectionsV2,
  type DesignCouncilSectionV2,
} from './designCouncilPrompt';
import {
  createDesignCouncilRevisionParserV2,
  describeDesignCouncilRevisionV2,
  designCouncilRevisionClausesV2,
  resolveDesignCouncilPreviewV2,
  type DesignCouncilPreviewDescriptorV2,
  type DesignCouncilPreviewDispositionV2,
  type DesignCouncilPreviewGrantV2,
  type DesignCouncilRevisionRefusalV2,
  type DesignCouncilRevisionRequestV2,
} from './designCouncilRevision';
import { countNoun } from '@/lib/shell/copyFormat';

/** The rationale ceiling `parseDesignCritiqueV1` enforces. Stated so the composer can respect it. */
const MAX_CRITIQUE_RATIONALE_CHARS = 512;

/** Everything a critique turn is allowed to see about one candidate. */
export interface DesignCouncilCandidateEvidenceV2 {
  readonly candidateDigest: StudioDigest;
  readonly spec: DesignCandidateSpecV2;
  /** Harness-computed. Nothing the model writes becomes one of these (ADR 0041). */
  readonly findings: readonly DesignFindingV1[];
  readonly preview: DesignCouncilPreviewDescriptorV2 | null;
}

export interface DesignCouncilCritiqueTurnPortV2 {
  ask(input: Readonly<{
    role: StudioRoleV1;
    round: 1 | 2;
    candidateDigest: StudioDigest;
    sections: readonly DesignCouncilSectionV2[];
    prompt: string;
    previewDisposition: DesignCouncilPreviewDispositionV2;
    attempt: 1 | 2;
    correction: StructuredOutputCorrectionV1 | null;
    signal?: AbortSignal;
  }>): Promise<string>;
}

export type DesignCouncilCritiqueRefusalV2 = DesignCouncilRevisionRefusalV2 | 'turn-failed';

export interface DesignCouncilCritiqueEntryV2 {
  readonly version: typeof DESIGN_COUNCIL_V2;
  readonly kind: 'design-council-critique';
  readonly round: 1 | 2;
  readonly role: StudioRoleV1;
  readonly candidateDigest: StudioDigest;
  readonly request: DesignCouncilRevisionRequestV2;
  /**
   * What CONSENT resolved to for this role — NOT whether the reviewer saw
   * pixels. DT2 sends no images at all, so the honest answer to "did it see
   * them" is always no; this records only whether a grant named this preview.
   */
  readonly previewDisposition: DesignCouncilPreviewDispositionV2;
  readonly findingsShown: number;
  readonly attempts: 1 | 2;
}

export interface DesignCouncilCritiqueRefusalRecordV2 {
  readonly round: 1 | 2;
  readonly role: StudioRoleV1;
  readonly candidateDigest: StudioDigest;
  readonly refusal: DesignCouncilCritiqueRefusalV2;
}

export type DesignCouncilCritiqueRoundCodeV2 =
  'completed' | 'cancelled' | 'invalid-input' | 'budget-exhausted' | 'already-run';

export interface DesignCouncilCritiqueRoundV2 {
  readonly version: typeof DESIGN_COUNCIL_V2;
  readonly kind: 'design-council-critique-round';
  readonly round: 1 | 2;
  /**
   * `completed` means the round ran every scheduled slot. It says nothing about
   * how many critiques survived — that is `entries` against `refusals`, and a
   * round where every reply was refused still completed.
   */
  readonly code: DesignCouncilCritiqueRoundCodeV2;
  readonly entries: readonly DesignCouncilCritiqueEntryV2[];
  readonly refusals: readonly DesignCouncilCritiqueRefusalRecordV2[];
}

function roundResult(
  round: 1 | 2,
  code: DesignCouncilCritiqueRoundCodeV2,
  entries: readonly DesignCouncilCritiqueEntryV2[],
  refusals: readonly DesignCouncilCritiqueRefusalRecordV2[],
): DesignCouncilCritiqueRoundV2 {
  return Object.freeze({
    code,
    entries: Object.freeze([...entries]),
    kind: 'design-council-critique-round' as const,
    refusals: Object.freeze([...refusals]),
    round,
    version: DESIGN_COUNCIL_V2,
  });
}

export type DesignCouncilCritiqueTurnOutcomeV2 =
  | Readonly<{ ok: true; entry: DesignCouncilCritiqueEntryV2 }>
  | Readonly<{ ok: false; refusal: DesignCouncilCritiqueRefusalV2 }>;

/**
 * One read-only critique turn.
 *
 * A preview consent mismatch is not a refusal — it throws. A refused reply means
 * the model answered badly and the council carries on; a grant that names the
 * wrong preview means the HARNESS is wrong about what it may send, and carrying
 * on quietly on the safe path would leave that belief uncorrected.
 */
export async function runDesignCouncilCritiqueTurnV2(input: Readonly<{
  round: 1 | 2;
  role: StudioRoleV1;
  evidence: DesignCouncilCandidateEvidenceV2;
  turn: DesignCouncilCritiqueTurnPortV2;
  grants?: readonly DesignCouncilPreviewGrantV2[];
  signal?: AbortSignal;
}>): Promise<DesignCouncilCritiqueTurnOutcomeV2> {
  const previewDisposition = resolveDesignCouncilPreviewV2({
    grants: input.grants, preview: input.evidence.preview, role: input.role,
  });
  const sections = buildDesignCouncilCritiqueRequestV2({
    candidateDigest: input.evidence.candidateDigest,
    findings: input.evidence.findings,
    preview: input.evidence.preview,
    previewDisposition,
    role: input.role,
    round: input.round,
    spec: input.evidence.spec,
  });
  const parser = createDesignCouncilRevisionParserV2({
    candidateDigest: input.evidence.candidateDigest,
    elementIds: input.evidence.spec.elements.map((element) => element.id),
    findings: input.evidence.findings,
    role: input.role,
    round: input.round,
  });
  try {
    const result = await requireStructuredOutputV1({
      ask: (attempt) => input.turn.ask({
        attempt: attempt.attempt,
        candidateDigest: input.evidence.candidateDigest,
        correction: attempt.correction,
        previewDisposition,
        prompt: renderDesignCouncilSectionsV2(sections),
        role: input.role,
        round: input.round,
        sections,
        signal: input.signal,
      }),
      maxBytes: DESIGN_COUNCIL_BUDGETS_V2.maxReplyBytes,
      parse: parser.parse,
    });
    return Object.freeze({
      entry: Object.freeze({
        attempts: result.attempts,
        candidateDigest: input.evidence.candidateDigest,
        findingsShown: input.evidence.findings.length,
        kind: 'design-council-critique' as const,
        previewDisposition,
        request: result.value,
        role: input.role,
        round: input.round,
        version: DESIGN_COUNCIL_V2,
      }),
      ok: true,
    });
  } catch (error) {
    // Only a REFUSAL is the provider's fault. `requireStructuredOutputV1`
    // re-raises transport errors unwrapped, and `parser.lastRefusal()` is sticky
    // across the two attempts inside one turn — so an untyped catch would take
    // attempt 1's `unknown-element-id` and pin it on attempt 2's dead socket,
    // reporting "the model addressed a nonexistent element" about a model that
    // never answered. `designCouncilBoard.ts` already draws this line and says
    // why; the critique turn has to draw the same one.
    if (error instanceof StructuredOutputRefusedError) {
      return Object.freeze({ ok: false, refusal: parser.lastRefusal() ?? 'revision-grammar-refused' });
    }
    return Object.freeze({ ok: false, refusal: 'turn-failed' as const });
  }
}

export interface DesignCouncilCritiqueSubjectV2 {
  /** The role that authored this candidate; it never reviews itself. */
  readonly authoredBy: StudioRoleV1;
  readonly evidence: DesignCouncilCandidateEvidenceV2;
}

/**
 * One critique round over every candidate.
 *
 * Reviewers are every seated role except the author of the candidate under
 * review. A council in which the author votes on its own proposal is a council
 * with N opinions and N-1 reviewers, and the arithmetic in the ledger would
 * quietly reward whoever proposed the most.
 */
export function designCouncilReviewersV2(
  roles: readonly StudioRoleV1[],
  author: StudioRoleV1,
): readonly StudioRoleV1[] {
  return Object.freeze(roles.filter((role) => role !== author));
}

export async function runDesignCouncilCritiqueRoundV2(input: Readonly<{
  round: 1 | 2;
  roles: readonly StudioRoleV1[];
  subjects: readonly DesignCouncilCritiqueSubjectV2[];
  turn: DesignCouncilCritiqueTurnPortV2;
  /** Every round already run, so round 2 can refuse to start before round 1 finished. */
  prior?: readonly DesignCouncilCritiqueRoundV2[];
  grants?: readonly DesignCouncilPreviewGrantV2[];
  signal?: AbortSignal;
}>): Promise<DesignCouncilCritiqueRoundV2> {
  const round = input.round;
  if (round !== 1 && round !== 2) return roundResult(1, 'invalid-input', [], []);
  if (input.subjects.length === 0 || input.roles.length === 0) return roundResult(round, 'invalid-input', [], []);
  const digests = input.subjects.map((subject) => subject.evidence.candidateDigest);
  if (new Set(digests).size !== digests.length) return roundResult(round, 'invalid-input', [], []);

  const prior = input.prior ?? [];
  // "Already run" is not "out of budget", and a round that spent nothing is not
  // run at all. Reporting both as `budget-exhausted` named the wrong cause, and
  // treating a zero-cost failure as spent locked the council out permanently:
  // a round 1 that came back `invalid-input` could never be retried (this guard
  // said it had already run) and round 2 could never start (it requires a
  // COMPLETED round 1), while `spent` stayed at 0 the whole time.
  //
  // The guard exists to stop double-spending, so it keys off what was actually
  // spent. A round that cost a provider call is closed; one that cost nothing
  // may be attempted again.
  const spentRound = prior.filter((entry) => entry.round === round
    && entry.entries.length + entry.refusals.length > 0);
  if (spentRound.length > 0) return roundResult(round, 'already-run', [], []);
  if (round === 2 && !prior.some((entry) => entry.round === 1 && entry.code === 'completed')) {
    return roundResult(round, 'budget-exhausted', [], []);
  }

  const slots = input.subjects.flatMap((subject) => designCouncilReviewersV2(input.roles, subject.authoredBy)
    .map((role) => ({ role, subject })));
  // Spend is turns TAKEN, not opinions received. A refused reply still cost a
  // provider call, and counting only the successes would let a council that kept
  // getting refused keep paying for more attempts under a budget that says it
  // has not spent anything.
  const spent = prior.reduce((total, entry) => total + entry.entries.length + entry.refusals.length, 0);
  if (spent + slots.length > DESIGN_COUNCIL_BUDGETS_V2.maxCritiques) {
    return roundResult(round, 'budget-exhausted', [], []);
  }

  const entries: DesignCouncilCritiqueEntryV2[] = [];
  const refusals: DesignCouncilCritiqueRefusalRecordV2[] = [];
  for (const slot of slots) {
    if (input.signal?.aborted) return roundResult(round, 'cancelled', entries, refusals);
    const outcome = await runDesignCouncilCritiqueTurnV2({
      evidence: slot.subject.evidence,
      grants: input.grants,
      role: slot.role,
      round,
      signal: input.signal,
      turn: input.turn,
    });
    if (outcome.ok) entries.push(outcome.entry);
    else {
      refusals.push(Object.freeze({
        candidateDigest: slot.subject.evidence.candidateDigest,
        refusal: outcome.refusal,
        role: slot.role,
        round,
      }));
    }
  }
  return roundResult(round, 'completed', entries, refusals);
}

export interface DesignCouncilStandingV2 {
  readonly candidateDigest: StudioDigest;
  readonly rank: number | null;
  readonly state: CreativeCouncilAdvisoryStateV1;
  readonly supportCount: number;
  readonly concernCount: number;
  readonly blockerCount: number;
  readonly supportingRoles: readonly StudioRoleV1[];
  readonly opposingRoles: readonly StudioRoleV1[];
  /** Sticky: a blocker raised in round 1 stays provenance even if round 2 softened. */
  readonly stickyBlockerRoles: readonly StudioRoleV1[];
}

export interface DesignCouncilLedgerV2 {
  readonly version: typeof DESIGN_COUNCIL_V2;
  readonly kind: 'design-council-ledger';
  readonly rounds: readonly DesignCouncilCritiqueRoundV2[];
  readonly standings: readonly DesignCouncilStandingV2[];
  readonly selection: null;
  readonly requiresHumanSelection: true;
}

function confidence(disposition: StudioCritiqueDispositionV1): CreativeCouncilConfidenceV1 {
  return disposition === 'blocker' ? 'high' : 'medium';
}

/**
 * Folds every round into standings that preserve ties and dissent.
 *
 * The rules are V1's, because V1 got them right and two councils grading
 * differently would be worse than either: the latest round per (candidate, role)
 * is the current opinion; a blocker is sticky provenance and suppresses that
 * role's later support; a candidate is `ranked` only when every eligible score
 * is distinct, `tied` when they are not, `uncertain` when nobody spoke, and
 * `blocked` when any blocker stands. `rank` is null in every state but `ranked`,
 * so a tie is never presented as an order.
 */
export function foldDesignCouncilLedgerV2(input: Readonly<{
  candidateDigests: readonly StudioDigest[];
  rounds: readonly DesignCouncilCritiqueRoundV2[];
}>): DesignCouncilLedgerV2 {
  const all = input.rounds.flatMap((round) => round.entries);

  // Validate before folding. V1's `synthesizeCreativeCouncilV1` rejects duplicate
  // (round, role, candidate) votes and unscheduled roles and returns null; this
  // port dropped every one of those checks, so two entries from one role in one
  // round both survived `latest`, were silently deduped on the support side and
  // double-counted on the concern side, and produced a wrong score with no
  // signal at all. These entries are harness-authored, so a duplicate is a
  // producer bug rather than untrusted input — it throws rather than returning a
  // quietly wrong ledger.
  const known = new Set(input.candidateDigests);
  const seen = new Set<string>();
  for (const entry of all) {
    if (!known.has(entry.candidateDigest)) {
      throw new TypeError('Design council ledger: an entry names a candidate the fold was not given.');
    }
    const key = `${entry.candidateDigest}\u0000${entry.role}\u0000${String(entry.round)}`;
    if (seen.has(key)) {
      throw new TypeError('Design council ledger: one role voted twice on one candidate in one round.');
    }
    seen.add(key);
  }

  const latest = all.filter((entry) => !all.some((other) => other.candidateDigest === entry.candidateDigest
    && other.role === entry.role && other.round > entry.round));

  const rows = input.candidateDigests.map((candidateDigest) => {
    const current = latest.filter((entry) => entry.candidateDigest === candidateDigest);
    const stickyBlockerRoles = [...new Set(all
      .filter((entry) => entry.candidateDigest === candidateDigest && entry.request.disposition === 'blocker')
      .map((entry) => entry.role))];
    const supportingRoles = [...new Set(current
      .filter((entry) => entry.request.disposition === 'support' && !stickyBlockerRoles.includes(entry.role))
      .map((entry) => entry.role))];
    // Sticky blockers are opposition even when the role's LATEST word is
    // support: the blocker is what suppressed that support in the first place.
    // Without them a role that blocked in round 1 and supported in round 2
    // appears in neither list, and the standing reads `blocked` with nobody
    // opposing and nobody supporting.
    const opposingRoles = [...new Set([
      ...current.filter((entry) => entry.request.disposition !== 'support').map((entry) => entry.role),
      ...stickyBlockerRoles,
    ])];
    // Counted by distinct ROLE, like support. Counting entries here while
    // counting roles there made `score` a difference between two different
    // units, so one role raising two concerns outweighed two roles supporting.
    const concernCount = [...new Set(current
      .filter((entry) => entry.request.disposition === 'concern')
      .map((entry) => entry.role))].length;
    return {
      blockerCount: stickyBlockerRoles.length,
      candidateDigest,
      concernCount,
      opposingRoles,
      score: supportingRoles.length - concernCount,
      stickyBlockerRoles,
      supportCount: supportingRoles.length,
      supportingRoles,
    };
  });

  const eligible = rows.filter((row) => row.blockerCount === 0 && row.supportCount + row.concernCount > 0);
  const mayRank = eligible.length > 0 && new Set(eligible.map((row) => row.score)).size === eligible.length;
  const ordered = mayRank ? [...eligible].sort((left, right) => right.score - left.score) : [];

  const standings = rows.map((row) => {
    const state: CreativeCouncilAdvisoryStateV1 = row.blockerCount > 0 ? 'blocked'
      : row.supportCount + row.concernCount === 0 ? 'uncertain'
        : mayRank ? 'ranked' : 'tied';
    return Object.freeze({
      blockerCount: row.blockerCount,
      candidateDigest: row.candidateDigest,
      concernCount: row.concernCount,
      opposingRoles: Object.freeze(row.opposingRoles),
      rank: state === 'ranked'
        ? ordered.findIndex((entry) => entry.candidateDigest === row.candidateDigest) + 1
        : null,
      state,
      stickyBlockerRoles: Object.freeze(row.stickyBlockerRoles),
      supportCount: row.supportCount,
      supportingRoles: Object.freeze(row.supportingRoles),
    });
  });

  return Object.freeze({
    kind: 'design-council-ledger' as const,
    requiresHumanSelection: true as const,
    rounds: Object.freeze([...input.rounds]),
    selection: null,
    standings: Object.freeze(standings),
    version: DESIGN_COUNCIL_V2,
  });
}

/**
 * The harness's own sentence about a closed revision request, guaranteed to fit
 * `DesignCritiqueV1`'s 512-character rationale.
 *
 * The long form names every code, element and cited metric. When six long ids
 * push it past the ceiling, the short form names the codes and the count — still
 * harness-composed, still derived from the request, and never a truncation of
 * anything a provider wrote, because a provider wrote none of it.
 */
export function composeDesignCritiqueRationaleV2(request: DesignCouncilRevisionRequestV2): string {
  const long = describeDesignCouncilRevisionV2(request);
  if (long.length <= MAX_CRITIQUE_RATIONALE_CHARS) return long;
  const codes = [...new Set(request.items.map((item) => item.code))].sort();
  const short = `${request.role} ${request.disposition}: ${countNoun(request.items.length, 'revision request')}`
    + ` (${codes.join(', ')})`;
  return short.length <= MAX_CRITIQUE_RATIONALE_CHARS
    ? short
    : `${request.role} ${request.disposition}: ${countNoun(request.items.length, 'revision request')}`;
}

/**
 * Projects a closed revision request into the V1 critique record.
 *
 * `rationale` is composed here; `evidence` is the closed clause vocabulary the
 * V1 council already filters to. No provider text survives the projection — the
 * V1 record ends up carrying a rendering of a structured request, which is the
 * whole reason the structured request exists.
 */
export function projectDesignCouncilCritiqueV1(
  request: DesignCouncilRevisionRequestV2,
  candidateDigest: StudioDigest,
): DesignCritiqueV1 | null {
  const evidence: readonly CreativeCouncilBriefClauseV1[] = designCouncilRevisionClausesV2(request);
  return parseDesignCritiqueV1({
    version: 'creative-studio-v1',
    kind: 'design-critique',
    role: request.role,
    candidateDigest,
    disposition: request.disposition,
    rationale: composeDesignCritiqueRationaleV2(request),
    evidence: [...evidence],
  });
}

/** The confidence the V1 council derives from a disposition. Re-exported for callers folding both. */
export function designCouncilCritiqueConfidenceV2(
  disposition: StudioCritiqueDispositionV1,
): CreativeCouncilConfidenceV1 {
  return confidence(disposition);
}

export interface DesignCouncilCritiquePortAdapterInputV2 {
  readonly turn: DesignCouncilCritiqueTurnPortV2;
  /**
   * The V2 evidence for a V1 candidate digest, or `null` when there is none.
   *
   * `null` is the honest answer and the adapter returns the port's own `null`
   * rather than running an unmeasured turn: a V1 candidate carries no V2
   * specification and therefore no DT3 findings, and a critique with nothing to
   * reconcile is just prose with a disposition attached.
   */
  readonly evidenceFor: (candidateDigest: StudioDigest) =>
  DesignCouncilCandidateEvidenceV2 | null | Promise<DesignCouncilCandidateEvidenceV2 | null>;
  readonly grants?: readonly DesignCouncilPreviewGrantV2[];
  readonly round?: 1 | 2;
}

/**
 * Fills `CreativeCouncilReadOnlyCritiquePortV1` with the real findings-first turn.
 *
 * The port's own signature is V1 throughout — a V1 candidate, a V1 artifact, and
 * a `DesignCritiqueV1` whose rationale is free text. Two of those DT2 must not
 * produce, so the adapter bridges: the caller supplies V2 evidence for a V1
 * candidate digest, the turn runs against the V2 specification and its findings,
 * and the closed revision request is projected back into the V1 record with a
 * harness-composed rationale.
 */
export function createDesignCouncilCritiquePortV1Adapter(
  input: DesignCouncilCritiquePortAdapterInputV2,
): CreativeCouncilReadOnlyCritiquePortV1 {
  return Object.freeze({
    async critique(request: Readonly<{
      role: StudioRoleV1;
      brief: CreativeStudioBriefV1;
      candidate: DesignCandidateSpecV1;
      artifact: DesignCandidateArtifactV1;
      signal: AbortSignal;
    }>): Promise<DesignCritiqueV1 | null> {
      // A candidate no V1 parser admits has no identity to look evidence up by,
      // so the port answers with its own "no critique" rather than throwing into
      // the V1 round driver, which would score it as a failed round.
      let candidateDigest: StudioDigest;
      try {
        candidateDigest = await digestCreativeStudioArtifactV1(request.candidate);
      } catch {
        return null;
      }
      const evidence = await input.evidenceFor(candidateDigest);
      if (!evidence) return null;
      if (evidence.candidateDigest !== candidateDigest) return null;
      const outcome = await runDesignCouncilCritiqueTurnV2({
        evidence,
        grants: input.grants,
        role: request.role,
        round: input.round ?? 1,
        signal: request.signal,
        turn: input.turn,
      });
      return outcome.ok ? projectDesignCouncilCritiqueV1(outcome.entry.request, candidateDigest) : null;
    },
  });
}
