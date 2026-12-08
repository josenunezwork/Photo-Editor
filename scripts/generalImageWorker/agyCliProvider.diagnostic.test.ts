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

beforeEach(() => {
  vi.mocked(verifyAgyExecutable).mockResolvedValue({ path: '/fixture/agy', requestedPath: '/fixture/agy', identity: 'fixture' });
  vi.mocked(createAgyAcpWarmRunner).mockImplementation(() => ({ runTurn: runAgyCliProcess, closeSession: vi.fn(async () => undefined), close: vi.fn(async () => undefined) }));
});
afterEach(() => { vi.resetAllMocks(); });

describe('agy turn diagnostic retry counts', () => {
  it('reports one JSON retry as invalidJson: 1 and the envelope outcome the stream knew', async () => {
    const diagnostics: AgyCliTurnDiagnostic[] = [];
    run.mockResolvedValueOnce(reply({ foo: 1 })).mockResolvedValueOnce(reply(finish));
    await backend(value => { diagnostics.push(value); }).propose(request, signal());
    expect(run).toHaveBeenCalledTimes(2);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ invalidJson: 1, invalidProposal: 0, inactivityRetries: 0, protocolErrorRetries: 0, stage: 'validated', delivery: 'pending', proposalEnvelope: null });
  });

  it('reports a clean first turn as all zero and a host-wrapped reply as such', async () => {
    const diagnostics: AgyCliTurnDiagnostic[] = [];
    run.mockResolvedValueOnce(reply(finish));
    await backend(value => { diagnostics.push(value); }).propose(request, signal());
    expect(diagnostics[0]).toMatchObject({ invalidJson: 0, invalidProposal: 0, proposalEnvelope: null });
    run.mockReset();
    run.mockResolvedValueOnce(reply(bare));
    await backend(value => { diagnostics.push(value); }).propose(request, signal());
    expect(diagnostics[1]).toMatchObject({ invalidJson: 0, proposalEnvelope: 'host-wrapped' });
  });

  it('keeps the counts on a refused turn after its one retry', async () => {
    const diagnostics: AgyCliTurnDiagnostic[] = [];
    run.mockResolvedValueOnce(reply({ foo: 1 })).mockResolvedValueOnce(reply({ foo: 2 }));
    expect(await failure(backend(value => { diagnostics.push(value); }).propose(request, signal()))).toMatchObject({ reason: 'invalid-json' });
    expect(diagnostics[0]).toMatchObject({ invalidJson: 1, delivery: 'refused', proposalEnvelope: 'missing' });
  });
});
