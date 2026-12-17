import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageProviderBackend } from './provider';
import { createRoutingPolicy } from './providerRouting';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';

// Stub transports only: nothing leaves the machine and no key is real.
const timeout = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); };
const unreachable = () => { throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }); };
const signal = new AbortController().signal;

function modelRequest(policyId: string): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true,
    goal: 'Warm the paper', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [],
    previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Warm the paper.', status: 'open' }], step: 1,
  };
}

describe('OpenAI planner: no reply is a timeout or an unreachable service, told apart', () => {
  const policy = createRoutingPolicy('gpt-6-luna', 'gpt-6.1-sol');
  const openai = (count: () => Response, turn: () => Response) => createGeneralImageProviderBackend({
    environment: { OPENAI_API_KEY: 'test-key' }, workerId: 'worker-1', model: 'gpt-6-luna', imageService: null,
    fetcher: async url => {
      if (String(url).endsWith('/v1/models')) return new Response(JSON.stringify({ data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6.1-terra' }, { id: 'gpt-6.1-sol' }] }));
      if (String(url).endsWith('/input_tokens')) return count();
      return turn();
    },
  });
  const counted = () => new Response(JSON.stringify({ input_tokens: 100 }));

  it.each([
    ['the token count', timeout, counted, 'timed-out'],
    ['the model request', counted, timeout, 'timed-out'],
    ['the token count', unreachable, counted, 'offline'],
    ['the model request', counted, unreachable, 'offline'],
  ] as const)('%s failing as %s', async (_where, count, turn, kind) => {
    const backend = openai(count, turn);
    await backend.status(signal);
    await expect(backend.propose(modelRequest(policy.policyId), signal)).rejects.toMatchObject({ problem: { kind } });
  });
});

describe('Gemini planner: no reply is a timeout or an unreachable service, told apart', () => {
  const policy = createGeminiRoutingPolicy();
  const gemini = (count: () => Response, turn: () => Response) => createGeminiGeneralImageProviderBackend({
    environment: { GEMINI_API_KEY: 'test-key' }, workerId: 'worker',
    fetcher: async url => {
      if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
      if (String(url).endsWith(':countTokens')) return count();
      return turn();
    },
  });
  const counted = () => new Response(JSON.stringify({ totalTokens: 100 }));

  it.each([
    ['the token count', timeout, counted, 'timed-out'],
    ['the model request', counted, timeout, 'timed-out'],
    ['the token count', unreachable, counted, 'offline'],
    ['the model request', counted, unreachable, 'offline'],
  ] as const)('%s failing as %s', async (_where, count, turn, kind) => {
    const backend = gemini(count, turn);
    await backend.status(signal);
    await expect(backend.propose(modelRequest(policy.policyId), signal)).rejects.toMatchObject({ problem: { kind } });
  });
});
