import { parseGeneralImageCompositeOutputBinding } from './compositeOutputProtocol';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImagePixels, type GeneralImageRequirementProof } from './types';
import { GENERAL_IMAGE_WORKING_INPUT_SCHEMA, type GeneralImageWorkingInputCapability, type GeneralImageWorkingScope, type GeneralImageWorkingScopeContext, type GeneralImageWorkingOutputProof, type GeneralImageWorkingReviewBinding, type GeneralImageWorkingAcceptedReview, type GeneralImageWorkingActivationRequest, type GeneralImageWorkingActivation, type GeneralImageWorkingServiceInput } from './workingInputTypes';

const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const nullableHash = (value: unknown): value is string | null => value === null || hash(value);
function ids(value: unknown): readonly string[] | null {
  const values = readDenseDataArray(value, GENERAL_IMAGE_LIMITS.maxLedgerRequirements);
  return values && values.every(id) && new Set(values).size === values.length ? Object.freeze(values as string[]) : null;
}
function pixels(value: unknown): GeneralImagePixels | null {
  const v = readExactDataRecord(value, { required: ['width', 'height', 'rgbaBase64'] });
  if (!v) return null;
  const decoded = decodeGeneralImagePixels(v as unknown as GeneralImagePixels);
  if (!decoded) return null;
  decoded.fill(0);
  return Object.freeze({ width: v.width as number, height: v.height as number, rgbaBase64: v.rgbaBase64 as string });
}
function dimensions(width: unknown, height: unknown): boolean {
  return count(width) && count(height) && width > 0 && height > 0 && width * height <= GENERAL_IMAGE_LIMITS.maxPixels;
}
function scopeContext(value: unknown): GeneralImageWorkingScopeContext | null {
  const v = readExactDataRecord(value, { required: ['goal', 'userDirections', 'requirements'] });
  const directions = v ? readDenseDataArray(v.userDirections, GENERAL_IMAGE_LIMITS.maxHistory) : null;
  const requirements = v ? readDenseDataArray(v.requirements, GENERAL_IMAGE_LIMITS.maxLedgerRequirements) : null;
  if (!v || !text(v.goal, GENERAL_IMAGE_LIMITS.maxGoalCharacters) || !directions || !directions.every(direction => text(direction, GENERAL_IMAGE_LIMITS.maxGoalCharacters * 2 + 64)) || !requirements || requirements.length === 0) return null;
  const parsed = requirements.map(raw => {
    const requirement = readExactDataRecord(raw, { required: ['id', 'text'], optional: ['proof'] });
    if (!requirement || !id(requirement.id) || !text(requirement.text, GENERAL_IMAGE_LIMITS.maxRequirementCharacters)) return null;
    let proof: GeneralImageRequirementProof | undefined;
    if (requirement.proof !== undefined) {
      const rawProof = readExactDataRecord(requirement.proof, { required: ['kind'], optional: ['visualRequirementIds'] });
      if (!rawProof) return null;
      if (rawProof.kind === 'visual' && rawProof.visualRequirementIds === undefined) proof = Object.freeze({ kind: 'visual' });
      else if (rawProof.kind === 'method-tested' || rawProof.kind === 'method-reused') {
        const visualRequirementIds = ids(rawProof.visualRequirementIds);
        if (!visualRequirementIds || visualRequirementIds.length === 0) return null;
        proof = Object.freeze({ kind: rawProof.kind, visualRequirementIds });
      } else return null;
    }
    return Object.freeze({ id: requirement.id, text: requirement.text, ...(proof ? { proof } : {}) });
  });
  if (parsed.some(requirement => requirement === null) || new Set(parsed.map(requirement => requirement?.id)).size !== parsed.length) return null;
  return Object.freeze({ goal: v.goal, userDirections: Object.freeze(directions as string[]), requirements: Object.freeze(parsed as NonNullable<typeof parsed[number]>[]) });
}
export function parseGeneralImageWorkingScope(value: unknown): GeneralImageWorkingScope | null {
  const v = readExactDataRecord(value, { required: ['taskId', 'intentEpoch', 'sourceSha256', 'protectionMaskSha256', 'serviceContextDigest', 'width', 'height', 'goal', 'userDirections', 'requirements'] });
  const context = v ? scopeContext({ goal: v.goal, userDirections: v.userDirections, requirements: v.requirements }) : null;
  return v && context && id(v.taskId) && count(v.intentEpoch) && hash(v.sourceSha256) && nullableHash(v.protectionMaskSha256) && nullableHash(v.serviceContextDigest) && dimensions(v.width, v.height)
    ? Object.freeze({ ...context, taskId: v.taskId, intentEpoch: v.intentEpoch, sourceSha256: v.sourceSha256, protectionMaskSha256: v.protectionMaskSha256, serviceContextDigest: v.serviceContextDigest, width: v.width as number, height: v.height as number }) : null;
}
export function parseGeneralImageWorkingInputCapability(value: unknown): GeneralImageWorkingInputCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === GENERAL_IMAGE_WORKING_INPUT_SCHEMA && typeof v.ready === 'boolean' ? Object.freeze({ version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, ready: v.ready }) : null;
}
export function parseGeneralImageWorkingOutputProof(value: unknown): GeneralImageWorkingOutputProof | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'outputId', 'kind', 'sourceSha256', 'protectionMaskSha256', 'scopeDigest', 'serviceContextDigest', 'width', 'height', 'candidatePixelDigest', 'candidatePngDigest', 'effectiveMaskSha256'], optional: ['origin'] });
  if (!v || v.version !== GENERAL_IMAGE_WORKING_INPUT_SCHEMA || !id(v.taskId) || !count(v.intentEpoch) || !id(v.outputId) || (v.kind !== 'python' && v.kind !== 'image-service' && v.kind !== 'image-derived-composition') || !hash(v.sourceSha256) || !nullableHash(v.protectionMaskSha256) || !hash(v.scopeDigest) || !nullableHash(v.serviceContextDigest) || !dimensions(v.width, v.height) || !hash(v.candidatePixelDigest) || !hash(v.candidatePngDigest) || !nullableHash(v.effectiveMaskSha256)) return null;
  const origin = v.origin === undefined ? null : parseGeneralImageCompositeOutputBinding(v.origin);
  if (v.origin !== undefined && !origin || v.kind === 'image-derived-composition' && (!origin || !hash(v.serviceContextDigest))) return null;
  return Object.freeze({ ...v, ...(origin ? { origin } : {}) }) as unknown as GeneralImageWorkingOutputProof;
}
export function parseGeneralImageWorkingReviewBinding(value: unknown): GeneralImageWorkingReviewBinding | null {
  const v = readExactDataRecord(value, { required: ['outputId', 'scopeDigest', 'candidate'] });
  const candidate = v ? pixels(v.candidate) : null;
  return v && id(v.outputId) && hash(v.scopeDigest) && candidate ? Object.freeze({ outputId: v.outputId, scopeDigest: v.scopeDigest, candidate }) : null;
}
export function parseGeneralImageWorkingAcceptedReview(value: unknown): GeneralImageWorkingAcceptedReview | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'outputId', 'acceptedReviewId', 'scopeDigest', 'candidatePixelDigest', 'reviewInputDigest', 'routingPolicyId', 'model', 'metRequirementIds', 'unmetRequirementIds'] });
  const met = v ? ids(v.metRequirementIds) : null; const unmet = v ? ids(v.unmetRequirementIds) : null;
  if (!v || v.version !== GENERAL_IMAGE_WORKING_INPUT_SCHEMA || !id(v.taskId) || !count(v.intentEpoch) || !id(v.outputId) || !id(v.acceptedReviewId) || !hash(v.scopeDigest) || !hash(v.candidatePixelDigest) || !hash(v.reviewInputDigest) || !hash(v.routingPolicyId) || !text(v.model, 100) || !met || !unmet || met.length + unmet.length > GENERAL_IMAGE_LIMITS.maxLedgerRequirements || met.some(id => unmet.includes(id))) return null;
  return Object.freeze({ ...v, metRequirementIds: met, unmetRequirementIds: unmet }) as unknown as GeneralImageWorkingAcceptedReview;
}
const activationKeys = ['version', 'taskId', 'intentEpoch', 'outputId', 'acceptedReviewId', 'selectionRevision', 'scopeDigest', 'sourceSha256', 'protectionMaskSha256', 'serviceContextDigest', 'goal', 'userDirections', 'requirements', 'width', 'height'] as const;
export function parseGeneralImageWorkingActivationRequest(value: unknown): GeneralImageWorkingActivationRequest | null {
  const v = readExactDataRecord(value, { required: activationKeys });
  const context = v ? scopeContext({ goal: v.goal, userDirections: v.userDirections, requirements: v.requirements }) : null;
  if (!v || v.version !== GENERAL_IMAGE_PROTOCOL || !id(v.taskId) || !count(v.intentEpoch) || !id(v.outputId) || !id(v.acceptedReviewId) || !count(v.selectionRevision) || !hash(v.scopeDigest) || !hash(v.sourceSha256) || !nullableHash(v.protectionMaskSha256) || !hash(v.serviceContextDigest) || !dimensions(v.width, v.height) || !context) return null;
  return Object.freeze({ ...v, ...context }) as unknown as GeneralImageWorkingActivationRequest;
}
export function parseGeneralImageWorkingActivation(value: unknown): GeneralImageWorkingActivation | null {
  const v = readExactDataRecord(value, { required: [...activationKeys, 'activationId', 'candidatePixelDigest', 'expiresAt'] });
  if (!v) return null;
  const request = parseGeneralImageWorkingActivationRequest(Object.fromEntries(activationKeys.map(key => [key, v[key]])));
  return request && id(v.activationId) && hash(v.candidatePixelDigest) && dimensions(v.width, v.height) && count(v.expiresAt) && v.expiresAt > 0 ? Object.freeze({ ...request, activationId: v.activationId, candidatePixelDigest: v.candidatePixelDigest, width: v.width as number, height: v.height as number, expiresAt: v.expiresAt }) : null;
}
export function parseGeneralImageWorkingServiceInput(value: unknown): GeneralImageWorkingServiceInput | null {
  const v = readExactDataRecord(value, { required: ['activationId', 'selectionRevision', 'scopeDigest', 'pixels'] });
  const current = v ? pixels(v.pixels) : null;
  return v && id(v.activationId) && count(v.selectionRevision) && hash(v.scopeDigest) && current ? Object.freeze({ activationId: v.activationId, selectionRevision: v.selectionRevision, scopeDigest: v.scopeDigest, pixels: current }) : null;
}
/** Scope excludes mutable satisfaction, selection, budgets and provider-authored history. */
export async function digestGeneralImageWorkingScope(input: GeneralImageWorkingScope): Promise<string> {
  const context = scopeContext({ goal: input.goal, userDirections: input.userDirections, requirements: input.requirements.map(requirement => ({ id: requirement.id, text: requirement.text, ...(requirement.proof ? { proof: requirement.proof } : {}) })) });
  if (!context || !id(input.taskId) || !count(input.intentEpoch) || !hash(input.sourceSha256) || !nullableHash(input.protectionMaskSha256) || !nullableHash(input.serviceContextDigest) || !dimensions(input.width, input.height)) throw new Error('Invalid working-input scope.');
  return sha256Text(canonicalStableJson({ ...context, taskId: input.taskId, intentEpoch: input.intentEpoch, sourceSha256: input.sourceSha256, protectionMaskSha256: input.protectionMaskSha256, serviceContextDigest: input.serviceContextDigest, width: input.width, height: input.height }, { maxDepth: 10, maxNodes: 2000, maxStringCodeUnits: 400000, maxUtf8Bytes: 1000000 }), { domain: 'general-image-working-scope-v1' });
}
