/** Node-only use review; its model receipt accounts for one dispatch and grants no publication authority. */
import { requestProviderPreflight } from './providerPreflight';
import { hasNoOpenAIResponseToolUsage } from './openAIResponseToolUsage';
import { createHash } from 'node:crypto';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import { parseGeneralImageIntermediateArtifact, parseGeneralImageIntermediateGrant, parseGeneralImageIntermediateUse } from '@/lib/automation/generalImage/intermediateArtifactProtocol';
import type { GeneralImageIntermediateArtifact, GeneralImageIntermediateGrant } from '@/lib/automation/generalImage/intermediateArtifactTypes';
import type { GeneralImageInspectionRect, GeneralImageModelReceipt, GeneralImageModelRoutingPolicy, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { isRecord } from '@/lib/guards';
import type { IntermediateUseReviewInput, IntermediateUseReviewResult } from './intermediateArtifactExecution';
import { prepareIntermediateArtifactReview, validateIntermediateArtifactReviewResponse } from './intermediateArtifactReviewContract';
import { parseProviderUsage, upperModelCostMicros } from './providerRouting';

const endpoint = 'https://api.openai.com/v1/responses';
const revision = 'ordinary-intermediate-use-openai-v1';
const canonical = (value: unknown) => canonicalStableJson(value, { maxDepth: 8, maxNodes: 500, maxStringCodeUnits: 16000, maxUtf8Bytes: 64000 });
const digest = (domain: string, value: unknown) => createHash('sha256').update(`${domain}\n${canonical(value)}`).digest('hex');
type ImageService = NonNullable<GeneralImageWorkerStatus['imageService']>;

export interface OrdinaryIntermediateReviewRequest {
  readonly input: IntermediateUseReviewInput;
  readonly grant: GeneralImageIntermediateGrant;
  readonly artifact: GeneralImageIntermediateArtifact;
  readonly routingPolicy: GeneralImageModelRoutingPolicy;
  readonly imageService: ImageService;
  readonly isCurrent: () => boolean;
  readonly detailRect?: GeneralImageInspectionRect;
}
export interface OrdinaryIntermediateReviewResult {
  readonly result: IntermediateUseReviewResult;
  readonly receipt: GeneralImageModelReceipt;
  readonly reviewReceipt: ReturnType<typeof validateIntermediateArtifactReviewResponse>['receipt'];
}
export interface OrdinaryIntermediateReviewBackend {
  reviewIntermediate(request: OrdinaryIntermediateReviewRequest, signal: AbortSignal, deadlineAt?: number): Promise<OrdinaryIntermediateReviewResult>;
}

/** The grant binds both disclosed recipients; unsupported policies have no substitute reviewer. */
export function ordinaryIntermediateReviewIdentity(policyValue: GeneralImageModelRoutingPolicy, imageValue: ImageService) {
  const policy = parseGeneralImageModelRoutingPolicy(policyValue);
  const image = readExactDataRecord(imageValue, { required: ['provider', 'model', 'executionRevision', 'maxCostMicrosPerCall'] });
  if (!policy || policy.plannerProvider !== 'openai' || policy.plannerAdapterRevision !== 'openai-responses-v1' || policy.maxInputTokens !== 64000 || policy.maxOutputTokens !== 8192 || !image || ['provider', 'model', 'executionRevision'].some(key => typeof image[key] !== 'string' || !(image[key] as string).trim() || (image[key] as string).length > 200) || typeof image.maxCostMicrosPerCall !== 'number' || !Number.isSafeInteger(image.maxCostMicrosPerCall) || image.maxCostMicrosPerCall < 1 || image.maxCostMicrosPerCall > 100_000_000) return null;
  const expert = policy['expert-critic'];
  try {
    if (upperModelCostMicros(expert.model, policy.maxInputTokens, policy.maxOutputTokens) > expert.maxCostMicrosPerCall) return null;
    const reviewer = { revision, endpoint, policy, route: 'expert-critic', model: expert.model, serviceTier: 'default' };
    const reviewerIdentity = digest('general-image-ordinary-intermediate-reviewer-v1', reviewer);
    return Object.freeze({ reviewerIdentity, recipientDigest: digest('general-image-ordinary-intermediate-recipients-v1', { reviewer, imageService: image }), reviewerModel: expert.model, reviewCeilingMicros: expert.maxCostMicrosPerCall });
  } catch { return null; }
}

async function boundedRaw(response: Response): Promise<string> {
  if (!response.body) throw new Error('Missing review response.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      length += part.value.byteLength;
      if (length > 262144) { await reader.cancel(); throw new Error('Review response exceeds limit.'); }
      chunks.push(part.value);
    }
    return Buffer.concat(chunks, length).toString('utf8');
  } finally { reader.releaseLock(); }
}

