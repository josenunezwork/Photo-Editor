import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createClaudeCliGeneralImageProviderBackend, createClaudeCliRoutingPolicy } from './claudeCliProvider';
import { runClaudeCliProcess, verifyClaudeExecutable, type ClaudeProcessResult, type VerifiedClaudeExecutable } from './claudeCliProcess';

// The engine's stub planner: no CLI process is ever started; the process and executable checks are mocked.
vi.mock('./claudeCliProcess', async importOriginal => ({ ...await importOriginal<typeof import('./claudeCliProcess')>(), verifyClaudeExecutable: vi.fn(), runClaudeCliProcess: vi.fn() }));

const MODEL = 'claude-fable-5-2';
const policy = createClaudeCliRoutingPolicy();
const identity: VerifiedClaudeExecutable = { path: '/fixture/claude', requestedPath: '/fixture/claude', identity: 'fixture' };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true,
  goal: 'Recolor the chair', assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
};
const finish = { proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } };
const stream = () => Buffer.from([
  { type: 'system', subtype: 'init' },
  { type: 'assistant', message: { role: 'assistant', model: MODEL, content: [{ type: 'tool_use', name: 'StructuredOutput', id: 'fixture-id', input: finish }] }, wire_tool_inputs: { 'fixture-id': finish } },
  { type: 'user', tool_use_result: 'Structured output provided successfully', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'fixture-id', content: 'Structured output provided successfully' }] } },
  { type: 'result', subtype: 'success', is_error: false, num_turns: 2, stop_reason: 'tool_use', terminal_reason: 'completed', permission_denials: [], subagent_stats: { spawned: 0 }, modelUsage: { [MODEL]: { inputTokens: 20, outputTokens: 10, cacheReadInputTokens: 300, cacheCreationInputTokens: 40 } }, total_cost_usd: 0.0375, structured_output: finish },
].map(frame => JSON.stringify(frame)).join('\n'));
const processReceipt = { pid: 7, exitCode: 0, seconds: 1, stdoutBytes: 1, stderrBytes: 0, signalFailures: 0, groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, failure: null } as const;
const success = (): ClaudeProcessResult => ({ stdout: stream(), receipt: processReceipt });
const signedOut = (): ClaudeProcessResult => ({ stdout: new Uint8Array(), receipt: { ...processReceipt, exitCode: 1 }, failureDiagnostic: { version: 1, category: 'single-terminal', terminalSubtype: 'success', isError: true, modelTurns: 1, terminalModel: 'missing', usageModel: 'missing', aggregateUsage: null, reportedCostUsd: 0, inputTokens: null, outputTokens: null, cacheReadInputTokens: null, cacheCreationInputTokens: null, cliCause: 'not-signed-in' } });
const backend = () => createClaudeCliGeneralImageProviderBackend({ executablePath: '/fixture/claude', workerId: 'worker' });
const signal = () => new AbortController().signal;
beforeEach(() => { vi.mocked(verifyClaudeExecutable).mockResolvedValue(identity); vi.mocked(runClaudeCliProcess).mockResolvedValue(success()); });
afterEach(() => { vi.resetAllMocks(); });

describe('the Claude planner tells the engine why it cannot be used', () => {
  it('remembers a sign-out in its status, so the next Send card can say so, until a turn goes through', async () => {
    const provider = backend();
    expect((await provider.status(signal())).providerState).toBeUndefined();
    vi.mocked(runClaudeCliProcess).mockResolvedValueOnce(signedOut());
    await expect(provider.propose(request, signal())).rejects.toMatchObject({ refusalCause: 'provider-auth' });
    const status = await provider.status(signal());
    expect(status.providerState).toMatchObject({ kind: 'signed-out' });
    expect(status.providerReady).toBe(true);
    await expect(provider.propose(request, signal())).resolves.toMatchObject({ proposal: { kind: 'finish' } });
    expect((await provider.status(signal())).providerState).toBeUndefined();
  });

  it('names a command that is not installed, and only that', async () => {
    vi.mocked(verifyClaudeExecutable).mockRejectedValueOnce(Object.assign(new Error('ENOENT: no such file or directory, realpath \'/fixture/claude\''), { code: 'ENOENT' }));
    const missing = await backend().status(signal());
    expect(missing).toMatchObject({ providerReady: false, engineProblem: { kind: 'cli-missing' } });
    expect(JSON.stringify(missing.engineProblem)).not.toContain('/fixture');
    vi.mocked(verifyClaudeExecutable).mockRejectedValueOnce(new Error('The planner executable differs from its approved profile.'));
    const unapproved = await backend().status(signal());
    expect(unapproved.providerReady).toBe(false);
    expect(unapproved).not.toHaveProperty('engineProblem');
  });
});
