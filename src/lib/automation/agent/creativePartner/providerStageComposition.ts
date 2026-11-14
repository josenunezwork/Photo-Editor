import { freezeDto } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import type { CreativeAssignmentCoveragePortV1, CreativeAssignmentNativeResultV1, CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentAllowanceV1, CreativeAssignmentAttemptV1, CreativeAssignmentClauseV1, CreativeAssignmentDraftV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentRefusalV1, CreativeAssignmentRefusedV1 } from './assignmentTypes';
import { createCreativeAssignmentDraftV1, digestCreativeAssignmentGraphV1, verifyCreativeAssignmentDraftV1 } from './assignmentCanonical';
import { createCreativePartnerCoverageV1, type CreativePartnerCoverageHostV1, type CreativePartnerCoverageReviewV1, type CreativePartnerCoverageSelectionV1, type CreativePartnerCoverageV1 } from './providerCoverage';
import { requestCreativePartnerProviderV1, type CreativePartnerProviderTransportV1 } from './providerAdapter';
import { prepareCreativePartnerProviderRequestV1, type CreativePartnerPreparedRequestV1 } from './providerRequest';
import { canonicalCreativePartnerProviderV1 } from './providerValidation';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1 } from './assignmentValidation';
import { creativeAssignmentSubmittedClauseIdsV1 } from './intentCompiler';
import type { CreativePartnerContextDispatchV1, CreativePartnerProviderCaptureV1, CreativePartnerProviderFailureV1, CreativePartnerProviderImageV1, CreativePartnerProviderRequestV1, CreativePartnerProviderV1, CreativePartnerSharingScopeV1 } from './providerTypes';

type RenderRequest = Parameters<CreativeAssignmentStagePortsV1['render']>[0];
type EvaluateRequest = Parameters<CreativeAssignmentStagePortsV1['evaluate']>[0];
type EvaluateResult = Awaited<ReturnType<CreativeAssignmentStagePortsV1['evaluate']>>;
export type CreativePartnerSemanticTransportResultV1 = Readonly<{ code: 'received'; request: CreativePartnerProviderRequestV1; reply: unknown }> | Readonly<{ code: 'unavailable' }>;
export interface CreativePartnerStageCaptureV1 {
  readonly code?: 'captured';
  readonly part: CreativePartnerProviderImageV1;
  readonly capture: CreativePartnerProviderCaptureV1;
  /** Closure over the actual native capture/frame ticket, never over this serialized descriptor alone. */
  isCurrent(): boolean;
}
/**
 * The runtime's coverage port plus the revised-coverage preflight this composition owns. The
 * runtime treats the extra member as optional, so a host predating it keeps the earlier behaviour.
 */
export type CreativePartnerCoveragePortV1 = CreativeAssignmentCoveragePortV1 & Readonly<{
  coversRequest(request: CreativeAssignmentStageRequestV1): boolean;
}>;
export interface CreativePartnerProviderStageOptionsV1 {
  readonly localStages: CreativeAssignmentStagePortsV1;
  readonly host: Omit<CreativePartnerCoverageHostV1, 'imageIsCurrentAndCovered'>;
  capture(request: CreativeAssignmentStageRequestV1, role: CreativePartnerProviderImageV1['role'], frame: CreativeAssignmentFrameV1 | null, signal: AbortSignal): Promise<CreativePartnerStageCaptureV1 | CreativeAssignmentRefusedV1>;
  transport(input: Readonly<{ prepared: CreativePartnerPreparedRequestV1; coverage: CreativePartnerCoverageV1; signal: AbortSignal; activeStage: object; contextDispatch?: CreativePartnerContextDispatchV1 }>): ReturnType<CreativePartnerProviderTransportV1>;
  readonly contextDispatch?: CreativePartnerContextDispatchV1;
  applyOperations(request: CreativeAssignmentStageRequestV1, values: readonly CreativeAssignmentOperationValueV1[], instanceIds: readonly string[]): CreativeAssignmentGraphV1 | CreativeAssignmentRefusedV1;
  evaluateModel(request: EvaluateRequest, semantic: CreativePartnerSemanticTransportResultV1, allowance: CreativeAssignmentAllowanceV1): Promise<EvaluateResult>;
  /** Local, inert interpretation for the model route; never a transport or capability grant. */
  interpretModel?: CreativeAssignmentStagePortsV1['interpret'];
  onCoverageChanged(): void;
}
/**
 * The words this submission is actually sending. `brief.originalText` stays the assignment's first
 * request — truthful history — so a later correction must carry its own wording instead. Hosts that
 * predate the runtime supplying it keep the earlier meaning.
 */
