import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { Attempt, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createAgyCliGeneralImageProviderBackend, createAgyCliRoutingPolicy, type AgyCliTurnDiagnostic } from './agyCliProvider';
import { AGY_ACP_ID_INITIALIZE, AGY_ACP_ID_PROMPT, AGY_ACP_ID_SESSION_NEW, AGY_ACP_ID_SET_MODEL } from './agyCliProtocol';
import { createAgyAcpWarmRunner, runAgyCliProcess, verifyAgyExecutable } from './agyCliProcess';
import { captureCliModelTurns, cliModelOutput, createAgyDiagnosticInbox, criticGrades, type LiveModelOutput, MODEL_OUTPUT_TEXT_LIMIT, REQUEST_FACT_ID_CHARS, REQUEST_FACT_LIST_LIMIT } from './liveTaskModelOutputs';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './launcherBackend';

vi.mock('./agyCliProcess', async importOriginal => {
  const actual = await importOriginal<typeof import('./agyCliProcess')>();
  const runTurn = vi.fn();
  return { ...actual, verifyAgyExecutable: vi.fn(), runAgyCliProcess: runTurn, createAgyAcpWarmRunner: vi.fn(() => ({ runTurn, closeSession: vi.fn(), close: vi.fn() })) };
});

describe('CLI model output capture', () => {
  it('records role, route, model, bounded text and critic grades', () => {
    const proposal = { kind: 'critique', summary: 'x'.repeat(MODEL_OUTPUT_TEXT_LIMIT * 2), issues: [{ severity: 'critical', actionable: false, preExisting: true }, { severity: 'minor' }] };
    const out = cliModelOutput({ role: 'critic', routing: { route: 'critic' } }, { proposal, receipt: { model: 'm1' } }, 5);
    expect(out).toMatchObject({ role: 'critic', route: 'critic', model: 'm1', kind: 'critique', truncated: true, startMs: 5 });
    expect(out.text.length).toBe(MODEL_OUTPUT_TEXT_LIMIT);
    expect(out.grades).toEqual([{ severity: 'critical', actionable: false, preExisting: true }, { severity: 'minor' }]);
    expect(criticGrades({ a: 1 })).toEqual([]);
  });

  it('wraps a backend so a fake CLI planner turn lands in the capture, and the capture stays bounded', async () => {
    const config = generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli']);
    const backend = createGeneralImageLauncherBackend(config, {}, 'test');
    const turn = { proposal: { kind: 'plan', note: 'y'.repeat(50_000) }, receipt: { model: 'fake-cli' } };
    backend.propose = (async () => turn) as unknown as typeof backend.propose;
    const captured: unknown[] = [];
    captureCliModelTurns(backend, config, () => 7, captured as never[]);
    for (let i = 0; i < 500; i++) await backend.propose({ role: 'planner', routing: { route: 'routine' } } as never, new AbortController().signal);
    expect(captured.length).toBeGreaterThan(0);
    expect(captured.length).toBeLessThanOrEqual(400);
    expect(captured[0]).toMatchObject({ role: 'planner', model: 'fake-cli', startMs: 7 });
    expect(JSON.stringify(captured[0]).length).toBeLessThan(MODEL_OUTPUT_TEXT_LIMIT + 1000);
  });
});

