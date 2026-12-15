import type { CreativeAssignmentAttemptV1, CreativeAssignmentOperationValueV1, CreativeAssignmentSourceV1, ProjectContextManifestV1 } from './assignmentTypes';
import type { CreativeAssignmentCoveragePortV1 } from './assignmentPorts';
import { createCreativePartnerProviderLedgerV1, type CreativePartnerProviderClockV1 } from './providerLedger';
import { canonicalCreativePartnerProviderV1, parseCreativePartnerProviderRequestV1, parseCreativePartnerSharingScopeV1 } from './providerValidation';
import type { CreativePartnerProviderFailureV1, CreativePartnerProviderImageV1, CreativePartnerProviderLedgerRowV1, CreativePartnerProviderRequestV1, CreativePartnerSharingScopeV1 } from './providerTypes';

export interface CreativePartnerCoverageHostV1 {
  /** Trusted private source/descendant tickets; equal serialized descriptors are insufficient. */
  sourceIsCovered(source: CreativeAssignmentSourceV1, roots: readonly CreativeAssignmentSourceV1[]): boolean;
  imageIsCurrentAndCovered(image: CreativePartnerProviderImageV1, request: CreativePartnerProviderRequestV1): boolean;
  attemptIsCurrent(attempt: CreativeAssignmentAttemptV1): boolean;
  contextIsCurrent(context: ProjectContextManifestV1 | null): boolean;
  /** Whether the person's current choice is still the provider and model the agreement names. */
  recipientIsCurrent(provider: CreativePartnerSharingScopeV1['provider'], model: string): boolean;
}
export interface CreativePartnerCoverageReviewV1 { readonly token: object; readonly scope: CreativePartnerSharingScopeV1; }
/** The exact text and treatments a prepared request may carry, derived from one submitted brief. */
export interface CreativePartnerCoverageSelectionV1 {
  readonly selectedText: readonly string[];
  readonly operations: readonly CreativeAssignmentOperationValueV1['kind'][];
}
/** Host-local authority. Only the explicitly reviewed approval activates this factory. */
export function createCreativePartnerCoverageV1(input: unknown, host: CreativePartnerCoverageHostV1, clock?: CreativePartnerProviderClockV1) {
  const initialScope = parseCreativePartnerSharingScopeV1(input);
  if (!initialScope) return null;
  const identity = initialScope;
  let scope: CreativePartnerSharingScopeV1 | null = null;
  let pending: CreativePartnerCoverageReviewV1 | null = Object.freeze({ token: Object.freeze({}), scope: initialScope });
  let live = false, closed = false, generation = 0;
  let ledger: ReturnType<typeof createCreativePartnerProviderLedgerV1> | null = null;
  const leases = new Map<object, { reservation: object; request: CreativePartnerProviderRequestV1; generation: number; controller: AbortController }>();
  const safely = (check: () => boolean) => { try { return check() === true; } catch { return false; } };
  const scopeCurrent = () => scope !== null && safely(() => host.contextIsCurrent(scope!.context)) && safely(() => host.recipientIsCurrent(scope!.provider, scope!.model));
  const sourceCovered = (source: CreativeAssignmentSourceV1) => scope !== null && safely(() => host.sourceIsCovered(source, scope!.sources));
  const attemptCurrent = (attempt: CreativeAssignmentAttemptV1) => scope !== null && attempt.assignmentId === scope.assignmentId && attempt.sessionId === scope.sessionId
    && sourceCovered(attempt.source) && safely(() => host.attemptIsCurrent(attempt));
  const current = () => live && !closed && scopeCurrent() && ledger?.getSnapshot().status === 'current';
  const requestCovered = (request: CreativePartnerProviderRequestV1): boolean => {
    const active = scope;
    return !!active && current() && attemptCurrent(request.attempt) && request.provider === active.provider && request.model === active.model
      && canonicalCreativePartnerProviderV1(request.context) === canonicalCreativePartnerProviderV1(active.context)
      && active.selectedText.includes(request.text) && request.clauses.every(clause => active.selectedText.includes(clause.text))
      && request.operations.every(operation => active.operations.includes(operation))
      && request.images.every(part => part.bytes <= active.maxImageBytes && part.width <= active.maxImageEdge && part.height <= active.maxImageEdge
        && (part.role !== 'derived' || active.allowDerived) && (part.role !== 'reference' || active.referenceDigests.includes(part.digest))
        && (part.role !== 'original' || active.sources.some(source => canonicalCreativePartnerProviderV1(source) === canonicalCreativePartnerProviderV1(part.source)))
        && safely(() => host.imageIsCurrentAndCovered(part, request)));
  };
  const invalidateHandles = () => { generation++; for (const lease of leases.values()) lease.controller.abort(); };
  const port: CreativeAssignmentCoveragePortV1 = {
    getSnapshot: () => ledger?.getSnapshot() ?? Object.freeze({ allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 6, modelAttemptsSpent: 0, modelAttemptsLimit: 3, automaticRevisionsSpent: 0, automaticRevisionsLimit: 1, activeMillisecondsSpent: 0, activeMillisecondsLimit: 120_000, expiresAt: null }),
    /**
     * `.codex/cp0-contracts-and-decisions.md` § 7 holds two requests back for checking and revision, so a
     * proposal needs more remaining
     * allowance than a review does. Answering every stage on the review threshold let the runtime
     * raise a sharing review for a request `reserve` would then refuse — a review that cannot fund
     * what it authorizes. Ask the ledger about the purpose this stage will actually reserve. This
     * still grants nothing, reserves nothing and spends nothing.
     *
     * A proposal costs a request *and* one of CP0 §7's three model draft attempts, and the request
     * ceiling can be the looser of the two. Answering on requests alone let a review be raised for
     * a proposal whose render `beginModelAttempt` would then refuse `allowance-exhausted` — after
     * approving it had already spent a request. Both ceilings are asked here.
     */
    admit(attempt, stage) {
      // Read before permission: a review only renews permission, never the requests, drafts or time already used.
      if (stage === 'propose' && ledger && !ledger.couldFundProposal()) return { code: 'refused', reason: 'allowance-exhausted' };
      if (!current()) return { code: 'refused', reason: 'permission-required' };
      if (!attemptCurrent(attempt)) return { code: 'refused', reason: 'stale-attempt' };
      return ledger!.canRequest(stage === 'propose' ? 'proposal' : 'review') ? { code: 'admitted' } : { code: 'refused', reason: 'allowance-exhausted' };
    },
    revoke() { live = false; invalidateHandles(); ledger?.stop(); },
    continue(source) {
      if (closed || pending !== null || !scopeCurrent() || !sourceCovered(source) || !ledger || !ledger.continue()) return { code: 'refused', reason: 'permission-required' };
      live = true; return { code: 'covered' };
    },
  };
  return Object.freeze({
    port: Object.freeze(port),
    getReview: () => pending,
    approve(token: object): boolean {
      const review = pending;
      if (closed || !review || token !== review.token
        || !safely(() => host.contextIsCurrent(review.scope.context))
        || !review.scope.sources.every(source => safely(() => host.sourceIsCovered(source, review.scope.sources)))) return false;
      // Install a replacement only after its own exact approval. Continue cannot promote a pending review.
      if (!ledger) ledger = createCreativePartnerProviderLedgerV1(identity.agreementId, clock);
      else if (ledger.getSnapshot().status === 'revoked' && !ledger.continue()) return false;
      if (ledger.getSnapshot().status !== 'current') return false;
      scope = review.scope; pending = null;
      live = true; return true;
    },
    /**
     * `.codex/cp2-runtime-and-capabilities.md` § 5: added text, an added treatment or any other new selected
     * material requires revised
     * coverage. This reports that gap *before* a request is prepared, so the runtime can raise the
     * sharing decision again instead of preparing a request `reserve` would silently refuse. It
     * grants nothing: only `approve` installs a scope, and the ledger is untouched here.
     */
    selectionCovered(selection: CreativePartnerCoverageSelectionV1): boolean {
      const active = scope;
      return !!active && current()
        && selection.selectedText.every(text => active.selectedText.includes(text))
        && selection.operations.every(operation => active.operations.includes(operation));
    },
    cancelScopeReview(): void {
      pending = null;
      // The old agreement remains stopped; explicit Continue can revalidate it.
    },
    prepareScope(replacement: unknown): CreativePartnerCoverageReviewV1 | null {
      const next = parseCreativePartnerSharingScopeV1(replacement);
      if (closed || !next || next.agreementId !== identity.agreementId || next.assignmentId !== identity.assignmentId || next.sessionId !== identity.sessionId) return null;
      live = false; invalidateHandles(); ledger?.stop();
      pending = Object.freeze({ token: Object.freeze({}), scope: next }); return pending;
    },
    reserve(inputRequest: unknown, payloadDigest: string): object | null {
      const request = parseCreativePartnerProviderRequestV1(inputRequest);
      if (!request || !/^[a-f0-9]{64}$/.test(payloadDigest) || !requestCovered(request)) return null;
      const reservation = ledger!.reserve(request.requestId, request.purpose, payloadDigest);
      if (!reservation) return null;
      const token = Object.freeze({});
      leases.set(token, { reservation, request, generation, controller: new AbortController() }); return token;
    },
    /**
     * Why the `reserve` that just refused, refused — without reserving or spending anything. An
     * allowance that has run out and an agreement that never covered this request are different
     * facts, and reporting the ceiling as a permission problem invites a sharing review the
     * request could not have used. `stale-request` is the remaining case: the reservation state
     * moved under this request, such as a request id the ledger has already used.
     */
    reserveRefusal(inputRequest: unknown, payloadDigest: string): CreativePartnerProviderFailureV1 {
      const request = parseCreativePartnerProviderRequestV1(inputRequest);
      if (!request || !/^[a-f0-9]{64}$/.test(payloadDigest)) return 'invalid-request';
      if (!requestCovered(request)) return 'permission-required';
      return ledger!.canRequest(request.purpose) ? 'stale-request' : 'allowance-exhausted';
    },
    beginDispatch(token: object): boolean {
      const lease = leases.get(token);
      return !!lease && lease.generation === generation && !lease.controller.signal.aborted && requestCovered(lease.request) && ledger!.dispatch(lease.reservation);
    },
    isCurrent(token: object): boolean {
      const lease = leases.get(token);
      return !!lease && lease.generation === generation && !lease.controller.signal.aborted && requestCovered(lease.request);
    },
    signal(token: object): AbortSignal | null { return leases.get(token)?.controller.signal ?? null; },
    settle(token: object, outcome: Exclude<CreativePartnerProviderLedgerRowV1['outcome'], 'reserved' | 'dispatched' | 'not-sent'>): void {
      const lease = leases.get(token);
      if (!lease) return;
      ledger!.settle(lease.reservation, outcome); leases.delete(token);
    },
    beginModelAttempt(attempt: CreativeAssignmentAttemptV1, candidateId: string, options: { automaticRevision: boolean; revisionRequestId?: string }): boolean {
      return current() && attempt.origin === 'model' && attemptCurrent(attempt) && ledger!.beginModelAttempt(candidateId, options.automaticRevision, options.revisionRequestId);
    },
    beginActiveStage(): object | null { return current() ? ledger!.beginActiveStage() : null; },
    activeStageIsCurrent(token: object): boolean { return current() && (ledger?.activeStageIsCurrent(token) ?? false); },
    endActiveStage(token: object): boolean { return ledger?.endActiveStage(token) ?? false; },
    getLedger: () => ledger?.getRows() ?? Object.freeze([]),
    close(): void { live = false; closed = true; invalidateHandles(); ledger?.close(); },
  });
}
export type CreativePartnerCoverageV1 = NonNullable<ReturnType<typeof createCreativePartnerCoverageV1>>;
