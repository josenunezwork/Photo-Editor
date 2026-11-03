/** Only the worker-authored stage summary advertises private actions; admission digests stay broker-only. */
import type { GeneralImageModelRequest, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { parseGeneralImageIntermediateTaskSummary } from '@/lib/automation/generalImage/intermediateTaskProtocol';
import type { GeneralImageIntermediateTaskProposal } from '@/lib/automation/generalImage/intermediateTaskTypes';

const closed = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
const literal = (value: string) => ({ type: 'string', enum: [value] });
export const GENERAL_IMAGE_INTERMEDIATE_GUIDANCE = ' The host may offer a private intermediate lifecycle in intermediateTask. This initial source-only grant allows one auxiliary image generation, one independent intended-use review and one composition. It does not widen the final source mask. The private artifact preview is not a candidate, accepted output, reference upload or CURRENT. First localize a synthesis region on the ORIGINAL source using existing region tools. intermediate-generate uses that original source and region; the worker intersects the raw region with the initial auxiliary envelope. When ready, intermediate-review supplies the exact intended use, bounded visual requirements and complete composition program. That code is retained privately and is not sent to the independent use critic. Only a usable result exposes a use ID. intermediate-compose supplies only the artifact and use IDs; changing code or use requires a fresh grant and is unavailable here. The retained composition program receives images["INTERMEDIATE"], the original source at images[context["sourceAssetId"]], and the final support mask. A composed image-derived result may be shown later only for review; it is not passed to ordinary Python as previous-candidate. Only when the host separately offers localRepairInput after an actual revise review may a bounded repair-integration experiment use exact REPAIR and ORIGINAL; each corrected descendant remains image-derived and requires a fresh expert generative review and explicit Keep. This does not enable CURRENT, raw references, method reuse or private artifact reuse. Final composition must preserve original alpha and every pixel outside the original final mask. A usable intermediate is not final acceptance: the composed image requires a separate generative critic and explicit Keep. Unusable or uncertain ends this lifecycle without another image or use review. Use only visual task requirements; method authoring, method selection, CURRENT continuation, unregistered REPAIR inputs and external references are unavailable for this initial source-only mode. Remaining planner calls exclude future model-review holds; finish honestly if the remaining stage cannot fit.';
function context(request: GeneralImageModelRequest) {
  if (request.role !== 'planner' || !request.shareEvidence) return null;
  const state = parseGeneralImageIntermediateTaskSummary(request.intermediateTask);
  if (!state || state.taskId !== request.taskId || state.intentEpoch !== request.intentEpoch) return null;
  const source = request.assets.find(asset => asset.role === 'source');
  if (!source || source.width !== state.width || source.height !== state.height || request.assets.some(asset => asset.role === 'reference')) return null;
  return { state, source };
}
export function intermediateTaskSchemas(request: GeneralImageModelRequest): readonly Record<string, unknown>[] {
  const checked = context(request); if (!checked || request.planRequired || request.remainingExperiments < 1) return [];
  const { state, source } = checked;
  if (state.stage === 'available' && state.remainingGenerations && request.imageServicesAllowed) {
    const regionIds = (request.regions ?? []).filter(region => region.sourceAssetId === source.id).map(region => region.id);
    const ids = request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id);
    if (!regionIds.length || !ids.length) return [];
    return [closed({ kind: literal('intermediate-generate'), sourceAssetId: literal(source.id), synthesisRegionId: { type: 'string', enum: regionIds }, prompt: { type: 'string', minLength: 1, maxLength: 4000 }, explanation: { type: 'string', minLength: 1, maxLength: 1000 }, requirementIds: { type: 'array', minItems: 1, maxItems: ids.length, items: { type: 'string', enum: ids } } })];
  }
  if (state.stage === 'ready' && state.remainingReviews && state.artifactId) return [closed({ kind: literal('intermediate-review'), artifactId: literal(state.artifactId), intendedUse: { type: 'string', minLength: 1, maxLength: 4000 }, requirements: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', minLength: 1, maxLength: 300 } }, program: { type: 'string', minLength: 1, maxLength: 32768 } })];
  if (state.stage === 'usable' && state.remainingConsumptions && state.artifactId && state.useId) return [closed({ kind: literal('intermediate-compose'), artifactId: literal(state.artifactId), useId: literal(state.useId) })];
  return [];
}
export function intermediateTaskProposalAllowed(request: GeneralImageModelRequest, proposal: GeneralImageProposal): boolean {
  if (!proposal.kind.startsWith('intermediate-')) return true;
  const checked = context(request); if (!checked || !intermediateTaskSchemas(request).length) return false;
  const action = proposal as GeneralImageIntermediateTaskProposal, { state, source } = checked;
  if (action.kind === 'intermediate-generate') return state.stage === 'available' && action.sourceAssetId === source.id && (request.regions ?? []).some(region => region.id === action.synthesisRegionId && region.sourceAssetId === source.id) && action.requirementIds.every(id => request.requirements.some(requirement => requirement.id === id && (!requirement.proof || requirement.proof.kind === 'visual')));
  if (action.kind === 'intermediate-review') return state.stage === 'ready' && action.artifactId === state.artifactId;
  return state.stage === 'usable' && action.artifactId === state.artifactId && action.useId === state.useId;
}