describe('request-side facts beside a model output', () => {
  const diagnostic = (over: Record<string, unknown> = {}) => ({ taskId: 't1', route: 'repair', invalidJson: 1, invalidProposal: 0, inactivityRetries: 0, protocolErrorRetries: 0, proposalEnvelope: null, stage: 'validated', delivery: 'pending', ...over }) as never;
  const repairRequest = {
    role: 'planner', routing: { route: 'repair' }, taskId: 't1', goal: 'Recolor', feedback: 'again', previews: [{ assetId: 'repair-finding-before-after-diff4x', dataUrl: 'data:image/png;base64,AAAA' }, { assetId: 'source', dataUrl: 'data:image/png;base64,BBBB' }],
    layerProgram: { mode: 'repair', scene: { parts: [{ luma: 0.4 }, {}] }, repair: { targetLayerId: 'layer-1', failureBrief: [{ source: 'review', code: 'seam-step', count: 1, avoid: 'x' }, { source: 'review', code: 'no-improvement', count: 2, avoid: 'y' }] } },
  };
  const criticRequest = {
    role: 'critic', routing: { route: 'critic' }, goal: 'g',
    layerProgram: { mode: 'review', scene: { parts: [] }, review: { instructions: ['intro', '[a] Removal witness flagged; seam/halo: x.', '[a] Witness hotspot halo at 1,2,3,4 (score 1 vs 2).', 'Changed regions no attached crop shows at 1:1 (check them on overview-after): 1,2,3,4 (9 px); 5,6,7,8 (4 px); and 3 more.'].join('\n') } },
  };
  const turn = { proposal: { kind: 'layer-program-repair' }, receipt: { model: 'm' } };

  it('records a repair turn that carried a failure brief, with the agy retry counts', () => {
    const inbox = createAgyDiagnosticInbox();
    inbox.push(diagnostic());
    const out = cliModelOutput(repairRequest as never, turn, 3, inbox.take('repair', 't1'));
    expect(out.request).toMatchObject({ mode: 'repair', targetLayerId: 'layer-1', previewCount: 2, previewIds: ['repair-finding-before-after-diff4x', 'source'], failureBriefCodes: ['seam-step', 'no-improvement'], dossierLines: 0, uncoveredEntries: 0, surfaceFactParts: 1 });
    expect(out.agy).toMatchObject({ invalidJson: 1, proposalEnvelope: null });
    expect(out.request!.requestStringBytes).toBeGreaterThan(0);
    expect(out.request!.projectedPromptBytes).toBeNull();
    expect(JSON.stringify(out)).not.toContain('AAAA');
    expect(inbox.take('repair', 't1')).toBeUndefined();
  });

  it('counts the dossier lines and uncovered entries a critic was sent', () => {
    expect(cliModelOutput(criticRequest as never, turn, 0).request).toMatchObject({ mode: 'review', dossierLines: 2, uncoveredEntries: 5, failureBriefCodes: [], surfaceFactParts: 0 });
  });

  it('writes the same reply fields as before for a turn with none of these, and no agy block without a diagnostic', () => {
    const plain = cliModelOutput({ role: 'critic', routing: { route: 'critic' } }, { proposal: { kind: 'critique' }, receipt: { model: 'm1' } }, 5);
    const { request, ...reply } = plain;
    expect(reply).toEqual({ startMs: 5, role: 'critic', route: 'critic', model: 'm1', kind: 'critique', text: '{"kind":"critique"}', truncated: false, grades: [] });
    expect(request).toMatchObject({ mode: null, targetLayerId: null, previewCount: 0, previewIds: [], failureBriefCodes: [], dossierLines: 0, uncoveredEntries: 0, surfaceFactParts: 0 });
    expect(Object.hasOwn(plain, 'agy')).toBe(false);
  });

  it('adds a bounded record for a 2 MB request and never its text or image', () => {
    const big = 'x'.repeat(2_000_000);
    const previews = Array.from({ length: 40 }, (_, i) => ({ assetId: `p${String(i)}`.padEnd(200, 'z'), dataUrl: 'data:image/png;base64,' + big.slice(0, 50_000) }));
    const brief = Array.from({ length: 40 }, () => ({ source: 'review', code: 'seam-step', count: 1, avoid: 'a' }));
    const out = cliModelOutput({ role: 'planner', routing: { route: 'repair' }, goal: big, previews, layerProgram: { mode: 'repair', scene: { parts: [] }, repair: { targetLayerId: 'l'.repeat(500), failureBrief: brief } } } as never, turn, 0);
    expect(out.request!.requestStringBytes).toBeGreaterThanOrEqual(2_000_000);
    expect(out.request!.previewCount).toBe(40);
    expect(out.request!.previewIds).toHaveLength(REQUEST_FACT_LIST_LIMIT);
    expect(out.request!.previewIds[0]!.length).toBe(REQUEST_FACT_ID_CHARS);
    expect(out.request!.failureBriefCodes).toHaveLength(REQUEST_FACT_LIST_LIMIT);
    expect(out.request!.targetLayerId).toHaveLength(REQUEST_FACT_ID_CHARS);
    expect(JSON.stringify(out.request).length).toBeLessThan(2_000);
  });
});