export const creativePartnerSubmittedTextV1 = (request: CreativeAssignmentStageRequestV1): string => {
  const supplied = (request as CreativeAssignmentStageRequestV1 & Readonly<{ text?: unknown }>).text;
  return typeof supplied === 'string' && supplied.trim().length > 0 ? supplied : request.brief.originalText;
};
/**
 * The clauses this submission is answerable for. `.codex/cp1-ask-experience.md` § 5 keeps an unmet
 * clause listed across submissions and `.codex/cp0-contracts-and-decisions.md` § 35 (R101) bounds one
 * submission at eight clauses with up to eight further
 * carried ones retained beside them, so the brief's list is not this request's list: a dispatched
 * request carries at most eight clauses, and a review is about the work this submission asked for.
 *
 * R112: the request states that set positively, as the interpretation that decided it stated it —
 * bounded at eight by construction. Subtracting the carried-*unmet* ids from the brief could not
 * be that set: a carried clause the workflow already executed is not unmet, so it stayed inside a
 * subset it was never part of, and nothing bounded what was left. An unreadable or over-budget
 * statement is ignored outright rather than half-trusted; a host predating it keeps the earlier
 * carried-subtraction meaning, and a submission indistinguishable from its own carry keeps the
 * whole brief, as the runtime does.
 */
export const creativePartnerSubmittedClausesV1 = (request: CreativeAssignmentStageRequestV1): readonly CreativeAssignmentClauseV1[] => {
  const stated = creativeAssignmentSubmittedClauseIdsV1(request);
  if (stated) {
    const ids = new Set<string>(stated);
    const submitted = request.brief.clauses.filter(clause => ids.has(clause.clauseId));
    if (submitted.length > 0) return submitted;
  }
  const supplied = (request as CreativeAssignmentStageRequestV1 & Readonly<{ carriedUnmetClauseIds?: unknown }>).carriedUnmetClauseIds;
  if (!Array.isArray(supplied) || supplied.some(id => typeof id !== 'string')) return request.brief.clauses;
  const carried = new Set<unknown>(supplied);
  const submitted = request.brief.clauses.filter(clause => !carried.has(clause.clauseId));
  return submitted.length > 0 ? submitted : request.brief.clauses;
};
/**
 * What one submission asked for, for an interpretation that states nothing itself. A composed
 * interpretation is not the compiler alone — CP12 context clauses join this submission beside the
 * carried ones, and a held protection is re-applied over the result — so this composition reads
 * the same fact off the two briefs: a clause copied through byte-identically is work the
 * submission started with; everything else is what this submission produced. The compiler touches
 * at most its eight wordings and copies the rest through untouched, so it agrees with the set the
 * compiler states, and it keeps context clauses inside the submission that raised them.
 */
const derivedSubmittedClauseIds = (before: readonly CreativeAssignmentClauseV1[],
  after: readonly CreativeAssignmentClauseV1[]): readonly string[] => {
  const started = new Set(before.map(clause => canonicalStableJson(clause, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)));
  return Object.freeze(after.filter(clause => !started.has(canonicalStableJson(clause, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)))
    .map(clause => clause.clauseId));
};
/**
 * Exactly the text and treatments a request built from this brief may carry. The sharing review
 * declares it and the coverage-gap signal re-derives it from the same place, so a review can never
 * declare one selection while a later request carries another.
 */
