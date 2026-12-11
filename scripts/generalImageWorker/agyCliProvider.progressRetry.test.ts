import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createAgyCliGeneralImageProviderBackend, createAgyCliRoutingPolicy, type AgyCliTurnDiagnostic } from './agyCliProvider';
import { AGY_ACP_ID_INITIALIZE, AGY_ACP_ID_PROMPT, AGY_ACP_ID_SESSION_NEW, AGY_ACP_ID_SET_MODEL, admitAgyStream } from './agyCliProtocol';
import { createAgyAcpWarmRunner, runAgyCliProcess, verifyAgyExecutable, type AgyProcessResult } from './agyCliProcess';
import { UNKNOWN_REFERENCE_HINT } from './cliPlannerRetry';

/**
 * Replays the t7-r1 refusal sequence (C10) through the real provider turn loop with a fake warm runner. Only the
 * contract verdict is stubbed: a reply whose text is `{"refuse": "<sentence>"}` is refused with that exact
 * layerProgramContract sentence, as admission would; every other reply goes through the real admission.
 */
const warmCloseSpy = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./agyCliProtocol', async importOriginal => {
  const actual = await importOriginal<typeof import('./agyCliProtocol')>();
  return { ...actual, admitAgyStream: vi.fn(actual.admitAgyStream) };
});
vi.mock('./agyCliProcess', async importOriginal => {
  const actual = await importOriginal<typeof import('./agyCliProcess')>();
  const runTurn = vi.fn();
  return { ...actual, verifyAgyExecutable: vi.fn(), runAgyCliProcess: runTurn, createAgyAcpWarmRunner: vi.fn() };
});

const UNKNOWN_PART = 'unknown part mailbox-flag';
const INTENT = 'intent layerId must name a pre or post layer id or "reframe" for the reframe';
const policy = createAgyCliRoutingPolicy();
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'task-t7',
  intentEpoch: 0,
  role: 'planner',
  routingPolicyId: policy.policyId,
  routing: { route: 'routine', reason: 'routine' },
  maxModelCostMicros: 210_000,
  planAllowed: true,
  goal: 'Straighten and crop to a centred square',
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
  requirements: [{ id: 'req-1', text: 'Straighten and crop.', status: 'open' }],
  step: 1,
};
const finish = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['tilt'] } };
const refuse = (sentence: string) => ({ refuse: sentence });

function stream(answer: unknown): Uint8Array {
  return Buffer.from([
    { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 'sess-1' } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
    { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(answer) } } } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, result: { stopReason: 'end_turn', usage: { inputTokens: 60, outputTokens: 10, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 70 } } },
  ].map(frame => JSON.stringify(frame)).join('\n') + '\n');
}
const receipt = {
  pid: 7, exitCode: 0, seconds: 1, stdoutBytes: 1, stderrBytes: 0, signalFailures: 0,
  groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, permissionDenials: 0, failure: null,
} as const;
const reply = (answer: unknown): AgyProcessResult => ({ stdout: stream(answer), receipt });

/** Queues the fake runner's replies and records every turn diagnostic the provider reports. */
function harness(...answers: unknown[]) {
  for (const answer of answers) vi.mocked(runAgyCliProcess).mockResolvedValueOnce(reply(answer));
  const diagnostics: AgyCliTurnDiagnostic[] = [];
  const backend = createAgyCliGeneralImageProviderBackend({ executablePath: '/fixture/agy', workerId: 'worker', onDiagnostic: diagnostic => { diagnostics.push(diagnostic); } });
  const notes = () => vi.mocked(runAgyCliProcess).mock.calls.slice(1).map(([input]) => (input.promptBlocks.at(-1) as { text: string }).text);
  return { backend, diagnostics, notes };
}

beforeEach(async () => {
  const actual = await vi.importActual<typeof import('./agyCliProtocol')>('./agyCliProtocol');
  vi.mocked(admitAgyStream).mockImplementation((stdout, value, ...rest) => {
    const admission = actual.admitAgyStream(stdout, value, ...rest);
    const chunk = Buffer.from(stdout).toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as { params?: { update?: { content?: { text?: string } } } })
      .find(frame => frame.params?.update?.content?.text !== undefined)?.params?.update?.content?.text;
    let sentence: unknown;
    try { sentence = (JSON.parse(chunk ?? '') as { refuse?: unknown }).refuse; } catch { sentence = undefined; }
    if (typeof sentence !== 'string') return admission;
    return Object.freeze({ ...admission, proposal: null, error: new GeneralImageModelTurnError('invalid-proposal', null, sentence) });
  });
  vi.mocked(verifyAgyExecutable).mockResolvedValue({ path: '/fixture/agy', requestedPath: '/fixture/agy', identity: 'fixture' });
  vi.mocked(createAgyAcpWarmRunner).mockImplementation(() => ({ runTurn: runAgyCliProcess, closeSession: vi.fn(async () => undefined), close: warmCloseSpy }));
});
afterEach(() => { vi.resetAllMocks(); });

