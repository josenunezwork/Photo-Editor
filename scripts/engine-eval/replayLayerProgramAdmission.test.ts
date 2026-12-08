import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  checkLayerProgramAdmission,
  KT5_FORGED_FAMILIES,
  KT5_OPEN_REQUESTS,
  runKt5Replay,
} from './replayLayerProgramAdmission';

describe('KT5 LayerProgram plan admission and loop bounds', () => {
  it('achieves >= 95% Plan schema admission across dev tasks, all 12 forged families, and 40 open requests, and keeps all 89 non-deliveries + top-10 sinks within <= 5 calls, <= 50k tokens, <= 1 repeat', async () => {
    const report = await runKt5Replay();

    expect(report.dev.total).toBeGreaterThan(0);
    expect(report.dev.rate).toBeGreaterThanOrEqual(0.95);
    expect(report.forged.total).toBe(KT5_FORGED_FAMILIES.length);
    expect(report.forged.rate).toBeGreaterThanOrEqual(0.95);
    expect(report.open40.total).toBe(40);
    expect(KT5_OPEN_REQUESTS).toHaveLength(40);
    expect(report.open40.rate).toBeGreaterThanOrEqual(0.95);
    expect(report.narrowAdjustSubsetRequired).toBe(false);

    // Loop bounds: 89 non-deliveries + top-10 token sinks.
    expect(report.loopBounds.nonDeliveriesReplayed).toBe(89);
    expect(report.loopBounds.tokenSinksReplayed).toBe(10);
    expect(report.loopBounds.maxCalls).toBeLessThanOrEqual(5);
    expect(report.loopBounds.maxTokens).toBeLessThanOrEqual(50_000);
    expect(report.loopBounds.maxRepeats).toBeLessThanOrEqual(1);
    expect(report.loopBounds.allWithinBounds).toBe(true);
  });

  it('rejects non-tone adjust ops when narrowAdjustSubset is toggled on', () => {
    const check = checkLayerProgramAdmission(
      'narrow-check',
      'Apply sepia toning.',
      {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Apply sepia.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { pick: 2 }, node: { type: 'sepia', params: { amount: 0.7 } } }],
        reframe: null,
        post: [],
        summary: 'Sepia.',
      },
      undefined,
      { narrowAdjustSubset: true },
    );
    expect(check.ok).toBe(false);
    expect(check.allowed).toBe(false);
  });

  it('rejects out-of-range adjust params in strict schema admission while admitting both compact and strict null-filled replies', () => {
    const valid = checkLayerProgramAdmission('strict-valid', 'Brighten slightly.', {
      kind: 'layer-program-plan',
      intent: [{ id: 'i-1', say: 'Brighten slightly.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.35 } } }],
      reframe: null,
      post: [],
      summary: 'Brighten the subject.',
    });
    expect(valid.ok).toBe(true);
    expect(valid.schemaMatched).toBe(true);
    expect(valid.workerValidated).toBe(true);

    const outOfRange = checkLayerProgramAdmission('strict-bad-range', 'Brighten.', {
      kind: 'layer-program-plan',
      intent: [{ id: 'i-1', say: 'Brighten.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 25 } } }],
      reframe: null,
      post: [],
      summary: 'Too bright.',
    });
    expect(outOfRange.ok).toBe(false);
    expect(outOfRange.clientParsed).toBe(false);
  });

  it('names no private baselines folder and keeps the other counts', async () => {
    const source = await readFile(new URL('./replayLayerProgramAdmission.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('engine-baselines');
    const report = await runKt5Replay();
    expect(report).not.toHaveProperty('baselineDevReceiptsScanned');
    expect(report.forged.total).toBe(KT5_FORGED_FAMILIES.length);
    expect(report.open40.total).toBe(40);
  });
});
