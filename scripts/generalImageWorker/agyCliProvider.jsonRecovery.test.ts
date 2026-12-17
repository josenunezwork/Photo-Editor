import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createAgyCliGeneralImageProviderBackend, createAgyCliRoutingPolicy, type AgyCliTurnDiagnostic } from './agyCliProvider';
import { AGY_ACP_ID_INITIALIZE, AGY_ACP_ID_PROMPT, AGY_ACP_ID_SESSION_NEW, AGY_ACP_ID_SET_MODEL, AGY_REFUSED_BEFORE_ANY_TURN } from './agyCliProtocol';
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

function stream(answer: unknown, extra: readonly Record<string, unknown>[] = [], withUsage = true): Uint8Array {
  return Buffer.from([
    { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 'sess-1' } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
    ...extra,
    { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) } } } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, result: { stopReason: 'end_turn', ...(withUsage ? { usage: { inputTokens: 60, outputTokens: 10, cachedReadTokens: 300, cachedWriteTokens: 0, totalTokens: 370 } } : {}) } },
  ].map(frame => JSON.stringify(frame)).join('\n') + '\n');
}
const receipt = {
  pid: 7, exitCode: 0, seconds: 1, stdoutBytes: 1, stderrBytes: 0, signalFailures: 0,
  groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, permissionDenials: 0, failure: null,
} as const;
const reply = (answer: unknown, extra: readonly Record<string, unknown>[] = []): AgyProcessResult => ({ stdout: stream(answer, extra), receipt });
/** agy's reply when it refuses before any model turn: the notice as the only text, and no usage on the prompt result. */
const noticeReply = (text: string): AgyProcessResult => ({ stdout: stream(text, [], false), receipt });
const backend = (onDiagnostic?: (value: AgyCliTurnDiagnostic) => void, onUnavailable?: (reason: string) => void) =>
  createAgyCliGeneralImageProviderBackend({ executablePath: '/fixture/agy', workerId: 'worker', onDiagnostic, ...(onUnavailable ? { onUnavailable } : {}) });
const signal = () => new AbortController().signal;
const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error as GeneralImageModelTurnError);
const run = vi.mocked(runAgyCliProcess);

beforeEach(() => {
  vi.mocked(verifyAgyExecutable).mockResolvedValue({ path: '/fixture/agy', requestedPath: '/fixture/agy', identity: 'fixture' });
  vi.mocked(createAgyAcpWarmRunner).mockImplementation(() => ({ runTurn: runAgyCliProcess, closeSession: vi.fn(async () => undefined), close: vi.fn(async () => undefined) }));
});
afterEach(() => { vi.resetAllMocks(); });

/** Recorded 2026-12-10 from a live agy turn (Gemini 4 Hydrogen low): the whole reply text, with no usage. */
const QUOTA_NOTICE = '\n\u26A0 Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 44h9m1s.\n';
const SIGN_IN_NOTICE = '\u26A0 Authentication required. Run agy and sign in again.';
const AGY_ERROR_NOTICE = 'AGY_ERROR: 429 RESOURCE_EXHAUSTED quota exceeded';

