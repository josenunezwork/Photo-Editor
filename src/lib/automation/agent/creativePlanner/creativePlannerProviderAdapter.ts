import { parseCreativeCritiqueReplyV1, parseCreativeCritiqueRequestV1, parseCreativePlanningRequestV1 } from '@/lib/automation/agent/creative/creativeCandidateProposal';
import type { CreativeCritiquePortV1, CreativeCritiqueRequestV1, CreativeCritiqueResultV1, CreativePlanningFailureCodeV1, CreativePlanningPortV1, CreativePlanningRequestV1, CreativePlanningResultV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { admitCreativePlannerCandidatesV1 } from './creativePlannerCandidateAdmission';

function current<T>(input: unknown, snapshot: T, parser: (input: unknown) => T | null, isCurrent: (request: T) => boolean): boolean {
  try {
    const live = parser(input);
    return live !== null && JSON.stringify(live) === JSON.stringify(snapshot) && isCurrent(snapshot);
  } catch { return false; }
}

/** Does no provider construction, image capture, admission minting or retry. */
async function dispatch(
  send: () => Promise<unknown>, signal: AbortSignal, isCurrent: () => boolean,
): Promise<Readonly<{ code: 'response'; response: unknown }> | Readonly<{ code: 'refused'; reason: CreativePlanningFailureCodeV1 }>> {
  if (signal.aborted) return Object.freeze({ code: 'refused', reason: 'cancelled' });
  if (!isCurrent()) return Object.freeze({ code: 'refused', reason: 'stale-request' });
  const cancelled = Symbol('creative-request-cancelled');
  let onAbort = (): void => {};
  const aborted = new Promise<typeof cancelled>((resolve) => {
    onAbort = () => resolve(cancelled);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    // Recheck after installing cancellation, immediately before the sole dispatch.
    if (signal.aborted) return Object.freeze({ code: 'refused', reason: 'cancelled' });
    if (!isCurrent()) return Object.freeze({ code: 'refused', reason: 'stale-request' });
    const response = await Promise.race([send(), aborted]);
    if (response === cancelled || signal.aborted) return Object.freeze({ code: 'refused', reason: 'cancelled' });
    if (!isCurrent()) return Object.freeze({ code: 'refused', reason: 'stale-request' });
    return Object.freeze({ code: 'response', response });
  } catch {
    return Object.freeze({ code: 'refused', reason: signal.aborted ? 'cancelled' : !isCurrent() ? 'stale-request' : 'provider-unavailable' });
  } finally { signal.removeEventListener('abort', onAbort); }
}

export async function requestCreativePlannerCandidatesV1(
  input: unknown, port: CreativePlanningPortV1, isCurrent: (request: CreativePlanningRequestV1) => boolean, signal: AbortSignal,
): Promise<CreativePlanningResultV1> {
  const request = parseCreativePlanningRequestV1(input);
  if (!request) return Object.freeze({ code: 'refused', reason: 'invalid-request' });
  const parts = request.images;
  const visualScopeMatches = request.mode === 'initial'
    ? parts.length === 1 && parts[0]?.role === 'current' && parts[0].candidateId === null
    : parts.length >= 1 && parts.length <= 2
      && parts.filter((part) => part.role === 'candidate' && part.candidateId === request.parentCandidateId).length === 1
      && parts.every((part) => part.role === 'candidate' || part.role === 'reference' && part.candidateId === request.referenceCandidateId);
  if (!visualScopeMatches) return Object.freeze({ code: 'refused', reason: 'invalid-request' });
  if (request.mode === 'initial' && (request.maxCandidates < 2 || request.allowedTemplates.length < 2)) {
    return Object.freeze({ code: 'refused', reason: 'insufficient-alternatives' });
  }
  const result = await dispatch(() => port.requestCandidates(request, signal), signal, () => current(input, request, parseCreativePlanningRequestV1, isCurrent));
  return result.code === 'refused' ? result : admitCreativePlannerCandidatesV1(result.response, request);
}

/** An independent explicit turn; candidate generation never calls this function. */
export async function requestCreativePlannerCritiqueV1(
  input: unknown, port: CreativeCritiquePortV1, isCurrent: (request: CreativeCritiqueRequestV1) => boolean, signal: AbortSignal,
): Promise<CreativeCritiqueResultV1> {
  const request = parseCreativeCritiqueRequestV1(input);
  if (!request) return Object.freeze({ code: 'refused', reason: 'invalid-request' });
  if (request.images.length !== 2 || request.images.filter((part) => part.role === 'reference').length !== 1 || request.images.filter((part) => part.role === 'candidate').length !== 1) {
    return Object.freeze({ code: 'refused', reason: 'invalid-request' });
  }
  const result = await dispatch(() => port.requestCritique(request, signal), signal, () => current(input, request, parseCreativeCritiqueRequestV1, isCurrent));
  if (result.code === 'refused') return result;
  const reply = parseCreativeCritiqueReplyV1(result.response, request);
  return reply ? Object.freeze({ code: 'reviewed', reply }) : Object.freeze({ code: 'refused', reason: 'invalid-response' });
}
