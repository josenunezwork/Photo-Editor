import { Buffer } from 'node:buffer';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { generalImageModelRefusalCauseForStatus } from '@/lib/automation/generalImage/errors';

import { createGeneralImageProviderBackend } from './provider';
import { createRoutingPolicy } from './providerRouting';

const upper = vi.hoisted(() => ({ override: null as number | null }));
vi.mock('./providerRouting', async original => {
  const actual = await original<typeof import('./providerRouting')>();
  return { ...actual, upperModelCostMicros: (...args: Parameters<typeof actual.upperModelCostMicros>) => upper.override ?? actual.upperModelCostMicros(...args) };
});
afterEach(() => { upper.override = null; });

const policy = createRoutingPolicy('gpt-6-luna', 'gpt-6.1-sol');
const source = { id: 'source', name: 'source', role: 'source' as const, width: 1, height: 1, rgbaBase64: Buffer.from([10, 20, 30, 255]).toString('base64') };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'replace the old logo',
  assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }], journal: [], previews: [],
  feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Replace the old logo.', status: 'open' }], step: 1,
};
const signal = new AbortController().signal;
const catalog = () => new Response(JSON.stringify({ data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6.1-terra' }, { id: 'gpt-6.1-sol' }] }));
/** A non-transient transport failure: the preflight does not retry it. */
const transportFailure = () => { throw new TypeError('fetch failed', { cause: { code: 'ERR_TEST' } }); };

function provider(routes: { models?: () => Response; count?: () => Response; turn?: () => Response | Promise<Response> }) {
  return createGeneralImageProviderBackend({
    environment: { OPENAI_API_KEY: 'test-key' }, workerId: 'worker-1', model: 'gpt-6-luna', imageService: null,
    fetcher: async url => {
      if (String(url).endsWith('/v1/models')) return (routes.models ?? catalog)();
      if (String(url).endsWith('/input_tokens')) return (routes.count ?? (() => new Response(JSON.stringify({ input_tokens: 100 }))))();
      return (routes.turn ?? (() => new Response('{}', { status: 500 })))();
    },
  });
}
const refusal = (refusalCause: string | null) => ({ name: 'GeneralImageModelTurnError', reason: 'provider-refused', receipt: null, refusalCause });

describe('model refusal causes at the OpenAI source', () => {
  it('maps model service statuses onto the closed causes', () => {
    expect([400, 404, 422, 401, 403, 429, 500, 503, null, 409, 200].map(generalImageModelRefusalCauseForStatus)).toEqual([
      'provider-rejected', 'provider-rejected', 'provider-rejected', 'provider-auth', 'provider-auth', 'provider-rate-limited', 'provider-unavailable', 'provider-unavailable', 'provider-unavailable', null, null,
    ]);
  });

  it('names an unreadable routing policy as an unavailable service', async () => {
    await expect(provider({ models: () => new Response('{}', { status: 401 }) }).propose(request, signal)).rejects.toMatchObject(refusal('provider-unavailable'));
  });

  it.each([[401, 'provider-auth'], [400, 'provider-rejected']] as const)('names a token count refused with HTTP %i as %s', async (status, cause) => {
    await expect(provider({ count: () => new Response('{}', { status }) }).propose(request, signal)).rejects.toMatchObject(refusal(cause));
  });

  it('names a token count that never reached the service as an unavailable service', async () => {
    await expect(provider({ count: transportFailure }).propose(request, signal)).rejects.toMatchObject(refusal('provider-unavailable'));
  });

  it('names a request over the input-token limit, and leaves a malformed count without a cause', async () => {
    await expect(provider({ count: () => new Response(JSON.stringify({ input_tokens: policy.maxInputTokens + 1 })) }).propose(request, signal)).rejects.toMatchObject(refusal('request-too-large'));
    await expect(provider({ count: () => new Response(JSON.stringify({ tokens: 1 })) }).propose(request, signal)).rejects.toMatchObject(refusal(null));
  });

  it('separates the per-call ceiling from the task allowance', async () => {
    const turn = vi.fn(() => new Response('{}', { status: 500 }));
    upper.override = policy.routine.maxCostMicrosPerCall + 1;
    await expect(provider({ turn }).propose({ ...request, maxModelCostMicros: Number.MAX_SAFE_INTEGER }, signal)).rejects.toMatchObject(refusal('call-over-limit'));
    upper.override = 2_000;
    await expect(provider({ turn }).propose({ ...request, maxModelCostMicros: 1_999 }, signal)).rejects.toMatchObject(refusal('allowance-exhausted'));
    expect(turn).not.toHaveBeenCalled();
  });

  it.each([[400, 'provider-rejected'], [404, 'provider-rejected'], [422, 'provider-rejected'], [401, 'provider-auth'], [403, 'provider-auth'], [429, 'provider-rate-limited'], [500, 'provider-unavailable'], [503, 'provider-unavailable']] as const)('names a model request refused with HTTP %i as %s', async (status, cause) => {
    const turn = vi.fn(() => new Response(JSON.stringify({ error: { message: 'provider text' } }), { status, headers: { 'retry-after': '0' } }));
    const error = await provider({ turn }).propose(request, signal).catch((caught: unknown) => caught);
    expect(error).toMatchObject(refusal(cause));
    expect(JSON.stringify({ ...(error as object), message: (error as Error).message })).not.toContain('provider text');
    expect(turn).toHaveBeenCalledTimes(status === 429 ? 2 : 1);
  });

  it('classifies an OpenAI strict-schema 400 as schema-rejected with its own diagnostic code', async () => {
    const turn = vi.fn(() => new Response(JSON.stringify({
      error: { code: 'invalid_json_schema', message: "Invalid schema for response_format 'general_image_proposal': Missing 'within'." },
    }), { status: 400 }));
    const error = await provider({ turn }).propose(request, signal).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ ...refusal('schema-rejected'), detail: 'openai:schema-rejected:400' });
    expect(JSON.stringify({ ...(error as object), message: (error as Error).message })).not.toContain('Missing');
  });

  it('names a model request that never reached the service as an unavailable service, without a resend', async () => {
    const turn = vi.fn(transportFailure);
    await expect(provider({ turn }).propose(request, signal)).rejects.toMatchObject(refusal('provider-unavailable'));
    expect(turn).toHaveBeenCalledTimes(1);
  });
});