describe('agy planner JSON recovery', () => {
  it('admits a mechanically repaired reply on the first turn with no retry, through the unchanged contract', async () => {
    const diagnostics: AgyCliTurnDiagnostic[] = [];
    const broken = `Here is the plan:\n{"proposal": {"kind": "finish", "outcome": "partial", "summary": "Need more evidence.", "unmet": ["chair detail",],}`;
    run.mockResolvedValueOnce(reply(broken)).mockResolvedValueOnce(reply(finish));
    const result = await backend(value => { diagnostics.push(value); }).propose(request, signal());
    expect(result.proposal).toEqual(bare);
    expect(run).toHaveBeenCalledTimes(1);
    expect(diagnostics.at(-1)).toMatchObject({ stage: 'validated', invalidJson: 0, stream: { admission: 'accepted', jsonRepairs: ['preamble', 'trailing-comma', 'truncated-tail'] } });
  });

  it('a reply main already reads is never repaired (no jsonRepairs on its diagnostic)', async () => {
    const diagnostics: AgyCliTurnDiagnostic[] = [];
    run.mockResolvedValueOnce(reply(finish));
    expect((await backend(value => { diagnostics.push(value); }).propose(request, signal())).proposal).toEqual(bare);
    expect(diagnostics.at(-1)?.stream).not.toHaveProperty('jsonRepairs');
  });

  it('refuses a repaired-but-invalid plan by the contract and never invents the missing field', async () => {
    // Cut before "unmet": the repair closes the object; the contract still requires a non-empty summary/unmet shape.
    const cut = '{"proposal": {"kind": "finish", "outcome": "partial", "summary": "",';
    run.mockResolvedValueOnce(reply(cut)).mockResolvedValueOnce(reply(cut));
    const diagnostics: AgyCliTurnDiagnostic[] = [];
    const error = await failure(backend(value => { diagnostics.push(value); }).propose(request, signal()));
    expect(error).not.toBeNull();
    expect(['invalid-proposal', 'invalid-json']).toContain(error?.reason);
    expect(diagnostics.at(-1)).toMatchObject({ stage: 'admission', delivery: 'refused', stream: { admission: 'proposal-refused', jsonRepairs: ['truncated-tail'] } });
  });

  it.each([
    ['a ⚠ quota notice', QUOTA_NOTICE, 'provider-quota'],
    ['a ⚠ sign-in notice', SIGN_IN_NOTICE, 'provider-auth'],
    ['an AGY_ERROR quota notice', AGY_ERROR_NOTICE, 'provider-quota'],
  ] as const)('reads %s as provider-refused with its cause: never repaired, never retried', async (_name, text, cause) => {
    const unavailable: string[] = [];
    const diagnostics: AgyCliTurnDiagnostic[] = [];
    run.mockResolvedValueOnce(noticeReply(text)).mockResolvedValueOnce(reply(finish));
    const provider = backend(value => { diagnostics.push(value); }, reason => { unavailable.push(reason); });
    const error = await failure(provider.propose(request, signal()));
    expect(run).toHaveBeenCalledTimes(1);
    expect(error).toMatchObject({ reason: 'provider-refused', refusalCause: cause, detail: `agy-cli:binding-refused${AGY_REFUSED_BEFORE_ANY_TURN}` });
    expect(diagnostics.at(-1)).toMatchObject({ invalidJson: 0, stream: { admission: 'binding-refused' } });
    expect(diagnostics.at(-1)?.stream).not.toHaveProperty('jsonRepairs');
    expect(unavailable).toHaveLength(1);
    const status = await provider.status(signal());
    expect(status.providerState?.kind).toBe(cause === 'provider-auth' ? 'signed-out' : 'quota');
  });

  it('keeps exactly one retry: two unreadable replies end the turn with invalid-json, the reason Ask shows as its fallback', async () => {
    run.mockResolvedValueOnce(reply('not json')).mockResolvedValueOnce(reply('still {not json')).mockResolvedValueOnce(reply(finish));
    const diagnostics: AgyCliTurnDiagnostic[] = [];
    const error = await failure(backend(value => { diagnostics.push(value); }).propose(request, signal()));
    expect(run).toHaveBeenCalledTimes(2);
    expect(error).toMatchObject({ reason: 'invalid-json', refusalCause: null });
    expect(diagnostics.at(-1)).toMatchObject({ invalidJson: 1, delivery: 'refused' });
  });

  it('keeps the deadline guard: no retry with under 5 s left', async () => {
    run.mockResolvedValueOnce(reply('not json')).mockResolvedValueOnce(reply(finish));
    expect(await failure(backend().propose(request, signal(), Date.now() + 4_500))).toMatchObject({ reason: 'invalid-json' });
    expect(run).toHaveBeenCalledTimes(1);
  });
});
