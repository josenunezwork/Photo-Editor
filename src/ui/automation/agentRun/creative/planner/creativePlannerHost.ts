import type { CreativeCandidateProposalV1, CreativeCritiqueReplyV1, CreativeCritiqueRequestV1, CreativeCritiqueResultV1, CreativePlanningRequestV1, CreativePlanningResultV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { requestCreativePlannerCandidatesV1, requestCreativePlannerCritiqueV1 } from '@/lib/automation/agent/creativePlanner/creativePlannerProviderAdapter';
import { approveCreativeBrowserProviderReviewV1, prepareCreativeBrowserProviderReviewV1, revokeCreativeBrowserProviderAdmissionV1, type CreativeBrowserProviderCaptureV1, type CreativeBrowserProviderReviewV1 } from '@/lib/automation/provider/creativeBrowserProviderAdmission';
import { createCreativeBrowserProviderPortV1 } from '@/lib/automation/provider/creativeBrowserProviderTurn';

type ReviewInput = Parameters<typeof prepareCreativeBrowserProviderReviewV1>[0];
export interface CreativePlannerHostOptionsV1 {
  prepareDirections(signal: AbortSignal): Promise<ReviewInput | null>;
  prepareCritique(signal: AbortSignal): Promise<ReviewInput | null>;
  /** Retain a trusted proposal for requestId/index selection; this does not apply it. */
  onProposal(request: CreativePlanningRequestV1, proposal: CreativeCandidateProposalV1): boolean | Promise<boolean>;
  /** Original source/provider/request eligibility; own auditions may change displayed candidate epochs. */
  retainedProposalIsCurrent(request: CreativePlanningRequestV1): boolean;
  /** Resolve true only when the checked candidate frame is actually displayed. */
  onSelectCandidate(requestId: string, candidateIndex: number, signal: AbortSignal): Promise<boolean>;
  onCritique?(request: CreativeCritiqueRequestV1, reply: CreativeCritiqueReplyV1): void;
}

/** View projection of the exact locally prepared review, never the provider grant or key. */
export interface CreativePlannerSharingReviewV1 {
  readonly review: CreativeBrowserProviderReviewV1;
  readonly images: readonly Readonly<Pick<CreativeBrowserProviderCaptureV1, 'partId' | 'dataUrl'>>[];
}

export function createCreativePlannerHostV1(options: CreativePlannerHostOptionsV1) {
  let generation = 0;
  let disposed = false;
  let pending: { presentation: CreativePlannerSharingReviewV1; isCurrent: () => boolean } | null = null;
  let retained: { request: CreativePlanningRequestV1; proposal: CreativeCandidateProposalV1; isCurrent: () => boolean } | null = null;
  let controller: AbortController | null = null;
  let activeAdmission: object | null = null;

  const safelyCurrent = (read: () => boolean): boolean => {
    try { return !disposed && read() === true; } catch { return false; }
  };
  const cancel = (): void => {
    generation++;
    controller?.abort(); controller = null;
    if (pending) revokeCreativeBrowserProviderAdmissionV1(pending.presentation.review.token);
    if (activeAdmission) revokeCreativeBrowserProviderAdmissionV1(activeAdmission);
    pending = null; activeAdmission = null;
  };

  async function prepare(kind: 'directions' | 'critique', signal: AbortSignal): Promise<CreativePlannerSharingReviewV1 | null> {
    cancel();
    if (kind === 'directions') retained = null;
    if (disposed || signal.aborted) return null;
    const epoch = generation;
    const local = new AbortController(); controller = local;
    const abort = () => local.abort();
    signal.addEventListener('abort', abort, { once: true });
    try {
      const input = await (kind === 'directions' ? options.prepareDirections(local.signal) : options.prepareCritique(local.signal));
      if (!input || local.signal.aborted || signal.aborted || epoch !== generation || !safelyCurrent(input.isCurrent)
        || (kind === 'directions') !== (input.request.version === 'creative-planning-request-v1')) return null;
      // Copy the same encoded strings before admission's asynchronous digest work.
      const captures = input.captures.map((capture) => Object.freeze({ ...capture, source: Object.freeze({ ...capture.source }) }));
      const isCurrent = () => epoch === generation && !local.signal.aborted && !signal.aborted && safelyCurrent(input.isCurrent);
      const review = await prepareCreativeBrowserProviderReviewV1({ ...input, captures, isCurrent });
      if (!review) return null;
      if (!isCurrent()) { revokeCreativeBrowserProviderAdmissionV1(review.token); return null; }
      const presentation = Object.freeze({ review, images: Object.freeze(captures.map(({ partId, dataUrl }) => Object.freeze({ partId, dataUrl }))) });
      pending = { presentation, isCurrent };
      return presentation;
    } catch { return null; }
    finally { signal.removeEventListener('abort', abort); if (controller === local) controller = null; }
  }

  /** Sole approval call; the panel invokes it only from Request Directions/Review Result. */
  async function send(presentation: CreativePlannerSharingReviewV1, signal: AbortSignal): Promise<CreativePlanningResultV1 | CreativeCritiqueResultV1> {
    const prepared = pending;
    if (disposed || !prepared || prepared.presentation !== presentation) return { code: 'refused', reason: 'invalid-request' };
    if (signal.aborted) { cancel(); return { code: 'refused', reason: 'cancelled' }; }
    if (!safelyCurrent(prepared.isCurrent)) { cancel(); return { code: 'refused', reason: 'stale-request' }; }
    const admission = approveCreativeBrowserProviderReviewV1(presentation.review.token);
    pending = null;
    if (!admission) return { code: 'refused', reason: 'stale-request' };
    activeAdmission = admission;
    const epoch = generation;
    const local = new AbortController(); controller = local;
    const abort = () => { local.abort(); revokeCreativeBrowserProviderAdmissionV1(admission); };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const isCurrent = () => epoch === generation && !local.signal.aborted && safelyCurrent(prepared.isCurrent);
    const port = createCreativeBrowserProviderPortV1({ admission });
    try {
      const request = presentation.review.request;
      if (request.version === 'creative-planning-request-v1') {
        const result = await requestCreativePlannerCandidatesV1(request, port, isCurrent, local.signal);
        if (result.code !== 'proposed') return result;
        const retainedIsCurrent = () => safelyCurrent(() => options.retainedProposalIsCurrent(request));
        if (!isCurrent() || !retainedIsCurrent() || !await options.onProposal(request, result.proposal)
          || epoch !== generation || local.signal.aborted || !retainedIsCurrent()) return { code: 'refused', reason: 'stale-request' };
        retained = { request, proposal: result.proposal, isCurrent: retainedIsCurrent };
        return result;
      }
      const result = await requestCreativePlannerCritiqueV1(request, port, isCurrent, local.signal);
      if (result.code === 'reviewed') {
        if (!isCurrent()) return { code: 'refused', reason: 'stale-request' };
        options.onCritique?.(request, result.reply);
      }
      return result;
    } catch { return { code: 'refused', reason: local.signal.aborted ? 'cancelled' : 'provider-unavailable' }; }
    finally {
      signal.removeEventListener('abort', abort);
      revokeCreativeBrowserProviderAdmissionV1(admission);
      if (activeAdmission === admission) activeAdmission = null;
      if (controller === local) controller = null;
    }
  }

  async function select(requestId: string, candidateIndex: number, signal: AbortSignal): Promise<boolean> {
    const candidate = retained;
    if (disposed || activeAdmission || signal.aborted || !candidate || candidate.request.requestId !== requestId
      || !Number.isSafeInteger(candidateIndex) || candidateIndex < 0 || candidateIndex >= candidate.proposal.candidates.length || !safelyCurrent(candidate.isCurrent)) return false;
    cancel(); // Any prepared sharing referred to the previous exact frame.
    try { return await options.onSelectCandidate(requestId, candidateIndex, signal) && !signal.aborted && safelyCurrent(candidate.isCurrent); }
    catch { return false; }
  }

  return Object.freeze({
    prepareDirections: (signal: AbortSignal) => prepare('directions', signal),
    prepareCritique: (signal: AbortSignal) => prepare('critique', signal),
    send, select, cancel,
    dispose: () => { cancel(); retained = null; disposed = true; },
  });
}

export type CreativePlannerHostV1 = ReturnType<typeof createCreativePlannerHostV1>;