const sharingSelection = (request: CreativeAssignmentStageRequestV1): CreativePartnerCoverageSelectionV1 => Object.freeze({
  selectedText: Object.freeze([...new Set([creativePartnerSubmittedTextV1(request), ...request.brief.clauses.map(clause => clause.wording)])]),
  operations: Object.freeze([...new Set(request.brief.clauses.flatMap(clause => clause.operation && Object.hasOwn(CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1, clause.operation.kind) ? [clause.operation.kind] : []))]),
});
const workKey = (attempt: CreativeAssignmentAttemptV1): string => { const { attemptId: _attemptId, ...work } = attempt; return canonicalCreativePartnerProviderV1(work); };
const refused = (reason: CreativeAssignmentRefusedV1['reason']): CreativeAssignmentRefusedV1 => Object.freeze({ code: 'refused', reason });
const ASSIGNMENT_REFUSALS: ReadonlySet<string> = new Set<CreativeAssignmentRefusalV1>([
  'invalid-input', 'unsupported', 'needs-source', 'needs-target', 'needs-clarification',
  'stale-source', 'stale-attempt', 'stale-frame', 'stale-region', 'stale-context',
  'ownership-changed', 'proof-unavailable', 'capacity', 'clause-budget', 'cancelled', 'busy',
  'permission-required', 'allowance-exhausted', 'provider-unavailable',
  'recovery-required', 'publication-refused',
]);
/**
 * A stage reports the reason it actually has. Wire-only codes map onto the assignment vocabulary;
 * an assignment reason a capture or coverage check already produced is kept verbatim, so a refused
 * image or an uncovered request is never reported as an unavailable provider.
 */
const stageFailure = (reason: CreativeAssignmentRefusalV1 | CreativePartnerProviderFailureV1): CreativeAssignmentRefusedV1 =>
  refused(reason === 'expired' ? 'allowance-exhausted' : reason === 'stale-request' ? 'stale-attempt'
    : ASSIGNMENT_REFUSALS.has(reason) ? reason as CreativeAssignmentRefusalV1 : 'provider-unavailable');
const noAllowance: CreativeAssignmentAllowanceV1 = Object.freeze({ allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 6, modelAttemptsSpent: 0, modelAttemptsLimit: 3, automaticRevisionsSpent: 0, automaticRevisionsLimit: 1, activeMillisecondsSpent: 0, activeMillisecondsLimit: 120_000, expiresAt: null });

