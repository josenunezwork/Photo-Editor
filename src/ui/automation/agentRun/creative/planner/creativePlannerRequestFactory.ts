import type { CreativeWorkspaceSessionControllerV1 } from '@/automationRuntime/creativeSessionCoordinator';
import type { CreativeCandidateTemplateIdV1, CreativeCritiqueClauseV1, CreativePlanningImagePartV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { parseCreativeCritiqueRequestV1, parseCreativePlanningRequestV1 } from '@/lib/automation/agent/creative/creativeCandidateProposal';
import { AUTOMATION_CORE_BUDGETS, canonicalStableJson, digestCanonicalJson, sha256Bytes } from '@/lib/automation/core/index';
import { CREATIVE_BROWSER_PREVIEW_MAX_BYTES_V1, type CreativeBrowserProviderCaptureV1, type prepareCreativeBrowserProviderReviewV1 } from '@/lib/automation/provider/creativeBrowserProviderAdmission';

type ReviewInput = Parameters<typeof prepareCreativeBrowserProviderReviewV1>[0];
interface FactoryInput extends Pick<ReviewInput, 'provider' | 'runId' | 'providerGrant' | 'isCurrent'> {
  readonly controller: Pick<CreativeWorkspaceSessionControllerV1, 'getContext' | 'captureImage'>;
  readonly requestId: string;
}
export interface CreativePlannerDirectionsInputV1 extends FactoryInput {
  readonly goal: string;
  /** Only templates supported by the caller's checked local selection route. */
  readonly allowedTemplates: readonly CreativeCandidateTemplateIdV1[];
  readonly correctionScope?: 'region' | 'both-regions';
  readonly maxCandidates?: 1 | 2 | 3;
  /** Optional reference pixels are never added by default. */
  readonly includeReference?: boolean;
}
export interface CreativePlannerCritiqueInputV1 extends FactoryInput {
  readonly clauses: readonly CreativeCritiqueClauseV1[];
}

const canonical = (value: unknown): string => canonicalStableJson(value, AUTOMATION_CORE_BUDGETS.parser);
function binding(context: ReturnType<FactoryInput['controller']['getContext']>) {
  return { source: { ...context.source }, sourceDigest: context.sourceDigest, sessionId: context.sessionId,
    intentRevision: context.intentRevision, sequence: context.sequence,
    comparing: context.comparing === true, displayedCandidateAvailable: context.displayedCandidateAvailable !== false,
    candidateId: context.candidate?.identity.candidateId ?? null,
    referenceId: context.reference?.identity.candidateId ?? null,
    regionId: context.correctionContext?.region.acceptanceId ?? null };
}

/** Local assembly only. Existing opaque admission still validates PNGs, grants, and exact sharing. */
async function prepare(input: CreativePlannerDirectionsInputV1 | CreativePlannerCritiqueInputV1, signal: AbortSignal): Promise<ReviewInput | null> {
  try {
    const { controller, provider, runId, providerGrant, requestId, isCurrent: inputIsCurrent } = input;
    const context = controller.getContext(), bound = binding(context), boundJson = canonical(bound);
    const isCurrent = (): boolean => {
      try { return !signal.aborted && inputIsCurrent() === true && canonical(binding(controller.getContext())) === boundJson; }
      catch { return false; }
    };
    if (!isCurrent() || bound.comparing || !bound.displayedCandidateAvailable) return null;
    const critique = 'clauses' in input;
    const correction = !critique && context.correctionContext !== null;
    if (critique && (!bound.referenceId || !bound.candidateId)) return null;
    if (correction && (!bound.referenceId || !bound.candidateId || !bound.regionId || !input.correctionScope)) return null;
    const roles: CreativePlanningImagePartV1['role'][] = critique ? ['reference', 'candidate']
      : correction ? input.includeReference === true ? ['candidate', 'reference'] : ['candidate'] : ['current'];
    // Snapshot all request text/options before any asynchronous image capture.
    const payload = critique ? { version: 'creative-critique-request-v1', referenceCandidateId: bound.referenceId,
      candidateId: bound.candidateId, clauses: input.clauses.map(clause => ({ ...clause })) }
      : { version: 'creative-planning-request-v1', mode: correction ? 'correction' : 'initial',
        referenceCandidateId: correction ? bound.referenceId : null, parentCandidateId: correction ? bound.candidateId : null,
        regionAcceptanceId: correction ? bound.regionId : null, goal: input.goal, allowedTemplates: [...input.allowedTemplates],
        maxCandidates: input.maxCandidates ?? 3, scope: correction ? input.correctionScope : 'whole-photo' };
    const images: CreativePlanningImagePartV1[] = [], captures: CreativeBrowserProviderCaptureV1[] = [];
    for (const role of roles) {
      if (!isCurrent()) return null;
      const captured = await controller.captureImage(role);
      if (!captured || !isCurrent() || captured.blob.type !== 'image/png' || captured.blob.size > CREATIVE_BROWSER_PREVIEW_MAX_BYTES_V1) return null;
      const part = Object.freeze({ ...captured.part });
      const expectedId = role === 'current' ? null : role === 'reference' ? bound.referenceId : bound.candidateId;
      if (part.role !== role || part.candidateId !== expectedId) return null;
      const bytes = new Uint8Array(await captured.blob.arrayBuffer());
      if (await sha256Bytes(bytes) !== part.digest || !isCurrent()) return null;
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      images.push(part);
      captures.push(Object.freeze({ partId: part.partId, candidateId: part.candidateId, source: Object.freeze({ ...bound.source }), dataUrl: 'data:image/png;base64,' + btoa(binary) }));
    }
    const draft = { ...payload, requestId, sessionId: bound.sessionId, source: bound.source,
      intentRevision: bound.intentRevision, sequence: bound.sequence, images };
    const admissionDigest = await digestCanonicalJson({ request: draft, provider, runId, sourceDigest: bound.sourceDigest }, AUTOMATION_CORE_BUDGETS.parser);
    const request = critique ? parseCreativeCritiqueRequestV1({ ...draft, admissionDigest }) : parseCreativePlanningRequestV1({ ...draft, admissionDigest });
    if (!request || !isCurrent()) return null;
    return Object.freeze({ request, captures: Object.freeze(captures), provider, runId, providerGrant, isCurrent });
  } catch { return null; }
}

export function prepareCreativePlannerDirectionsV1(input: CreativePlannerDirectionsInputV1, signal: AbortSignal): Promise<ReviewInput | null> {
  return prepare(input, signal);
}
export function prepareCreativePlannerCritiqueV1(input: CreativePlannerCritiqueInputV1, signal: AbortSignal): Promise<ReviewInput | null> {
  return prepare(input, signal);
}
