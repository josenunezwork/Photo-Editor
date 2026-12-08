import { describe, expect, it } from 'vitest';
import { captureCliModelTurns, cliModelOutput, createAgyDiagnosticInbox, criticGrades, MODEL_OUTPUT_TEXT_LIMIT, REQUEST_FACT_ID_CHARS, REQUEST_FACT_LIST_LIMIT } from './liveTaskModelOutputs';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './launcherBackend';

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
    expect(out.request!.promptTextBytes).toBeGreaterThan(0);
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
    expect(out.request!.promptTextBytes).toBeGreaterThanOrEqual(2_000_000);
    expect(out.request!.previewCount).toBe(40);
    expect(out.request!.previewIds).toHaveLength(REQUEST_FACT_LIST_LIMIT);
    expect(out.request!.previewIds[0]!.length).toBe(REQUEST_FACT_ID_CHARS);
    expect(out.request!.failureBriefCodes).toHaveLength(REQUEST_FACT_LIST_LIMIT);
    expect(out.request!.targetLayerId).toHaveLength(REQUEST_FACT_ID_CHARS);
    expect(JSON.stringify(out.request).length).toBeLessThan(2_000);
  });
});