/** Runtime-owned composition. Review/route selection never starts work; submitted stages do. */
export function createCreativePartnerProviderStagesV1(options: CreativePartnerProviderStageOptionsV1) {
  let coverage: CreativePartnerCoverageV1 | null = null;
  let route: 'local' | 'model' = 'local', serial = 0, disposed = false, preparationEpoch = 0;
  let agreementId: string | null = null;
  let pendingImages: readonly CreativePartnerStageCaptureV1[] = [];
  const activeAborters = new Set<() => void>();
  /**
   * Settled stages whose product is still live: the native draft preview, its displayed frame and
   * the resources every later stage reads. CP0 §5 keeps that last settled view through Stop and
   * through cancelling a sharing review — both revoke this coverage — and CP0 §7 lets explicit
   * Continue revalidate the same agreement and correct that very draft. So only disposal fires
   * these; supersession by a newer settled draft, a source change and Dismiss Draft release the
   * product through the native port itself, never through a revoked allowance.
   */
  const retainedAborters = new Set<{ readonly attemptId: string; readonly cancel: () => void }>();
  const abortStages = () => { for (const abort of [...activeAborters]) abort(); for (const held of [...retainedAborters]) held.cancel(); };
  const abortPendingStages = () => { for (const abort of [...activeAborters]) abort(); };
  /** The runtime is done with this attempt's product; releasing it is its decision, not a signal's. */
  const releaseRetained = (attemptId: string) => { for (const held of [...retainedAborters]) if (held.attemptId === attemptId) held.cancel(); };
  const captures = new Map<string, CreativePartnerStageCaptureV1>();
  const drafts = new Map<string, { digest: string; attempt: string; purpose: 'proposal' | 'revision' | 'deterministic-revision'; requestId: string | null; creationAttemptId: string; renderAttemptId: string | null }>();
  const id = (kind: string) => `cp-${kind}-${++serial}`;
  const safe = (read: () => boolean) => { try { return read() === true; } catch { return false; } };
  const notify = () => { try { options.onCoverageChanged(); } catch { /* Presentation cannot mint or roll back coverage. */ } };
  const current = (attempt: CreativeAssignmentAttemptV1, signal: AbortSignal) => !disposed && !signal.aborted && safe(() => options.host.attemptIsCurrent(attempt));
  const capturedCurrent = (part: CreativePartnerProviderImageV1) => {
    const captured = captures.get(part.partId);
    return !!captured && safe(captured.isCurrent) && canonicalCreativePartnerProviderV1(captured.part) === canonicalCreativePartnerProviderV1(part);
  };
  const port = Object.freeze<CreativePartnerCoveragePortV1>({
    getSnapshot: () => coverage?.port.getSnapshot() ?? noAllowance,
    admit: (attempt, stage) => coverage?.port.admit(attempt, stage) ?? refused('permission-required'),
    // Stop and a cancelled sharing review both land here. They abort work still in flight and let
    // the coverage revoke every unspent execution handle, but they never tear down a settled,
    // displayed, unkept draft: that is the last settled view Continue is offered to work from.
    revoke() { abortPendingStages(); coverage?.port.revoke(); notify(); },
    continue(source) { const result = coverage?.port.continue(source) ?? refused('permission-required'); notify(); return result; },
    // Non-spending CP2 §5 preflight for the runtime: does the reviewed agreement already cover the
    // material this submission would send? A `false` means revised coverage, never a refusal.
    coversRequest: request => coverage?.selectionCovered(sharingSelection(request)) ?? false,
  });
  async function capture(request: CreativeAssignmentStageRequestV1, role: CreativePartnerProviderImageV1['role'], frame: CreativeAssignmentFrameV1 | null, signal: AbortSignal): Promise<CreativePartnerStageCaptureV1 | CreativeAssignmentRefusedV1> {
    if (!current(request.attempt, signal)) return refused('stale-attempt');
    let result: CreativePartnerStageCaptureV1 | CreativeAssignmentRefusedV1;
    try { result = await options.capture(request, role, frame, signal); } catch { return refused('proof-unavailable'); }
    if (result.code === 'refused') return result;
    if (!current(request.attempt, signal) || !safe(result.isCurrent) || result.part.role !== role || result.capture.partId !== result.part.partId
      || captures.has(result.part.partId) || frame && (result.part.frameId !== frame.frameId || result.part.branchId !== frame.branchId)) return refused('stale-frame');
    // Preserve the native currentness closure while owning immutable text and descriptor copies.
    const snapshot = Object.freeze({ part: freezeDto(structuredClone(result.part)), capture: Object.freeze({ ...result.capture }), isCurrent: result.isCurrent });
    captures.set(snapshot.part.partId, snapshot); return snapshot;
  }
  /**
   * One accounted stage. `retainProduct` marks a stage whose result outlives the call: the native
   * render leaves a live preview lease, a displayed frame and installed resources that the review,
   * Keep and every later stage read. The signal handed to such a stage therefore may not be aborted
   * merely because the stage returned — an abort is how the native host is told to tear that
   * product down, which is why the local route lets the assignment's own signal own it.
   */
  async function active<T>(request: CreativeAssignmentStageRequestV1, signal: AbortSignal, run: (token: object, activeSignal: AbortSignal) => Promise<T>,
    retainProduct = false): Promise<T | CreativeAssignmentRefusedV1> {
    if (!current(request.attempt, signal) || !coverage) return refused('permission-required');
    const token = coverage.beginActiveStage();
    if (!token) return refused('allowance-exhausted');
    const owner = coverage, controller = new AbortController();
    let timeout = false;
    let settle!: (value: CreativeAssignmentRefusedV1) => void;
    const boundary = new Promise<CreativeAssignmentRefusedV1>(resolve => { settle = resolve; });
    const abort = () => { controller.abort(); settle(refused(timeout ? 'allowance-exhausted' : 'cancelled')); };
    const release = () => { activeAborters.delete(cancel); retainedAborters.delete(held); signal.removeEventListener('abort', cancel); };
    const cancel = () => { abort(); release(); };
    const held = Object.freeze({ attemptId: request.attempt.attemptId, cancel });
    activeAborters.add(cancel);
    signal.addEventListener('abort', cancel, { once: true });
    const snapshot = owner.port.getSnapshot();
    const timer = setTimeout(() => { timeout = true; cancel(); }, Math.max(1, snapshot.activeMillisecondsLimit - snapshot.activeMillisecondsSpent));
    let retained = false;
    try {
      if (signal.aborted) cancel();
      const result = await Promise.race([run(token, controller.signal), boundary]);
      const settled = current(request.attempt, controller.signal) && owner.activeStageIsCurrent(token);
      retained = retainProduct && settled;
      return settled ? result : refused(timeout ? 'allowance-exhausted' : 'cancelled');
    } catch { return refused('provider-unavailable'); }
    finally {
      clearTimeout(timer);
      // A retained product is a settled native display, not work still in flight, so it stops
      // answering to the assignment's stage signal: Stop aborts that signal, and CP0 §5 keeps the
      // last settled view through Stop. The runtime releases this product deliberately — through
      // `release(attempt)`, supersession inside the native port, Dismiss Draft or disposal — and
      // `releaseRetained` is how that decision reaches the abort the native host listens for.
      if (retained) { activeAborters.delete(cancel); retainedAborters.add(held); signal.removeEventListener('abort', cancel); }
      else { release(); controller.abort(); }
      owner.endActiveStage(token); notify();
    }
  }
  async function send(request: CreativeAssignmentStageRequestV1, purpose: 'proposal' | 'review' | 'revision', token: object, signal: AbortSignal, frame: CreativeAssignmentFrameV1 | null = null) {
    const held: CreativePartnerStageCaptureV1[] = [];
    try {
      const roles: readonly CreativePartnerProviderImageV1['role'][] = purpose === 'review' ? ['reference', 'derived'] : request.currentDraft ? ['derived'] : ['original'];
      for (const role of roles) {
        const image = await capture(request, role, role === 'derived' ? frame : null, signal);
        if (image.code === 'refused') return image;
        held.push(image);
      }
      const graphDigest = await digestCreativeAssignmentGraphV1(request.graph);
      if (!graphDigest || !current(request.attempt, signal)) return refused('stale-attempt');
      const scope = coverage?.getReview()?.scope;
      // The operation set is the explicit submitted clause vocabulary, not an expanded catalog.
      const operations = sharingSelection(request).operations;
      if (!operations.length || scope) return refused('permission-required');
      const descriptor: CreativePartnerProviderRequestV1 = {
        version: 'creative-partner-provider-request-v1', requestId: id('request'), purpose,
        attempt: structuredClone(request.attempt), provider: approvedRecipient!.provider, model: approvedRecipient!.model,
        scope: structuredClone(request.scope), graphDigest: frame?.graphDigest ?? graphDigest, frameId: frame?.frameId ?? null,
        context: structuredClone(request.brief.context), text: creativePartnerSubmittedTextV1(request),
        clauses: creativePartnerSubmittedClausesV1(request).map(clause => ({ clauseId: clause.clauseId, text: clause.wording })), operations,
        images: held.map(image => structuredClone(image.part)),
      };
      const prepared = await prepareCreativePartnerProviderRequestV1(descriptor, held.map(image => ({ ...image.capture })), signal);
      if (!prepared || !coverage || !current(request.attempt, signal)) return refused('stale-attempt');
      const owner = coverage;
      return await requestCreativePartnerProviderV1(prepared, (value, activeSignal) => options.transport({ prepared: value, coverage: owner, signal: activeSignal, activeStage: token, contextDispatch: options.contextDispatch }), signal);
    } finally { for (const image of held) captures.delete(image.part.partId); }
  }
  let approvedRecipient: Readonly<{ provider: CreativePartnerProviderV1; model: string }> | null = null;
  async function propose(request: CreativeAssignmentStageRequestV1, signal: AbortSignal, purpose: 'proposal' | 'revision') {
    return active(request, signal, async (token, activeSignal) => {
      const result = await send(request, purpose, token, activeSignal);
      if (result.code !== 'proposed') return result.code === 'refused' ? stageFailure(result.reason) : refused('provider-unavailable');
      const built: CreativeAssignmentDraftV1[] = [];
      for (const candidate of result.proposal.candidates) {
        const graph = options.applyOperations(request, candidate.operations, candidate.operations.map(() => id('operation')));
        if ('code' in graph) return graph;
        const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: id('branch'), parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph });
        if (!draft || !current(request.attempt, activeSignal)) return refused('stale-attempt');
        drafts.set(draft.branchId, { digest: draft.graphDigest, attempt: workKey(request.attempt), purpose, requestId: result.request.requestId, creationAttemptId: request.attempt.attemptId, renderAttemptId: null });
        built.push(draft);
      }
      return Object.freeze({ code: 'proposed' as const, drafts: Object.freeze(built) });
    });
  }
  async function render(request: RenderRequest, signal: AbortSignal): Promise<CreativeAssignmentNativeResultV1> {
    return active(request, signal, async (_token, activeSignal) => {
      const registered = drafts.get(request.draft.branchId);
      if (!registered || registered.digest !== request.draft.graphDigest || registered.attempt !== workKey(request.attempt)
        || !await verifyCreativeAssignmentDraftV1(request.draft)) return refused('invalid-input');
      if (!coverage!.beginModelAttempt(request.attempt, request.draft.branchId, { automaticRevision: registered.purpose !== 'proposal',
        ...(registered.purpose === 'revision' ? { revisionRequestId: registered.requestId! } : {}) })) return refused('allowance-exhausted');
      registered.renderAttemptId = request.attempt.attemptId;
      return options.localStages.render(request, activeSignal);
    }, true);
  }
  const stages = Object.freeze<CreativeAssignmentStagePortsV1>({
    async observe(request, signal) {
      if (!current(request.attempt, signal)) return refused('stale-attempt');
      const result = await options.localStages.observe(request, signal);
      return current(request.attempt, signal) ? result : refused('stale-attempt');
    },
    async interpret(request, signal) {
      if (!current(request.attempt, signal)) return refused('stale-attempt');
      const interpreter = request.attempt.origin === 'model' ? options.interpretModel ?? options.localStages.interpret : options.localStages.interpret;
      const result = await interpreter(request, signal);
      if (!current(request.attempt, signal)) return refused('stale-attempt');
      // R112: an interpretation leaves here stating which clauses this submission asked for, so the
      // runtime never has to guess it back out of the brief. The interpreter's own statement wins;
      // a composed one that states nothing gets the fact read off the brief it started from.
      if (result.code !== 'interpreted') return result;
      return Object.freeze({ ...result,
        submittedClauseIds: creativeAssignmentSubmittedClauseIdsV1(result)
          ?? derivedSubmittedClauseIds(request.brief.clauses, result.brief.clauses) });
    },
    propose: (request, signal) => request.attempt.origin === 'local' ? options.localStages.propose(request, signal) : propose(request, signal, 'proposal'),
    render: (request, signal) => request.attempt.origin === 'local' ? options.localStages.render(request, signal) : render(request, signal),
    evaluate: (request, signal) => request.attempt.origin === 'local' ? options.localStages.evaluate(request, signal) : active(request, signal, async (token, stageSignal) => {
      const result = await send(request, 'review', token, stageSignal, request.frame);
      if (!current(request.attempt, stageSignal)) return refused('cancelled');
      if (result.code === 'review-response') return options.evaluateModel(request, { code: 'received', request: result.request, reply: result.reply }, coverage!.port.getSnapshot());
      // `.codex/cp2-runtime-and-capabilities.md` § 7: every evidence channel carries its own missing-evidence
      // reason. Only a model that
      // could be asked and answered nothing usable is `unavailable`; a review this harness could not
      // capture, cover or dispatch keeps its named reason so the runtime can state it. Neither
      // outcome admits semantic evidence, so a refused review still never reads as support.
      const failure = result.code === 'refused' ? stageFailure(result.reason) : refused('invalid-input');
      if (failure.reason !== 'provider-unavailable') return failure;
      return options.evaluateModel(request, { code: 'unavailable' }, coverage!.port.getSnapshot());
    }),
    dismissPreview: () => options.localStages.dismissPreview(),
    ...(options.localStages.showRetained ? { async showRetained(request, signal) {
      if (!current(request.attempt, signal) || request.frame.branchId !== request.draft.branchId
        || request.frame.graphDigest !== request.draft.graphDigest || canonicalCreativePartnerProviderV1(request.frame.attempt) !== canonicalCreativePartnerProviderV1(request.attempt)
        || !await verifyCreativeAssignmentDraftV1(request.draft) || !current(request.attempt, signal)) return refused('stale-frame');
      const result = await options.localStages.showRetained!(request, signal);
      if (!current(request.attempt, signal)) return refused('stale-attempt');
      return result;
    } } satisfies Pick<CreativeAssignmentStagePortsV1, 'showRetained'> : {}),
    release(attempt) { const key = workKey(attempt); for (const [branchId, draft] of drafts) if (draft.attempt === key && (draft.renderAttemptId === attempt.attemptId || draft.renderAttemptId === null && draft.creationAttemptId === attempt.attemptId)) drafts.delete(branchId); releaseRetained(attempt.attemptId); options.localStages.release(attempt); },
  });
  return Object.freeze({
    stages, coverage: port,
    getLedger: () => coverage?.getLedger() ?? Object.freeze([]),
    getOrigin: () => route,
    setRoute(value: 'local' | 'model'): void { route = value; },
    getSharingReview: () => coverage?.getReview() ? Object.freeze({ review: coverage.getReview()!, images: pendingImages.map(image => ({ ...image.capture, ...image.part })) }) : null,
    async prepareSharing(request: CreativeAssignmentStageRequestV1, recipient: Readonly<{ provider: CreativePartnerProviderV1; model: string }>, signal: AbortSignal): Promise<CreativePartnerCoverageReviewV1 | CreativeAssignmentRefusedV1> {
      const epoch = ++preparationEpoch;
      abortPendingStages();
      const original = await capture(request, 'original', null, signal);
      if (original.code === 'refused') return original;
      if (epoch !== preparationEpoch || !current(request.attempt, signal)) { captures.delete(original.part.partId); return refused('cancelled'); }
      const scope: CreativePartnerSharingScopeV1 = { version: 'creative-partner-sharing-scope-v1', agreementId: agreementId ?? id('agreement'),
        assignmentId: request.attempt.assignmentId, sessionId: request.attempt.sessionId, provider: recipient.provider, model: recipient.model,
        sources: [structuredClone(original.part.source)], referenceDigests: [original.part.digest], allowDerived: true,
        ...sharingSelection(request), context: structuredClone(request.brief.context),
        maxImageBytes: 1_048_576, maxImageEdge: 1024 };
      const review = coverage ? coverage.prepareScope(scope) : (coverage = createCreativePartnerCoverageV1(scope, { ...options.host, imageIsCurrentAndCovered: capturedCurrent }))?.getReview() ?? null;
      if (!review) { captures.delete(original.part.partId); return refused('invalid-input'); }
      for (const old of pendingImages) captures.delete(old.part.partId);
      pendingImages = [original];
      agreementId = scope.agreementId; notify(); return review;
    },
    approveSharing(token: object): boolean {
      const review = coverage?.getReview();
      if (!review || !pendingImages.every(image => safe(image.isCurrent)) || !coverage!.approve(token)) return false;
      approvedRecipient = { provider: review.scope.provider, model: review.scope.model };
      for (const image of pendingImages) captures.delete(image.part.partId); pendingImages = []; notify(); return true;
    },
    cancelSharing(): void { preparationEpoch++; coverage?.cancelScopeReview(); for (const image of pendingImages) captures.delete(image.part.partId); pendingImages = []; notify(); },
    /** Non-spending proof for CP08 policy; only a successful, still-unrendered revision dispatch qualifies. */
    async hasDispatchedRevision(draft: CreativeAssignmentDraftV1, attempt: CreativeAssignmentAttemptV1): Promise<boolean> {
      const registered = drafts.get(draft.branchId);
      const matches = () => !disposed && attempt.origin === 'model' && safe(() => options.host.attemptIsCurrent(attempt))
        && coverage?.port.getSnapshot().status === 'current' && drafts.get(draft.branchId) === registered
        && registered?.purpose === 'revision' && registered.renderAttemptId === null
        && registered.digest === draft.graphDigest && registered.attempt === workKey(attempt)
        && coverage.getLedger().some(row => row.requestId === registered.requestId && row.purpose === 'revision'
          && row.dispatchedAt !== null && row.outcome === 'response-received');
      return matches() && await verifyCreativeAssignmentDraftV1(draft) !== null && matches();
    },
    proposeRevision: (request: CreativeAssignmentStageRequestV1, signal: AbortSignal) => propose(request, signal, 'revision'),
    async renderRevision(request: RenderRequest, signal: AbortSignal): Promise<CreativeAssignmentNativeResultV1> {
      if (request.attempt.origin !== 'model' || drafts.has(request.draft.branchId) || !await verifyCreativeAssignmentDraftV1(request.draft)) return refused('invalid-input');
      drafts.set(request.draft.branchId, { digest: request.draft.graphDigest, attempt: workKey(request.attempt), purpose: 'deterministic-revision', requestId: null, creationAttemptId: request.attempt.attemptId, renderAttemptId: null });
      return render(request, signal);
    },
    dispose(): void { disposed = true; abortStages(); preparationEpoch++; coverage?.close(); pendingImages = []; captures.clear(); drafts.clear(); notify(); },
  });
}
