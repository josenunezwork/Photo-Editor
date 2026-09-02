import { describe, expect, it, vi } from 'vitest';

import { AGENT_RUN_PROTOCOL_VERSION } from '@/lib/automation/agent/agentRunProtocol';
import {
  HOSTED_AGENT_TURN_MODEL,
  HOSTED_AGENT_TURN_PROFILE,
  runHostedAgentTurnV1,
} from './hostedAgentTurnCore';
import {
  MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN,
} from './hostedAgentTurnLimits';
import { GEMINI_AGENT_RUN_MODEL } from './providerDefaults';

function turnRequest(): Record<string, unknown> {
  return {
    allowRemoteContent: true,
    budget: { maxMutations: 4, maxTurns: 20, maxVisualObservations: 12 },
    goal: 'Finish the run',
    journal: [],
    observation: {
      commandCatalogGeneration: 'b'.repeat(64),
      localBinding: null,
      observationDigest: 'a'.repeat(64),
      summary: {
        activeLayer: null,
        document: null,
        selection: null,
        structure: { groupCount: 0, layerCount: 0, visibleLayerCount: 0 },
      },
    },
    runId: 'run-core-1',
    turn: 1,
    version: AGENT_RUN_PROTOCOL_VERSION,
  };
}

function geminiFinishResponse(): Response {
  return new Response(JSON.stringify({
    candidates: [{
      content: {
        parts: [{
          functionCall: {
            args: { outcomeCode: 'completed' },
            name: 'gimpshop_finish_agent_run',
          },
        }],
      },
      finishReason: 'STOP',
    }],
  }), { headers: { 'content-type': 'application/json' }, status: 200 });
}

describe('runHostedAgentTurnV1', () => {
  it('pins the fixed hosted route to the shared model and profile constants', () => {
    expect(HOSTED_AGENT_TURN_MODEL).toBe(GEMINI_AGENT_RUN_MODEL);
    expect(HOSTED_AGENT_TURN_PROFILE).toBe('agentic-reasoning-v1');
  });

  it('refuses an invalid request without constructing any provider transport', async () => {
    const fetcher = vi.fn();
    const result = await runHostedAgentTurnV1({
      apiKey: 'test-key',
      fetcher: fetcher as unknown as typeof fetch,
      request: { not: 'a turn request' },
    });
    expect(result).toEqual({ code: 'invalid-request', ok: false, providerRequestCount: 0 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refuses a request carrying any field outside the closed DTO', async () => {
    const fetcher = vi.fn();
    const result = await runHostedAgentTurnV1({
      apiKey: 'test-key',
      fetcher: fetcher as unknown as typeof fetch,
      request: { ...turnRequest(), smuggled: true },
    });
    expect(result).toEqual({ code: 'invalid-request', ok: false, providerRequestCount: 0 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('collapses one provider turn into the strict envelope and counts dispatches', async () => {
    const fetcher = vi.fn(async () => geminiFinishResponse());
    const result = await runHostedAgentTurnV1({
      apiKey: 'test-key',
      fetcher: fetcher as unknown as typeof fetch,
      request: turnRequest(),
    });
    expect(result.ok).toBe(true);
    expect(result.providerRequestCount).toBe(1);
    if (!result.ok) throw new Error('unreachable');
    expect(result.proposal.proposal).toEqual({ kind: 'finish', outcomeCode: 'completed' });
    expect(result.proposal.model).toBe(GEMINI_AGENT_RUN_MODEL);
    expect(result.proposal.runId).toBe('run-core-1');
    // The key travels only in the provider request URL/query the transport
    // owns; it must never appear in the result envelope.
    expect(JSON.stringify(result)).not.toContain('test-key');
  });

  it('maps a provider 429 to the closed rate-limited code', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 }));
    const result = await runHostedAgentTurnV1({
      apiKey: 'test-key',
      fetcher: fetcher as unknown as typeof fetch,
      request: turnRequest(),
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.code).toBe('rate-limited');
  });

  it('never exceeds the per-turn provider-request cap, even under retry pressure', async () => {
    // A provider that always replies with prose (no function call) forces the
    // harness through its correction rounds; the counter must stay bounded.
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'I will not call a function.' }] }, finishReason: 'STOP' }],
    }), { headers: { 'content-type': 'application/json' }, status: 200 }));
    const result = await runHostedAgentTurnV1({
      apiKey: 'test-key',
      fetcher: fetcher as unknown as typeof fetch,
      request: turnRequest(),
    });
    expect(result.ok).toBe(false);
    expect(result.providerRequestCount).toBeLessThanOrEqual(MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN);
    expect(fetcher.mock.calls.length).toBeLessThanOrEqual(MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN);
  });
});
