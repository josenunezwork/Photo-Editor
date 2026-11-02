import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA as currentVersion } from './currentRegionInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA as localVersion } from './localRepairInputTypes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY as policy } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerClient } from './client';
import { GeneralImageWorkerUpdateRequiredError } from './errors';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA as repairVersion } from './repairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA as qualityVersion } from './qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA as continuationVersion } from './continuationReviewTypes';
const origin = 'http://127.0.0.1:48732'; const uri = `${origin}#${'a'.repeat(64)}`;
const five = `${origin}/v1/status?features=${repairVersion},${qualityVersion},${continuationVersion},${localVersion},${currentVersion}`;
const four = `${origin}/v1/status?features=${repairVersion},${qualityVersion},${continuationVersion},${localVersion}`;
const three = `${origin}/v1/status?features=${repairVersion},${qualityVersion},${continuationVersion}`;
const two = `${origin}/v1/status?features=${repairVersion},${qualityVersion}`;
const one = `${origin}/v1/status?features=${repairVersion}`;
const legacy = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null };
const repairInput = { version: repairVersion, ready: true };
const qualityEvidence = { version: qualityVersion, ready: true };
const continuationReview = { version: continuationVersion, ready: true };
afterEach(() => vi.unstubAllGlobals());
function client() { vi.stubGlobal('__AGENTIC_PROVIDERS__', true); return createGeneralImageWorkerClient(uri); }
describe('bounded continuation-review status negotiation', () => {
  it('uses three metadata GETs for a three-feature peer and returns its truthful capability set', async () => {
    const status = { ...legacy, repairInput, qualityEvidence, continuationReview };
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url === three ? status : legacy))); vi.stubGlobal('fetch', fetcher);
    expect(await client().status(new AbortController().signal)).toEqual(status);
    expect(fetcher).toHaveBeenCalledTimes(3);
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(five); expect(options.method).toBe('GET'); expect(options.body).toBeNull();
  });
  it('preserves the older two-feature peer without merging or inferring continuation support', async () => {
    const status = { ...legacy, workerId: 'two-feature', repairInput, qualityEvidence };
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url === two ? status : legacy))); vi.stubGlobal('fetch', fetcher);
    expect(await client().status(new AbortController().signal)).toEqual(status);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([five, four, three, two]);
  });
  it('preserves the existing two-to-one fallback and stops after at most five requests for a legacy peer', async () => {
    for (const final of [{ ...legacy, workerId: 'one-feature', repairInput }, legacy]) {
      const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url === one ? final : legacy))); vi.stubGlobal('fetch', fetcher);
      expect(await client().status(new AbortController().signal)).toEqual(final);
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual([five, four, three, two, one]);
    }
  });
  it('never falls back when any requested capability is present, even ready:false', async () => {
    for (const capabilities of [{ repairInput: { ...repairInput, ready: false } }, { qualityEvidence: { ...qualityEvidence, ready: false } }, { continuationReview: { ...continuationReview, ready: false } }]) {
      const status = { ...legacy, ...capabilities };
      const fetcher = vi.fn(async () => new Response(JSON.stringify(status))); vi.stubGlobal('fetch', fetcher);
      expect(await client().status(new AbortController().signal)).toEqual(status); expect(fetcher).toHaveBeenCalledOnce();
    }
    const known = { ...legacy, repairInput: { ...repairInput, ready: false } };
    const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url === five || url === three || url === four ? legacy : known))); vi.stubGlobal('fetch', fetcher);
    expect(await client().status(new AbortController().signal)).toEqual(known); expect(fetcher).toHaveBeenCalledTimes(4);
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
