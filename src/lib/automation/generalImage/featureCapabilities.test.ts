import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from './currentRegionInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from './localRepairInputTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from './continuationReviewTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from './qualityEvidenceTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from './repairInputTypes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerClient } from './client';
import { GeneralImageWorkerUpdateRequiredError } from './errors';
import { GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA, generalImageWorkerFeatureReadiness, isGeneralImageWorkerFeatureReady, parseGeneralImageGenerativeReviewCapability } from './featureCapabilities';
import { GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION } from './methodSupportSetPreparationTypes';
import { parseGeneralImageWorkerStatus } from './protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from './types';
import { GENERAL_IMAGE_WORKING_INPUT_SCHEMA } from './workingInputTypes';

const capability = { version: GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA, executionRevision: GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, ready: true };
const legacy: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'test', model: 'image', executionRevision: 'test-v1', maxCostMicrosPerCall: 1000 } };
afterEach(() => vi.unstubAllGlobals());

describe('explicit V13 feature negotiation', () => {
  it('preserves legacy status but requires the explicit handler revision before generative execution', () => {
    expect(parseGeneralImageWorkerStatus(legacy)).toEqual(legacy);
    expect(parseGeneralImageWorkerStatus(legacy)).not.toHaveProperty('generativeReview');
    expect(generalImageWorkerFeatureReadiness(legacy, 'generative-review')).toEqual({ status: 'update-required', feature: 'generative-review' });
    expect(generalImageWorkerFeatureReadiness({ ...legacy, generativeReview: capability }, 'generative-review')).toEqual({ status: 'ready', feature: 'generative-review' });
    expect(parseGeneralImageWorkerStatus({ ...legacy, generativeReview: capability })?.generativeReview).toEqual(capability);
    for (const invalid of [null, { ...capability, version: 'unknown' }, { ...capability, executionRevision: 'unknown' }, { ...capability, route: 'critic' }, { ...capability, ready: 'yes' }]) {
      expect(parseGeneralImageGenerativeReviewCapability(invalid)).toBeNull();
      expect(parseGeneralImageWorkerStatus({ ...legacy, generativeReview: invalid })).toBeNull();
    }
  });
  it('does not infer CURRENT or support-set support from generative review or peer version', () => {
    const generative = { ...legacy, generativeReview: capability };
    expect(isGeneralImageWorkerFeatureReady(generative, 'generative-review')).toBe(true);
    expect(generalImageWorkerFeatureReadiness(generative, 'current').status).toBe('update-required');
    expect(generalImageWorkerFeatureReadiness(generative, 'support-set').status).toBe('update-required');
    const current = { ...legacy, workingInput: { version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, ready: true } };
    expect(isGeneralImageWorkerFeatureReady(current, 'current')).toBe(true);
    expect(isGeneralImageWorkerFeatureReady(current, 'generative-review')).toBe(false);
    const support = { ...legacy, methodSupportSet: { version: GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION, ready: true, models: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-sam-text-v1' }] } };
    expect(isGeneralImageWorkerFeatureReady(support, 'support-set')).toBe(true);
    expect(isGeneralImageWorkerFeatureReady(support, 'current')).toBe(false);
  });
  it('distinguishes a known but unavailable handler from a peer that requires an update', () => {
    expect(generalImageWorkerFeatureReadiness(null, 'generative-review').status).toBe('unavailable');
    expect(generalImageWorkerFeatureReadiness({ ...legacy, generativeReview: { ...capability, ready: false } }, 'generative-review').status).toBe('unavailable');
    expect(generalImageWorkerFeatureReadiness({ ...legacy, generativeReview: capability, providerReady: false }, 'generative-review').status).toBe('unavailable');
    expect(generalImageWorkerFeatureReadiness({ ...legacy, generativeReview: capability, imageService: null }, 'generative-review').status).toBe('unavailable');
  });
  it('reports incompatible advertised features as update-required after the metadata-only status call', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...legacy, generativeReview: { ...capability, executionRevision: 'unsupported' } })));
    vi.stubGlobal('fetch', fetcher);
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${'a'.repeat(64)}`);
    await expect(worker.status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`http://127.0.0.1:48732/v1/status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA}`); expect(init.body).toBeNull();
  });
});
