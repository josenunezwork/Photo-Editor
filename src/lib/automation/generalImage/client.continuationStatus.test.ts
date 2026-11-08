import { expectedGeneralImageStatusUrls, READY_MODEL_CALL_CAPACITY } from '@/test/generalImageStatusFixture';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY as policy } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerClient } from './client';
import { GeneralImageWorkerUpdateRequiredError } from './errors';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA as repairVersion } from './repairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA as qualityVersion } from './qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION } from './imageVariantTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA as continuationVersion } from './continuationReviewTypes';
const origin = 'http://127.0.0.1:48732'; const uri = `${origin}#${'a'.repeat(64)}`;
const probes = expectedGeneralImageStatusUrls(origin);
const [, , three, two, one] = probes.slice(6);
const legacy = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null };
const compatible = { ...legacy, modelCallCapacity: READY_MODEL_CALL_CAPACITY };
const repairInput = { version: repairVersion, ready: true };
const qualityEvidence = { version: qualityVersion, ready: true };
const continuationReview = { version: continuationVersion, ready: true };
afterEach(() => vi.unstubAllGlobals());
function client() { vi.stubGlobal('__AGENTIC_PROVIDERS__', true); return createGeneralImageWorkerClient(uri); }
describe('bounded continuation-review status negotiation', () => {
  it('reaches a three-feature peer in nine bounded metadata GETs and returns its truthful capability set', async () => {
    const status = { ...compatible, repairInput, qualityEvidence, continuationReview };
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url === three ? status : compatible))); vi.stubGlobal('fetch', fetcher);
    expect(await client().status(new AbortController().signal)).toEqual(status);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(probes.slice(0, 9));
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(probes[0]); expect(options.method).toBe('GET'); expect(options.body).toBeNull();
  });
  it('preserves the older two-feature peer without merging or inferring continuation support', async () => {
    const status = { ...compatible, workerId: 'two-feature', repairInput, qualityEvidence };
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url === two ? status : compatible))); vi.stubGlobal('fetch', fetcher);
    expect(await client().status(new AbortController().signal)).toEqual(status);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(probes.slice(0, 10));
  });
  it('preserves the existing two-to-one fallback and stops after at most eleven requests for a legacy peer', async () => {
    for (const final of [{ ...compatible, workerId: 'one-feature', repairInput }, compatible]) {
      const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url === one ? final : compatible))); vi.stubGlobal('fetch', fetcher);
      expect(await client().status(new AbortController().signal)).toEqual(final);
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual(probes);
    }
  });
  it('stops at the matching probe when a requested capability is present, even ready:false', async () => {
    for (const capabilities of [{ repairInput: { ...repairInput, ready: false } }, { qualityEvidence: { ...qualityEvidence, ready: false } }, { continuationReview: { ...continuationReview, ready: false } }]) {
      const status = { ...compatible, ...capabilities };
      const fetcher = vi.fn(async (_url: string) => new Response(JSON.stringify(status))); vi.stubGlobal('fetch', fetcher);
      expect(await client().status(new AbortController().signal)).toEqual(status); expect(fetcher.mock.calls.map(([url]) => url)).toEqual(probes.slice(0, 7));
    }
    const known = { ...compatible, repairInput: { ...repairInput, ready: false } };
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url === two ? known : compatible))); vi.stubGlobal('fetch', fetcher);
    expect(await client().status(new AbortController().signal)).toEqual(known); expect(fetcher.mock.calls.map(([url]) => url)).toEqual(probes.slice(0, 10));
  });
  it('stops after the first probe when the newest advertised capability is unavailable', async () => {
    const imageVariants = { version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, executionRevision: GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, ready: false, maxVariants: 3, selection: GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, revocation: GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION };
    const status = { ...compatible, imageVariants, continuationReview: { ...continuationReview, ready: false } };
    const fetcher = vi.fn(async () => new Response(JSON.stringify(status))); vi.stubGlobal('fetch', fetcher);
    expect(await client().status(new AbortController().signal)).toEqual(status);
    expect(fetcher).toHaveBeenCalledOnce();
    expect((fetcher.mock.calls[0] as unknown as [string])[0]).toBe(probes[0]);
  });
  it('rejects unknown or malformed advertised continuation capability without fallback', async () => {
    for (const capability of [{ ...continuationReview, version: 'unknown' }, { ...continuationReview, ready: 'yes' }, { ...continuationReview, scope: 'arbitrary' }]) {
      const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...legacy, continuationReview: capability }))); vi.stubGlobal('fetch', fetcher);
      await expect(client().status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError); expect(fetcher).toHaveBeenCalledOnce();
    }
  });
  it('does not issue a fallback after Stop revokes the metadata request', async () => {
    const abort = new AbortController();
    const fetcher = vi.fn(async () => { abort.abort(); return new Response(JSON.stringify(legacy)); }); vi.stubGlobal('fetch', fetcher);
    await expect(client().status(abort.signal)).rejects.toMatchObject({ name: 'AbortError' }); expect(fetcher).toHaveBeenCalledOnce();
  });
});
