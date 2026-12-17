import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createAgyCliGeneralImageProviderBackend, createAgyCliRoutingPolicy, type AgyCliTurnDiagnostic } from './agyCliProvider';
import { AGY_ACP_ID_INITIALIZE, AGY_ACP_ID_PROMPT, AGY_ACP_ID_SESSION_NEW, AGY_ACP_ID_SET_MODEL, projectAgyRequest } from './agyCliProtocol';
import { createAgyAcpWarmRunner, runAgyCliProcess, verifyAgyExecutable, type AgyProcessResult } from './agyCliProcess';

vi.mock('./agyCliProcess', async importOriginal => {
  const actual = await importOriginal<typeof import('./agyCliProcess')>();
  const runTurn = vi.fn();
  return {
    ...actual,
    verifyAgyExecutable: vi.fn(),
    runAgyCliProcess: runTurn,
    createAgyAcpWarmRunner: vi.fn(() => ({ runTurn, closeSession: vi.fn(), close: vi.fn() })),
  };
});

const policy = createAgyCliRoutingPolicy();
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'task-1',
  intentEpoch: 0,
  role: 'planner',
  routingPolicyId: policy.policyId,
  routing: { route: 'routine', reason: 'routine' },
  maxModelCostMicros: 210_000,
  planAllowed: true,
  goal: 'Recolor the chair',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }],
  journal: [],
  previews: [],
  feedback: '',
  shareEvidence: false,
  remainingInspections: 4,
  observations: [],
  userDirections: [],
  previousProgram: null,
  remainingExperiments: 8,
  imageServicesAllowed: false,
  maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }],
  step: 1,
};
const bare = { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] };
const finish = { proposal: bare };

function stream(answer: unknown, extra: readonly Record<string, unknown>[] = []): Uint8Array {
  return Buffer.from([
    { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 'sess-1' } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
    ...extra,
    { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) } } } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, result: { stopReason: 'end_turn', usage: { inputTokens: 60, outputTokens: 10, cachedReadTokens: 300, cachedWriteTokens: 0, totalTokens: 370 } } },
  ].map(frame => JSON.stringify(frame)).join('\n') + '\n');
}
const receipt = {
  pid: 7, exitCode: 0, seconds: 1, stdoutBytes: 1, stderrBytes: 0, signalFailures: 0,
  groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, permissionDenials: 0, failure: null,
} as const;
const reply = (answer: unknown, extra: readonly Record<string, unknown>[] = []): AgyProcessResult => ({ stdout: stream(answer, extra), receipt });
const backend = (onDiagnostic?: (value: AgyCliTurnDiagnostic) => void) =>
  createAgyCliGeneralImageProviderBackend({ executablePath: '/fixture/agy', workerId: 'worker', onDiagnostic });
const signal = () => new AbortController().signal;
const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error as GeneralImageModelTurnError);
const run = vi.mocked(runAgyCliProcess);
const lastBlockText = (call: number) => {
  const blocks = run.mock.calls[call]![0].promptBlocks;
  const block = blocks.at(-1)!;
  return block.type === 'text' ? block.text : '';
};

beforeEach(() => {
  vi.mocked(verifyAgyExecutable).mockResolvedValue({ path: '/fixture/agy', requestedPath: '/fixture/agy', identity: 'fixture' });
  vi.mocked(createAgyAcpWarmRunner).mockImplementation(() => ({ runTurn: runAgyCliProcess, closeSession: vi.fn(async () => undefined), close: vi.fn(async () => undefined) }));
});
afterEach(() => { vi.resetAllMocks(); });

describe('agy planner reply without the proposal envelope', () => {
  it('delivers the bare proposal object on the first turn by host wrapping, with no retry', async () => {
    const diagnostics: AgyCliTurnDiagnostic[] = [];
    run.mockResolvedValueOnce(reply(bare)).mockResolvedValueOnce(reply(finish));
    const result = await backend(value => { diagnostics.push(value); }).propose(request, signal());
    expect(result.proposal).toEqual(bare);
    expect(run).toHaveBeenCalledTimes(1);
    expect(diagnostics.at(-1)).toMatchObject({ stage: 'validated', delivery: 'pending', stream: { admission: 'accepted', proposalEnvelope: 'host-wrapped' } });
  });

  it('gives a wrapper-less reply that wrapping cannot admit the one JSON retry, naming the schema keys', async () => {
    run.mockResolvedValueOnce(reply({ foo: 1 })).mockResolvedValueOnce(reply(finish));
    const result = await backend().propose(request, signal());
    expect(result.proposal).toEqual(bare);
    expect(run).toHaveBeenCalledTimes(2);
    const firstBlocks = run.mock.calls[0]![0].promptBlocks;
    expect(firstBlocks).toEqual(projectAgyRequest(request).promptBlocks);
    expect(run.mock.calls[1]![0].promptBlocks.slice(0, firstBlocks.length)).toEqual(firstBlocks);
    expect(lastBlockText(1)).toContain('Return ONLY one raw JSON object {"proposal": ...} for this planner turn');
    expect(lastBlockText(1)).toContain('\nRequired top-level keys: "proposal". proposal.kind: ');

    // A bare object whose wrapped value is refused by the contract takes the same retry.
    run.mockReset();
    run.mockResolvedValueOnce(reply({ ...bare, summary: '' })).mockResolvedValueOnce(reply(finish));
    expect((await backend().propose(request, signal())).proposal).toEqual(bare);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('fails once after two wrapper-less replies with the same error a single one gives, and never retries twice', async () => {
    run.mockResolvedValueOnce(reply({ foo: 1 })).mockResolvedValueOnce(reply({ foo: 2 })).mockResolvedValueOnce(reply(finish));
    const error = await failure(backend().propose(request, signal()));
    expect(run).toHaveBeenCalledTimes(2);
    expect(error).toMatchObject({ reason: 'invalid-json', detail: null, refusalCause: null });
    expect(error?.receipt?.usage?.inputTokens).toBe(360);

    // Unparseable text then a wrapper-less reply share the one JSON retry: no second retry.
    run.mockReset();
    run.mockResolvedValueOnce(reply('not json')).mockResolvedValueOnce(reply({ foo: 1 })).mockResolvedValueOnce(reply(finish));
    expect(await failure(backend().propose(request, signal()))).toMatchObject({ reason: 'invalid-json' });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('never retries with under 5 s to the deadline, after tool calls, or after permission requests', async () => {
    run.mockResolvedValueOnce(reply({ foo: 1 })).mockResolvedValueOnce(reply(finish));
    expect(await failure(backend().propose(request, signal(), Date.now() + 4_500))).toMatchObject({ reason: 'invalid-json' });
    expect(run).toHaveBeenCalledTimes(1);

    for (const extra of [
      { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'tool_call', name: 'run_command' } } },
      { jsonrpc: '2.0', method: 'session/request_permission', id: 99, params: {} },
    ]) {
      run.mockReset();
      run.mockResolvedValueOnce(reply({ foo: 1 }, [extra])).mockResolvedValueOnce(reply(finish));
      expect(await failure(backend().propose(request, signal()))).toMatchObject({ reason: 'provider-refused', detail: 'agy-cli:tool-refused' });
      expect(run).toHaveBeenCalledTimes(1);
    }
  });
});
