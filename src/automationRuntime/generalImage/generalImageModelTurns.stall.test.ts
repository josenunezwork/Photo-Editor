import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError, GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageModelTurns, GENERAL_IMAGE_CRITIC_TURN_TIMEOUT_MS as LIMIT, ModelAdmissionError } from './generalImageModelTurns';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

function setup(propose: (request: GeneralImageModelRequest, signal: AbortSignal) => Promise<unknown>) {
  const view = { modelCalls: 0, modelCostMicros: 0, intentRevision: 1, assignmentId: 'a', taskId: 't', tasks: [] as unknown[], modelReceipts: [] as unknown[] };
  const task = new AbortController();
  const turns = createGeneralImageModelTurns(24, {
    view: () => view as never, set: next => { Object.assign(view, next); },
    status: () => ({ ...candidateFixtureStatus, modelRouting: GENERAL_IMAGE_TEST_POLICY }) as never,
    input: () => ({ maxModelCostMicros: 1_000_000 }) as never,
    disposed: () => false, live: () => true, signal: () => task.signal,
    beginRequest: () => 0, endRequest: () => {}, applyWorkerLedger: () => {}, fail: () => {},
    propose: propose as never,
  });
  turns.startAssignment(1_000_000, false);
  return { turns, view, task };
}
const review = (role: 'critic' | 'planner'): GeneralImageModelRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId: 't', intentEpoch: 1, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
  role, routing: role === 'critic' ? { route: 'critic', reason: 'critic' } : { route: 'routine', reason: 'routine' },
  layerProgram: { mode: 'review' }, previews: [],
} as unknown as GeneralImageModelRequest);
const hang = (_: GeneralImageModelRequest, signal: AbortSignal) => new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));

describe('critic turn stall limit', () => {
  it('a planner turn that confirms grounding (mode review, role planner) is not cut at the limit', async () => {
    const { turns } = setup(async (request, signal) => {
      await new Promise<void>(resolve => setTimeout(resolve, LIMIT + 10_000));
      signal.throwIfAborted();
      return generalImageTestTurn(request, { kind: 'layer-program-review', summary: '', findings: [] } as never);
    });
    const pending = turns.propose(1, review('planner'));
    await vi.advanceTimersByTimeAsync(LIMIT + 10_000);
    await expect(pending).resolves.toMatchObject({ kind: 'layer-program-review' });
  });

  it('a stalled critic turn is its own outcome, not an unavailable provider', async () => {
    const { turns } = setup(hang);
    const pending = turns.propose(1, review('critic'));
    const settled = pending.then(() => null, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(LIMIT + 1);
    const error = await settled;
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ModelAdmissionError);
    expect((error as Error).name).toBe('GeneralImageCriticStallError');
  });

  it('an invalid receipt that arrives as the timer fires stays an invalid receipt', async () => {
    const { turns } = setup((_, signal) => new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(new GeneralImageModelTurnError('invalid-model-receipt')))));
    const pending = turns.propose(1, review('critic'));
    const settled = pending.then(() => null, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(LIMIT + 1);
    const error = await settled;
    expect(error).toBeInstanceOf(ModelAdmissionError);
    expect((error as ModelAdmissionError).reason).toBe('invalid-receipt');
    expect(turns.invalidReceipt).toBe(true);
  });

  it('an unsent request that arrives as the timer fires is refunded', async () => {
    const { turns, view } = setup((_, signal) => new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(new GeneralImageUnsentModelRequestError()))));
    const pending = turns.propose(1, review('critic'));
    const settled = pending.then(() => null, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(LIMIT + 1);
    expect(await settled).toBeInstanceOf(GeneralImageUnsentModelRequestError);
    expect(view.modelCalls).toBe(0);
    expect(turns.reserved).toBe(0);
  });

  it('an invalid receipt that resolves as the timer fires is not masked as a stall', async () => {
    const { turns } = setup((_, signal) => new Promise(resolve => signal.addEventListener('abort', () => resolve({
      proposal: { kind: 'layer-program-review', summary: '', findings: [] }, receipt: { invalid: true },
    }))));
    const pending = turns.propose(1, review('critic'));
    const settled = pending.then(() => null, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(LIMIT + 1);
    const error = await settled;
    expect(error).toBeInstanceOf(ModelAdmissionError);
    expect((error as ModelAdmissionError).reason).toBe('invalid-receipt');
    expect(turns.invalidReceipt).toBe(true);
  });
});

describe('a turn the worker did not admit', () => {
  const refuse = (error: GeneralImageModelTurnError) => setup(async () => { throw error; });
  const settle = (turns: ReturnType<typeof setup>['turns']) => turns.propose(1, review('planner')).then(() => null, (error: unknown) => error);

  it.each(['sandbox-recovering', 'sandbox-down'] as const)('releases the booking when a %s pause refused it before any model call', async kind => {
    const { turns, view } = refuse(new GeneralImageModelTurnError('model-provider-unavailable', null, null, null, undefined, { kind, checked: true }));
    expect(await settle(turns)).toMatchObject({ reason: 'provider-unavailable', problem: { kind } });
    expect(view).toMatchObject({ modelCalls: 0, modelCostMicros: 0 });
    expect(turns.reserved).toBe(0);
  });

  it.each([
    ['no reason given', new GeneralImageModelTurnError('model-provider-unavailable')],
    ['a planner problem', new GeneralImageModelTurnError('model-provider-unavailable', null, null, null, undefined, { kind: 'cli-missing', checked: true })],
    ['a refusal by the model', new GeneralImageModelTurnError('provider-refused', null, null, null, undefined, { kind: 'sandbox-down', checked: true })],
  ])('keeps the booking when it is not certain that nothing was sent: %s', async (_name, error) => {
    const { turns, view } = refuse(error);
    await settle(turns);
    expect(view.modelCalls).toBe(1);
    expect(turns.reserved).toBeGreaterThan(0);
  });
});
