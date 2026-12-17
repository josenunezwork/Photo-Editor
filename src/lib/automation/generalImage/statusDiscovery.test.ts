import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE } from './localCriticTypes';
import { parseGeneralImageWorkerStatus } from './protocol';
import { GENERAL_IMAGE_NEWER_MODELS_HEADER, GENERAL_IMAGE_PROVIDER_STATE_HEADER } from './providerState';
import { readGeneralImageWorkerStatus } from './statusDiscovery';
import { createGeneralImageStatusRequest } from './statusRequest';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL } from './types';

const policy = { policyId: 'a'.repeat(64), plannerProvider: 'gemini' as const, plannerAdapterRevision: 'gemini-generate-content-v1' as const, routine: { model: 'configured', maxCostMicrosPerCall: 21000 }, repair: { model: 'repair', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const pairing = { origin: 'http://127.0.0.1:48732', token: 'a'.repeat(64) };
const body = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'gemini',
  model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null,
  localCritic: { version: GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, ready: true },
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
};
const read = async (header: string | null, name = GENERAL_IMAGE_PROVIDER_STATE_HEADER) => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify(body), { headers: header === null ? undefined : { [name]: header } }));
  vi.stubGlobal('fetch', fetcher);
  const signal = new AbortController().signal;
  const status = await readGeneralImageWorkerStatus(createGeneralImageStatusRequest(pairing, signal), signal);
  expect(fetcher).toHaveBeenCalledOnce();
  return status;
};

afterEach(() => vi.unstubAllGlobals());

describe('provider state on the status read', () => {
  it('the fixture body is a valid status on its own', () => {
    expect(parseGeneralImageWorkerStatus(body)).not.toBeNull();
  });

  it('carries a well-formed provider state header into the status', async () => {
    expect((await read('quota;since=1000')).providerState).toEqual({ kind: 'quota', since: 1000 });
    expect((await read('halted;since=1000;until=61000')).providerState).toEqual({ kind: 'halted', since: 1000, until: 61000 });
  });

  it.each([null, 'garbage', 'quota;since=-1', 'halted;since=5;until=5', 'quota;since=1;x=2'])('reads the status without a provider state for header %j', async header => {
    const status = await read(header);
    expect(status.providerReady).toBe(true);
    expect(status).not.toHaveProperty('providerState');
  });
});

it('carries newer models into the status and reads the status without a malformed list', async () => {
  expect((await read('gemini-5-carbon,gpt-7-sol', GENERAL_IMAGE_NEWER_MODELS_HEADER)).newerModels).toEqual(['gemini-5-carbon', 'gpt-7-sol']);
  for (const header of ['', 'a,,b', '<b>', 'a,b,c,d,e', 'x'.repeat(65)]) expect(await read(header, GENERAL_IMAGE_NEWER_MODELS_HEADER)).not.toHaveProperty('newerModels');
});