export function createOrdinaryIntermediateReviewAdapter(options: Readonly<{ key: string; fetcher: typeof fetch; routing: (signal: AbortSignal) => Promise<GeneralImageModelRoutingPolicy> }>): OrdinaryIntermediateReviewBackend {
  return {
    async reviewIntermediate(request, callerSignal, deadlineAt) {
      let receipt: GeneralImageModelReceipt | undefined;
      const controller = new AbortController();
      const abort = () => controller.abort();
      callerSignal.addEventListener('abort', abort, { once: true });
      if (callerSignal.aborted) abort();
      const timeout = deadlineAt === undefined ? undefined : setTimeout(abort, Math.max(0, Math.min(2147483647, deadlineAt - Date.now())));
      const signal = controller.signal;
      try {
        const grant = parseGeneralImageIntermediateGrant(request.grant);
        const artifact = parseGeneralImageIntermediateArtifact(request.artifact);
        const use = parseGeneralImageIntermediateUse(request.input.use);
        if (!grant || !artifact || !use) throw new Error('Review binding is invalid.');
        const input = Object.freeze({ ...request.input, source: Object.freeze({ ...request.input.source }), artifact: Object.freeze({ ...request.input.artifact }), finalSupport: Object.freeze({ ...request.input.finalSupport }), requirements: Object.freeze([...request.input.requirements]), use });
        const detailRect = request.detailRect ? Object.freeze({ ...request.detailRect }) : undefined;
        const policy = parseGeneralImageModelRoutingPolicy(request.routingPolicy);
        const imageService = Object.freeze({ ...request.imageService });
        const identity = policy && ordinaryIntermediateReviewIdentity(policy, imageService);
        const isCurrent = request.isCurrent;
        const current = () => !signal.aborted && Date.now() < grant.expiresAt && Date.now() < artifact.expiresAt && (deadlineAt === undefined || Date.now() < deadlineAt) && isCurrent();
        const requireCurrent = () => { if (!current()) throw new Error('Review is no longer current.'); };
        if (!options.key || !policy || !identity || identity.reviewerIdentity !== input.reviewerIdentity || identity.recipientDigest !== grant.recipientDigest || input.maxCostMicros !== identity.reviewCeilingMicros) throw new Error('Review identity is unavailable.');
        requireCurrent();
        const actualPolicy = parseGeneralImageModelRoutingPolicy(await options.routing(signal));
        if (!actualPolicy || canonical(actualPolicy) !== canonical(policy)) throw new Error('Review policy changed.');
        requireCurrent();
        const prepared = await prepareIntermediateArtifactReview({ input, grant, artifact, recipientDigest: identity.recipientDigest, model: identity.reviewerModel, ordinaryPolicy: policy, ...(detailRect ? { detailRect } : {}), signal, isCurrent: current });
        const body: unknown = JSON.parse(prepared.bodyText);
        if (!isRecord(body)) throw new Error('Invalid prepared review.');
        const countBody = JSON.stringify({ model: body.model, instructions: body.instructions, input: body.input, text: body.text });
        requireCurrent();
        const headers = { Authorization: `Bearer ${options.key}`, 'Content-Type': 'application/json' };
        const count = await requestProviderPreflight({ operation: { kind: 'input-token-count', key: options.key, body: countBody }, fetcher: options.fetcher, signal, deadlineAt: Math.min(grant.expiresAt, artifact.expiresAt, deadlineAt ?? Number.MAX_SAFE_INTEGER), maximumResponseBytes: 262144 });
        if (!isRecord(count) || typeof count.input_tokens !== 'number' || !Number.isSafeInteger(count.input_tokens) || count.input_tokens < 1 || count.input_tokens > prepared.maxInputTokens || upperModelCostMicros(identity.reviewerModel, count.input_tokens, prepared.maxOutputTokens) > identity.reviewCeilingMicros) throw new Error('Review exceeds its allowance.');
        requireCurrent();
        // A dispatched request retains its full hold even when transport or semantic validation fails.
        receipt = Object.freeze({ taskId: input.taskId, intentEpoch: input.intentEpoch, policyId: policy.policyId, route: 'expert-critic', model: identity.reviewerModel, reservedMicros: identity.reviewCeilingMicros, usage: null });
        const response = await options.fetcher(endpoint, { method: 'POST', headers, body: prepared.bodyText, signal, redirect: 'error' });
        if (response.status !== 200) { await response.body?.cancel(); throw new Error('Review transport refused.'); }
        const rawResponse = await boundedRaw(response);
        const payload: unknown = JSON.parse(rawResponse);
        if (!isRecord(payload) || typeof payload.id !== 'string' || payload.model !== identity.reviewerModel || payload.service_tier !== 'default') throw new Error('Review response identity differs.');
        const usage = parseProviderUsage(payload.usage, identity.reviewerModel, count.input_tokens, prepared.maxOutputTokens);
        if (usage && usage.estimatedCostMicros <= receipt.reservedMicros && payload.id.length > 0 && payload.id.length <= 200 && payload.status === 'completed' && payload.error === null && payload.incomplete_details === null && Array.isArray(payload.tools) && payload.tools.length === 0 && hasNoOpenAIResponseToolUsage(payload) && isRecord(payload.usage) && payload.usage.total_tokens === usage.inputTokens + usage.outputTokens) receipt = Object.freeze({ ...receipt, usage: Object.freeze(usage) });
        requireCurrent();
        const reviewed = validateIntermediateArtifactReviewResponse(prepared, { requestSha256: prepared.requestSha256, recipientDigest: prepared.recipientDigest, responseId: payload.id, rawResponse, httpStatus: response.status, countedInputTokens: count.input_tokens, reservedMicros: receipt.reservedMicros });
        if (!('useDigest' in reviewed.result)) throw new Error('Review purpose differs.');
        requireCurrent();
        return Object.freeze({ result: reviewed.result, receipt, reviewReceipt: reviewed.receipt });
      } catch {
        throw new GeneralImageModelTurnError('provider-refused', receipt);
      } finally {
        if (timeout !== undefined) clearTimeout(timeout);
        callerSignal.removeEventListener('abort', abort);
      }
    },
  };
}
