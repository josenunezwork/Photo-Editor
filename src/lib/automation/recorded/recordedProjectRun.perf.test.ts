import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import type { RecordedRoleSampleV1 } from './recordedRoleAtlas';

// Counters over the functions the per-photo run should call once per run or not at all; each passes through.
const calls = { digest: 0, compile: 0, atlas: 0 };
vi.mock('./recordedAnnotatedImage', async (original) => {
  const real = await original<typeof import('./recordedAnnotatedImage')>();
  return { ...real, recordedPixelDigestV1: (...args: Parameters<typeof real.recordedPixelDigestV1>) => { calls.digest += 1; return real.recordedPixelDigestV1(...args); } };
});
vi.mock('./recordedReplayPlan', async (original) => {
  const real = await original<typeof import('./recordedReplayPlan')>();
  return { ...real, compileRecordedForReplayV1: (...args: Parameters<typeof real.compileRecordedForReplayV1>) => { calls.compile += 1; return real.compileRecordedForReplayV1(...args); } };
});
vi.mock('./recordedRoleAtlas', async (original) => {
  const real = await original<typeof import('./recordedRoleAtlas')>();
  return { ...real, recordedRoleAtlasFromPixelsV1: (...args: Parameters<typeof real.recordedRoleAtlasFromPixelsV1>) => { calls.atlas += 1; return real.recordedRoleAtlasFromPixelsV1(...args); } };
});

const { runRecordedProjectBatchV1 } = await import('./recordedProjectRun');
const { recordedPlanNeedsRolesV1 } = await import('./useRecordedReplayDraft');
const { compileRecordedV1 } = await import('./recordedCompile');

function shot(size: number, tint: number): RecordedRoleSampleV1 {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
    data.set(inside ? [40 + tint, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
  }
  return { width: size, height: size, data };
}

const layerStep = (where: 'full-frame' | 'subject'): RecordedStepV1 => ({
  id: 's1', say: 'Brighten', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: where }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: where } }, status: 'decided',
});
const automation = (step: RecordedStepV1): RecordedAutomationV1 => ({
  schema: 'recorded-automation-v1', id: 'a', name: 'T', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [step],
});

const ids = ['a', 'b', 'c'];
const photos = new Map(ids.map((id, i) => [id, shot(64, i * 10)]));
const read = async (id: string) => photos.get(id)!;

beforeEach(() => { calls.digest = 0; calls.compile = 0; calls.atlas = 0; });

describe('recorded project run does the per-photo work once (perf audit f1, f2, f8)', () => {
  it('compiles once per run and hashes each source and output once', async () => {
    const rows = [] as boolean[];
    await runRecordedProjectBatchV1(automation(layerStep('subject')), ids, read, (row) => { rows.push(row.output !== null); });
    expect(rows).toEqual([true, true, true]);
    expect(calls.compile).toBe(1);
    expect(calls.digest).toBeLessThanOrEqual(ids.length * 2);
  });

  it('skips the role search for an automation that only uses the whole photo, and still runs it', async () => {
    const rows = [] as boolean[];
    await runRecordedProjectBatchV1(automation(layerStep('full-frame')), ids, read, (row) => { rows.push(row.output !== null); });
    expect(rows).toEqual([true, true, true]);
    expect(calls.atlas).toBe(0);
  });

  it('still searches roles when a step reads the product', async () => {
    await runRecordedProjectBatchV1(automation(layerStep('subject')), ids, read, () => undefined);
    expect(calls.atlas).toBe(ids.length);
    expect(recordedPlanNeedsRolesV1(compileRecordedV1(automation(layerStep('subject'))))).toBe(true);
    expect(recordedPlanNeedsRolesV1(compileRecordedV1(automation(layerStep('full-frame'))))).toBe(false);
  });

  it('does not map a full-frame mask to subtract the absent person protect part', async () => {
    const proto = Uint8Array.prototype as unknown as { map: (...args: unknown[]) => unknown };
    const realMap = proto.map;
    let fullFrameMaps = 0;
    proto.map = function (this: Uint8Array, ...args: unknown[]) {
      if (this.length >= 64 * 64) fullFrameMaps += 1;
      return realMap.apply(this, args);
    };
    try {
      await runRecordedProjectBatchV1(automation(layerStep('subject')), ids, read, () => undefined);
    } finally { proto.map = realMap; }
    expect(fullFrameMaps).toBe(0);
  });
});
