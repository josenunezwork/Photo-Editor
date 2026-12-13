import { describe, expect, it } from 'vitest';
import { createFallbackCataloguePorts, runRoleProgramPhoto } from './catalogueLayerRunner';
import type { Raster } from './layerProgramTypes';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { RoleLayer, RoleMatteExpr, RoleProgram } from './roleProgramTypes';
import { recordedBatchRouteV1, toProjectRoleMethodProgram } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

const SIZE = 100;
const framing = buildCatalogueFramingRoleProgram({ name: 'Box', width: 300, height: 300, margin: 0.08, removeCornerMarks: false });
const layer = (where: RoleMatteExpr, protect?: RoleMatteExpr): RoleLayer => ({ id: 'darken-box', kind: 'adjust', intent: 'Darken a fixed place.', where,
  ...(protect ? { protect } : {}), node: { type: 'exposure', params: { exposure: -1, blackLevel: 0 } } });
const program = (where: RoleMatteExpr, protect?: RoleMatteExpr): RoleProgram => ({ ...framing, reframe: null, pre: [layer(where, protect)], post: [] });
function photo(): Raster { return { width: SIZE, height: SIZE, data: new Uint8Array(SIZE * SIZE * 4).fill(200) }; }
function subject(): Uint8Array {
  const m = new Uint8Array(SIZE * SIZE);
  for (let y = 30; y < 70; y++) m.fill(255, y * SIZE + 30, y * SIZE + 70);
  return m;
}
async function run(template: RoleProgram) {
  const source = photo();
  const result = await runRoleProgramPhoto({ photoId: 'p', source, subjectMask: subject(), template,
    ports: createFallbackCataloguePorts(), strictProjectMethod: true, personMask: null });
  const changed = (x: number, y: number) => result.raster.data[(y * SIZE + x) * 4] !== source.data[(y * SIZE + x) * 4];
  let count = 0;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (changed(x, y)) count++;
  return { result, changed, count };
}

describe('fable review: rec-rectmask', () => {
  it('F1 a fixed place on the product runs in a project batch (the route the recorded automation now takes)', async () => {
    const automation = { schema: 'recorded-automation-v1', id: 'a', name: 'Darken', createdAt: '2026-12-12T00:00:00.000Z',
      steer: { text: '', history: [] }, constraints: [], steps: [{ id: 'darken', say: 'Darken', from: { historyIndex: 1, producer: 'operator-add-adjustment' },
        kind: 'role-layer', literal: layer({ role: 'subject' }), binding: { kind: 'relative-box', of: { role: 'subject' }, x0: 0, y0: 0, x1: 0.5, y1: 0.5 },
        status: 'decided' }] } as unknown as RecordedAutomationV1;
    const compiled = compileRecordedV1(automation);
    expect(recordedBatchRouteV1(compiled)).toBe('role-method');
    const template = toProjectRoleMethodProgram(compiled)!;
    const { changed, count } = await run(template);
    expect(changed(35, 35)).toBe(true);
    expect(changed(60, 60)).toBe(false);
    expect(count).toBe(20 * 20);
  });

  it('F2 a protect box on a grounded product is kept out of the edit', async () => {
    const { changed } = await run(program({ box: { x0: 0, y0: 0, x1: 1, y1: 1 } },
      { box: { x0: 0, y0: 0, x1: 1, y1: 1 }, of: { role: 'subject' } }));
    expect(changed(50, 50)).toBe(false);
  });

  it('F3 a required fixed place that falls off the canvas holds the photo instead of passing it unedited', async () => {
    const { result, count } = await run(program({ box: { x0: 1, y0: 0, x1: 1.5, y1: 1 } }));
    expect(count).toBe(0);
    expect(result.verdict.doubts.some(d => d.gating)).toBe(true);
  });
});
