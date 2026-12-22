import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from './client';
import { GENERAL_IMAGE_ENGINE_PROBLEM_HEADER } from './engineProblem';
import { GeneralImageModelTurnError } from './errors';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE } from './localCriticTypes';
import { readGeneralImageWorkerStatus } from './statusDiscovery';
import { createGeneralImageStatusRequest } from './statusRequest';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';

const pairing = { origin: 'http://127.0.0.1:48732', token: 'a'.repeat(64) };
const status = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: GENERAL_IMAGE_TEST_POLICY.plannerProvider, model: GENERAL_IMAGE_TEST_POLICY.routine.model,
  providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
  localCritic: { version: GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, ready: true }, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
};
const readStatus = async (header: string | null) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(status), { headers: header === null ? undefined : { [GENERAL_IMAGE_ENGINE_PROBLEM_HEADER]: header } })));
  const signal = new AbortController().signal;
  return readGeneralImageWorkerStatus(createGeneralImageStatusRequest(pairing, signal), signal);
};
const refuse = async (header: string | null, body: Record<string, unknown> = { code: 'model-turn-refused', reason: 'provider-refused', receipt: null, cause: 'provider-auth' }) => {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 422, headers: header === null ? undefined : { [GENERAL_IMAGE_ENGINE_PROBLEM_HEADER]: header } })));
  return createGeneralImageWorkerClient(`${pairing.origin}#${pairing.token}`).propose({} as GeneralImageModelRequest, new AbortController().signal).catch((error: unknown) => error);
};

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the engine’s problem reaches the page as a closed value', () => {
  it('before Send: the status read carries it beside the exact status body', async () => {
    expect((await readStatus('cli-signed-out;tool=claude-cli')).engineProblem).toEqual({ kind: 'cli-signed-out', tool: 'claude-cli' });
    expect((await readStatus('usage-limit;tool=codex-cli;until=1800000000000')).engineProblem).toEqual({ kind: 'usage-limit', tool: 'codex-cli', until: 1_800_000_000_000 });
    expect(await readStatus(null)).not.toHaveProperty('engineProblem');
    expect(await readStatus('The Claude CLI is not signed in')).not.toHaveProperty('engineProblem');
  });

  it('with the failure: a refused turn carries it beside the closed cause', async () => {
    const error = await refuse('cli-signed-out;tool=claude-cli');
    expect(error).toBeInstanceOf(GeneralImageModelTurnError);
    expect(error).toMatchObject({ reason: 'provider-refused', refusalCause: 'provider-auth', problem: { kind: 'cli-signed-out', tool: 'claude-cli' } });
  });

  it('with a planner that stopped being available during a request: the problem comes with it', async () => {
    const body = { code: 'model-provider-unavailable' };
    expect(await refuse('cli-updated;tool=agy-cli;checked', body)).toMatchObject({ reason: 'model-provider-unavailable', problem: { kind: 'cli-updated', tool: 'agy-cli', checked: true } });
    expect(await refuse(null, body)).toMatchObject({ reason: 'model-provider-unavailable', problem: null });
  });

  it('a refusal without it, or with anything but the closed form, reads exactly as before', async () => {
    expect(await refuse(null)).toMatchObject({ refusalCause: 'provider-auth', problem: null });
    expect(await refuse('key-refused;key=sk-0000')).toMatchObject({ refusalCause: 'provider-auth', problem: null });
    expect(await refuse('cli-signed-out', { code: 'model-turn-refused', reason: 'provider-refused', receipt: null, message: 'provider text' })).not.toBeInstanceOf(GeneralImageModelTurnError);
  });
});
