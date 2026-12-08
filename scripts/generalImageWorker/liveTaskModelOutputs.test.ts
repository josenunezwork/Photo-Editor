import { describe, expect, it } from 'vitest';
import { captureCliModelTurns, cliModelOutput, criticGrades, MODEL_OUTPUT_TEXT_LIMIT } from './liveTaskModelOutputs';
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