describe('refused turns and the projected prompt size (tl9-agyrefused)', () => {
  const agyConfig = () => generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli']);
  const diag = (over: Record<string, unknown> = {}) => ({ taskId: 't1', route: 'repair', invalidJson: 1, invalidProposal: 0, inactivityRetries: 0, protocolErrorRetries: 0, proposalEnvelope: 'missing', stage: 'admission', delivery: 'refused', ...over }) as unknown as AgyCliTurnDiagnostic;
  const wrapped = (reject: (inbox: ReturnType<typeof createAgyDiagnosticInbox>) => Error | null, sink: unknown[] = [], inbox = createAgyDiagnosticInbox()) => {
    const config = agyConfig();
    const backend = createGeneralImageLauncherBackend(config, {}, 'test');
    backend.propose = (async () => { const error = reject(inbox); if (error) throw error; return { proposal: { kind: 'plan' }, receipt: { model: 'm' } }; }) as unknown as typeof backend.propose;
    captureCliModelTurns(backend, config, () => 1, sink as never[], inbox);
    return { backend, sink, inbox };
  };
  const call = (backend: { propose: (...args: never[]) => Promise<unknown> }) =>
    (backend.propose as unknown as (r: unknown, s: AbortSignal) => Promise<unknown>)({ role: 'planner', taskId: 't1', routing: { route: 'repair' } }, new AbortController().signal);

  it('records a turn that threw invalid-json with its agy block, and still rejects with the same error', async () => {
    const error = new GeneralImageModelTurnError('invalid-json');
    const { backend, sink } = wrapped(inbox => { inbox.push(diag()); return error; });
    await expect(call(backend)).rejects.toBe(error);
    expect(sink).toHaveLength(1);
    expect(sink[0]).toMatchObject({ role: 'planner', route: 'repair', text: '', kind: null, refusal: { reason: 'invalid-json' }, agy: { invalidJson: 1, delivery: 'refused', proposalEnvelope: 'missing' } });
  });

  it('writes a rejection that pushed no diagnostic without an agy block and steals no sibling diagnostic', async () => {
    const { backend, sink, inbox } = wrapped(() => new GeneralImageModelTurnError('provider-refused'));
    inbox.push(diag({ invalidJson: 0, stage: 'validated', delivery: 'pending', proposalEnvelope: null }));
    await expect(call(backend)).rejects.toBeInstanceOf(GeneralImageModelTurnError);
    expect(Object.hasOwn(sink[0] as object, 'agy')).toBe(false);
    expect(sink[0]).toMatchObject({ refusal: { reason: 'provider-refused' } });
    expect(inbox.take('repair', 't1')).toMatchObject({ stage: 'validated' });
  });

  it('keeps the turn cap for refused entries and writes no text, request text or data URL', async () => {
    const { backend, sink } = wrapped(() => new GeneralImageModelTurnError('invalid-json'));
    for (let i = 0; i < 450; i++) await call(backend).catch(() => undefined);
    expect(sink).toHaveLength(400);
    expect(JSON.stringify(sink[0]).length).toBeLessThan(1_500);
  });

  // The projected size is checked against the text the real provider hands its (stubbed) process.
  const policy = createAgyCliRoutingPolicy();
  const baseRequest: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId,
    routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true, goal: 'Recolor the chair now.',
    assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: false,
    remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false,
    maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
  };
  const frames = (answer: unknown) => Buffer.from([
    { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } }, { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 's' } }, { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
    { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(answer) } } } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, result: { stopReason: 'end_turn', usage: { inputTokens: 6, outputTokens: 1, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 7 } } },
  ].map(frame => JSON.stringify(frame)).join('\n') + '\n');
  const processReceipt = { pid: 7, exitCode: 0, seconds: 1, stdoutBytes: 1, stderrBytes: 0, signalFailures: 0, groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, permissionDenials: 0, failure: null } as const;
  const run = vi.mocked(runAgyCliProcess);
  beforeEach(() => {
    vi.mocked(verifyAgyExecutable).mockResolvedValue({ path: '/fixture/agy', requestedPath: '/fixture/agy', identity: 'fixture' });
    vi.mocked(createAgyAcpWarmRunner).mockImplementation(() => ({ runTurn: runAgyCliProcess, closeSession: vi.fn(async () => undefined), close: vi.fn(async () => undefined) }));
  });
  afterEach(() => { vi.resetAllMocks(); });

  /** Runs one request through the real agy provider (process stubbed) and returns [bytes the process received, the sink entry]. */
  async function throughProvider(request: GeneralImageModelRequest, sessionReuse?: 'task-role'): Promise<{ sent: number; entry: LiveModelOutput }> {
    let sent = 0;
    run.mockImplementation((async (turn: { systemAppend: string; promptBlocks: readonly { type: string; text?: string }[] }) => {
      sent = Buffer.byteLength(turn.systemAppend) + turn.promptBlocks.reduce((sum, block) => sum + (block.type === 'text' ? Buffer.byteLength(block.text ?? '') : 0), 0);
      return { stdout: frames({ kind: 'finish', outcome: 'partial', summary: 's', unmet: ['u'] }), receipt: processReceipt };
    }) as never);
    const inbox = createAgyDiagnosticInbox();
    const config = agyConfig();
    const backend = createAgyCliGeneralImageProviderBackend({ executablePath: '/fixture/agy', workerId: 'w', onDiagnostic: inbox.push, ...(sessionReuse ? { sessionReuse } : {}) });
    const sink: LiveModelOutput[] = [];
    captureCliModelTurns(backend as never, config, () => 0, sink, inbox);
    await backend.propose(request, new AbortController().signal);
    return { sent, entry: sink[0]! };
  }

  it('reports a projected size within 1% of what the provider sends, not the raw string walk', async () => {
    const { sent, entry } = await throughProvider({ ...baseRequest, goal: 'x'.repeat(20) });
    expect(sent).toBeGreaterThan(200);
    expect(entry.request!.projectedPromptBytes).not.toBeNull();
    expect(Math.abs(entry.request!.projectedPromptBytes! - sent) / sent).toBeLessThan(0.01);
    expect(entry.request!.requestStringBytes).toBeLessThan(sent / 2);
  });

  it('writes the real provider\'s session fields and token split: stateless by default, keyed under task-role (es-agysession2)', async () => {
    const stateless = (await throughProvider(baseRequest)).entry.agy!;
    expect(stateless).toMatchObject({ sessionKeyed: false, sessionReused: false, continuationSent: false, cachedInputTokens: 0, uncachedInputTokens: 6 });
    const keyed = (await throughProvider(baseRequest, 'task-role')).entry.agy!;
    expect(keyed).toMatchObject({ sessionKeyed: true, continuationSent: false, cachedInputTokens: 0, uncachedInputTokens: 6 });
  });

  it('does not move the projected size when refused attempts are added to a repair request', () => {
    const scene: LayerProgramWireScene = { native: { width: 100, height: 80 }, working: { width: 100, height: 80 }, backdrop: 'plain', subject: { x: 1, y: 1, width: 50, height: 50 }, tilt: 0, corners: [], logoReference: false, upscale: true, markRemoval: true, localSkills: 'qualified', localSkillSegmentation: true, inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true, parts: [{ pick: 1, id: 'subject', kind: 'product', label: 'Locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true }] };
    const attempt = (i: number): Attempt => ({ attemptId: `att-${String(i)}`, layerId: 'fix', rung: 'source:inpaint:donor', sourceKind: 'source:inpaint:donor', outcome: 'refused', reason: 'no-verified-patch', costMicros: 0 });
    const program = (attempts: Attempt[]): LayerProgram => ({ programId: 'lp', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [{ id: 'i1', say: 'Fix it.', layerId: 'fix' }], queries: [{ id: 'q', query: { kind: 'find', noun: 'sticker', count: 'one' } }], pre: [{ id: 'fix', kind: 'patch', where: { part: 'q' }, source: { inpaint: 'lama' }, detail: 'none' }], reframe: null, post: [], attempts });
    const turn = (attempts: Attempt[]): GeneralImageLayerProgramContext => ({ mode: 'repair', scene, refusedRungs: [], currentProgram: program(attempts), repair: { targetLayerId: 'fix', doubt: { layerId: 'fix', primitive: 'edit-effect', about: 'where', box: null, from: 'review', gating: true, note: 'Part remains.' }, triedRungs: [], frozenLayerIds: [], replayLayerIds: [] } });
    const repair = (attempts: Attempt[]) => ({ ...baseRequest, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'repair', reason: 'candidate-revision' }, layerProgram: turn(attempts) }) as GeneralImageModelRequest;
    const none = cliModelOutput(repair([]) as never, { proposal: { kind: 'x' }, receipt: { model: 'm' } }, 0, undefined, true).request!;
    const five = cliModelOutput(repair([1, 2, 3, 4, 5].map(attempt)) as never, { proposal: { kind: 'x' }, receipt: { model: 'm' } }, 0, undefined, true).request!;
    expect(none.projectedPromptBytes).toBeGreaterThan(500);
    expect(five.projectedPromptBytes).toBe(none.projectedPromptBytes);
    expect(five.requestStringBytes).toBeGreaterThan(none.requestStringBytes);
  });
});

