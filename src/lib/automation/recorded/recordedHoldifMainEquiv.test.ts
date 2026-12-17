import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from './recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { packRecordedCompileRequestV1 } from './recordedContextPacket';
import { generalizeSelectionV1, ruleCanvasFrameV1 } from './recordedGeneralize';
import { planRecordedReplayV1 } from './recordedReplay';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { buildRecordedStepContextV1, type RecordedContextSelectionV1 } from './recordedStepContext';

// Automations without hold-if, on one subject part holding several blobs, must read exactly as on main before
// rec-holdif (eb8ee6ca50): step context (kept whole), generalize, the compile packet, and compile/replay.
const S = 400;
type Rect = readonly [number, number, number, number];
function fill(rects: readonly Rect[]): Uint8Array {
  const m = new Uint8Array(S * S);
  for (const [x0, y0, x1, y1] of rects) for (let y = Math.max(0, y0); y < Math.min(S, y1); y++) m.fill(255, y * S + Math.max(0, x0), y * S + Math.min(S, x1));
  return m;
}
const document = { width: S, height: S, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: S, height: S } }] };
function atlasOf(parts: Readonly<Record<string, Uint8Array>>): PartAtlas {
  const masks = new Map(Object.entries(parts));
  const ids = [...masks.keys()];
  return {
    workingSize: { width: S, height: S }, nativeSize: { width: S, height: S },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true, listPicks: () => ids.map((_, i) => i + 1), listParts: () => ids, getPartMeta: () => null,
  };
}
const selectionOf = (rects: readonly Rect[]): RecordedContextSelectionV1 =>
  ({ width: S, height: S, data: Float32Array.from(fill(rects), (v) => v / 255) });

const PHOTOS: Readonly<Record<string, readonly Rect[]>> = {
  'two equal blobs': [[40, 120, 160, 280], [240, 120, 360, 280]],
  'two blobs diagonal': [[10, 10, 110, 110], [250, 250, 380, 380]],
  'cup + saucer gap 20': [[140, 120, 260, 220], [100, 240, 300, 256]],
  'product + shadow gap 32': [[120, 80, 280, 280], [100, 312, 300, 330]],
  'product + tag': [[120, 80, 280, 280], [304, 80, 344, 120]],
  'U cut by frame': [[80, 160, 140, 400], [260, 160, 320, 400]],
  'cap + label': [[168, 40, 232, 80], [160, 200, 240, 300]],
  'three blobs': [[20, 150, 100, 250], [160, 150, 240, 250], [300, 150, 380, 250]],
  'single block': [[120, 80, 280, 280]],
};

const stepWhere = (where: unknown) => ({
  id: 's1', say: 'Brighten', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where }, status: 'decided',
}) as unknown as RecordedStepV1;
const automationOf = (where: unknown, name: string): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'a-' + name, name, createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [stepWhere(where)] });
function storageWith(rows: readonly RecordedAutomationV1[]) {
  const map = new Map([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows)]]);
  return { getItem: (key: string) => map.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn() };
}
const AUTOMATIONS = [
  automationOf({ role: 'subject' }, 'Plain'),
  automationOf({ role: 'subject', selection: 'one' }, 'One'),
  automationOf({ role: 'backdrop' }, 'Backdrop'),
];

async function rowsFor(name: string, rects: readonly Rect[]): Promise<unknown[]> {
  const subject = fill(rects);
  const atlas = atlasOf({ subject, backdrop: subject.map((v) => 255 - v) });
  const context = buildRecordedStepContextV1(document, null, atlas);
  const rows: unknown[] = [name, context];
  for (const selected of [[rects[0]!], rects]) {
    const withSelection = buildRecordedStepContextV1(document, selectionOf(selected), atlas);
    rows.push(withSelection, generalizeSelectionV1(withSelection.selection, withSelection));
    const step = stepWhere({ role: 'subject' });
    rows.push(await packRecordedCompileRequestV1([step], new Map([[1, withSelection]]), { steer: 'Brighten the product' }));
  }
  rows.push(generalizeSelectionV1(null, context));
  for (const side of [S, Math.round(S * 1.25)]) rows.push(ruleCanvasFrameV1({ width: side, height: side, anchor: 'center' }, context));
  const photo = { sourceSha256: 'd'.repeat(64), atlas, context };
  for (const automation of AUTOMATIONS) {
    const programs = recordedRoleProgramsNamedV1(automation.name, storageWith([automation])).map((r) => r.program);
    rows.push(programs, programs.map((program) => compileRoleProgramToLayerProgram(program, { sourceSha256: photo.sourceSha256, atlas, tier: 'browser-only' })),
      planRecordedReplayV1(compileRecordedForReplayV1(automation), photo));
  }
  return rows;
}

// sha256 of the rows below, computed with roleProgram.ts, recordedStepContext.ts and recordedCompile.ts at eb8ee6ca50.
const MAIN_BEFORE_HOLDIF = '86e8ed173fa328da593ff6ac6e859a5f0747f5bf60d59834b6443f4a052b7c6b';
describe('automations without hold-if read as on main before rec-holdif', () => {
  it('context, generalize, packet and compile are JSON-identical on single-part multi-blob subjects', async () => {
    const digests: Record<string, string> = {};
    const all: unknown[] = [];
    for (const [name, rects] of Object.entries(PHOTOS)) {
      const rows = await rowsFor(name, rects);
      const text = JSON.stringify(rows);
      digests[name] = createHash('sha256').update(text).digest('hex').slice(0, 12);
      all.push(text);
    }
    // The subject role still counts parts: one part is one instance, however many blobs it holds.
    const sample = buildRecordedStepContextV1(document, null, atlasOf({ subject: fill(PHOTOS['two equal blobs']!) }));
    expect(sample.roles.find((r) => r.role === 'subject')?.instances).toBe(1);
    const digest = createHash('sha256').update(all.join('\n')).digest('hex');
    if (digest !== MAIN_BEFORE_HOLDIF) console.log('MAIN-EQUIV', digest, JSON.stringify(digests));
    expect(digest).toBe(MAIN_BEFORE_HOLDIF);
  });
});