describe('agy contract retry after progress (t7-r1 replay)', () => {
  it('stubs the contract verdict with the exact sentence', () => {
    const admission = admitAgyStream(stream(refuse(INTENT)), request);
    expect(admission.error?.detail).toBe(INTENT);
    expect(admission.error?.diagnostic).toEqual({ path: 'proposal.intent.layerId', reason: 'invalid-value' });
  });

  it('a retry reply that fixes the unknown part but slips on intent gets one more targeted retry and delivers', async () => {
    const { backend, diagnostics, notes } = harness(refuse(UNKNOWN_PART), refuse(INTENT), finish);
    const turn = await backend.propose(request, new AbortController().signal);
    expect(turn.proposal).toEqual(finish.proposal);
    expect(runAgyCliProcess).toHaveBeenCalledTimes(3);
    expect(turn.receipt.proposalDiagnostics).toEqual([
      { path: 'proposal', reason: 'invalid-value' },
      { path: 'proposal.intent.layerId', reason: 'invalid-value' },
    ]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ invalidProposal: 2, invalidJson: 0, stage: 'validated', delivery: 'pending' });
    const [first, second] = notes();
    expect(first).toContain(UNKNOWN_REFERENCE_HINT);
    expect(second).toContain('The failing field is proposal.intent.layerId: invalid-value.');
    // Each retry replaces the previous note: the third dispatch carries the original blocks plus only the newest note.
    const calls = vi.mocked(runAgyCliProcess).mock.calls;
    expect(calls[2]![0].promptBlocks.length).toBe(calls[0]![0].promptBlocks.length + 1);
  });

  it('the same path twice is refused after the second reply, as before', async () => {
    const { backend, diagnostics } = harness(refuse(INTENT), refuse(INTENT), finish);
    const error = await backend.propose(request, new AbortController().signal).catch((value: unknown) => value) as GeneralImageModelTurnError;
    expect(error.reason).toBe('invalid-proposal');
    expect(runAgyCliProcess).toHaveBeenCalledTimes(2);
    expect(error.receipt?.proposalDiagnostics).toEqual([
      { path: 'proposal.intent.layerId', reason: 'invalid-value' },
      { path: 'proposal.intent.layerId', reason: 'invalid-value' },
    ]);
    expect(diagnostics[0]).toMatchObject({ invalidProposal: 1, delivery: 'refused' });
  });

  it('never spends a third contract retry: a third different path ends the turn', async () => {
    const { backend, diagnostics } = harness(refuse(UNKNOWN_PART), refuse(INTENT), refuse('adjust op warp is not allowed for this request'), finish);
    const error = await backend.propose(request, new AbortController().signal).catch((value: unknown) => value) as GeneralImageModelTurnError;
    expect(error.reason).toBe('invalid-proposal');
    expect(runAgyCliProcess).toHaveBeenCalledTimes(3);
    expect(error.receipt?.proposalDiagnostics?.map(diagnostic => diagnostic.path)).toEqual(['proposal', 'proposal.intent.layerId', 'proposal.node.type']);
    expect(diagnostics[0]).toMatchObject({ invalidProposal: 2, delivery: 'refused' });
  });

  it('a first-reply success sends one dispatch with no retry note', async () => {
    const { backend, diagnostics } = harness(finish);
    const turn = await backend.propose(request, new AbortController().signal);
    expect(turn.proposal).toEqual(finish.proposal);
    expect(runAgyCliProcess).toHaveBeenCalledTimes(1);
    expect(turn.receipt.proposalDiagnostics).toBeUndefined();
    expect(diagnostics[0]).toMatchObject({ invalidProposal: 0, invalidJson: 0 });
  });

  it('a JSON-format failure after the contract retry ends the progress chain', async () => {
    const { backend, diagnostics, notes } = harness(refuse(UNKNOWN_PART), 'not json', refuse(INTENT), finish);
    const error = await backend.propose(request, new AbortController().signal).catch((value: unknown) => value) as GeneralImageModelTurnError;
    expect(error.reason).toBe('invalid-proposal');
    expect(runAgyCliProcess).toHaveBeenCalledTimes(3);
    expect(notes()[1]).toContain('could not be parsed as one raw JSON object');
    expect(diagnostics[0]).toMatchObject({ invalidProposal: 1, invalidJson: 1, delivery: 'refused' });
  });

  it('does not send the progress retry past deadline - 5000', async () => {
    const { backend } = harness();
    const start = performance.now();
    let calls = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => start + (calls >= 2 ? 116_000 : 0));
    const queued = [reply(refuse(UNKNOWN_PART)), reply(refuse(INTENT)), reply(finish)];
    vi.mocked(runAgyCliProcess).mockImplementation(async () => { calls += 1; return queued.shift()!; });
    const error = await backend.propose(request, new AbortController().signal, Date.now() + 120_000).catch((value: unknown) => value) as GeneralImageModelTurnError;
    clock.mockRestore();
    expect(error.reason).toBe('invalid-proposal');
    expect(calls).toBe(2);
  });
});