describe('session reuse fields in the agy block (es-agysession2)', () => {
  const usage = (inputTokens: number, cachedInputTokens: number) => ({ inputTokens, outputTokens: 10, cachedInputTokens, cacheWriteTokens: 0, estimatedCostMicros: 0 });
  // The diagnostic as the provider builds it; the keys main wrote are the first seven.
  const diagnostic = (over: Record<string, unknown> = {}) => ({
    version: 1, taskId: 't1', route: 'critic', model: 'm', effort: 'low', process: null, stream: null, chargedMicros: 0,
    invalidJson: 0, invalidProposal: 0, inactivityRetries: 0, protocolErrorRetries: 0, proposalEnvelope: null, stage: 'validated', delivery: 'pending',
    usage: usage(23_711, 14_956), sessionReused: false, sessionKeyed: false, continuationSent: false, ...over,
  }) as unknown as AgyCliTurnDiagnostic;
  const take = (value: AgyCliTurnDiagnostic) => { const inbox = createAgyDiagnosticInbox(); inbox.push(value); return inbox.take('critic', 't1'); };
  const turn = { proposal: { kind: 'critique' }, receipt: { model: 'm' } };
  const NEW_KEYS = ['sessionKeyed', 'sessionReused', 'continuationSent', 'cachedInputTokens', 'uncachedInputTokens'];
  const MAIN_AGY = '{"invalidJson":0,"invalidProposal":0,"inactivityRetries":0,"protocolErrorRetries":0,"proposalEnvelope":null,"stage":"validated","delivery":"pending"}';

  it('writes a continuation turn with sessionKeyed / sessionReused / continuationSent true and its cached and uncached input', () => {
    // The B-t3-r1 second critic turn: 31,149 input of which 23,034 cached.
    const out = cliModelOutput({ role: 'critic', routing: { route: 'critic' }, taskId: 't1' }, turn, 0, take(diagnostic({ sessionKeyed: true, sessionReused: true, continuationSent: true, usage: usage(31_149, 23_034) })));
    expect(out.agy).toMatchObject({ sessionKeyed: true, sessionReused: true, continuationSent: true, cachedInputTokens: 23_034, uncachedInputTokens: 8_115 });
  });

  it('writes a stateless turn with sessionKeyed false, and every key main wrote byte-identical and in order', () => {
    const out = cliModelOutput({ role: 'critic', routing: { route: 'critic' }, taskId: 't1' }, turn, 0, take(diagnostic()));
    expect(out.agy).toMatchObject({ sessionKeyed: false, sessionReused: false, continuationSent: false, cachedInputTokens: 14_956, uncachedInputTokens: 8_755 });
    const mainShape = JSON.parse(JSON.stringify(out)) as { agy: Record<string, unknown> };
    for (const key of NEW_KEYS) delete mainShape.agy[key];
    expect(JSON.stringify(mainShape.agy)).toBe(MAIN_AGY);
    // The new keys only append: the record's text up to the old last key is unchanged.
    expect(JSON.stringify(out.agy).startsWith(MAIN_AGY.slice(0, -1) + ',"sessionKeyed":false')).toBe(true);
  });

  it('writes null token counts for a turn that reported no usage', () => {
    const out = cliModelOutput({ role: 'critic', routing: { route: 'critic' }, taskId: 't1' }, turn, 0, take(diagnostic({ usage: null, stage: 'process', delivery: 'refused' })));
    expect(out.agy).toMatchObject({ sessionKeyed: false, cachedInputTokens: null, uncachedInputTokens: null });
  });
});
