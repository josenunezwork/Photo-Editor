import { describe, expect, it } from 'vitest';
import { createFallbackCataloguePorts, runRoleProgramPhoto } from './catalogueLayerRunner';
import type { NormRect, PartAtlas, Raster } from './layerProgramTypes';
import { projectRoleProgram } from './projectMethodSynthesis';
import { buildCatalogueFramingRoleProgram, compileRoleProgramToLayerProgram, parseRoleProgram } from './roleProgram';
import type { RoleLayer, RoleMatteExpr, RoleProgram } from './roleProgramTypes';

const SIZE = 100;
function atlasOf(boxes: Readonly<Record<string, NormRect>>, meta = true): PartAtlas {
  const ids = Object.keys(boxes);
  return {
    workingSize: { width: SIZE, height: SIZE },
    nativeSize: { width: SIZE, height: SIZE },
    getMask: ref => {
      if (!('part' in ref) || !boxes[ref.part]) return null;
      const box = boxes[ref.part]!;
      const mask = new Uint8Array(SIZE * SIZE);
      for (let y = box.top / 100; y < box.bottom / 100; y++) mask.fill(255, y * SIZE + box.left / 100, y * SIZE + box.right / 100);
      return mask;
    },
    isReliable: () => true,
    listPicks: () => [],
    listParts: () => ids,
    ...(meta ? { getPartMeta: ref => 'part' in ref && boxes[ref.part] ? { id: ref.part, kind: 'product', label: ref.part, box: boxes[ref.part]!,
      coverage: 0.1, dominantRgb: [0, 0, 0] as const, reliable: true } : null } : {}),
  };
}

const framing = buildCatalogueFramingRoleProgram({ name: 'Box', width: 300, height: 300, margin: 0.08, removeCornerMarks: false });
const layer = (where: RoleMatteExpr): RoleLayer => ({ id: 'darken-box', kind: 'adjust', intent: 'Darken a fixed place.', where,
  node: { type: 'exposure', params: { exposure: -1, blackLevel: 0 } } });
const program = (where: RoleMatteExpr): RoleProgram => ({ ...framing, reframe: null, pre: [layer(where)], post: [] });
const canvasBox: RoleMatteExpr = { box: { x0: 0.1, y0: 0.2, x1: 0.5, y1: 0.6 } };
const SUBJECT: NormRect = { left: 2000, top: 2000, right: 6000, bottom: 8000 };

describe('RoleMatteExpr box leaf', () => {
  it('parses in a layer where and survives a JSON round trip', () => {
    const parsed = parseRoleProgram(JSON.parse(JSON.stringify(program(canvasBox))));
    expect(parsed?.pre[0]?.where).toEqual(canvasBox);
    const relative = parseRoleProgram(program({ box: { x0: 0.5, y0: -0.25, x1: 1.5, y1: 0.5 }, of: { role: 'subject' } }));
    expect(relative?.pre[0]?.where).toEqual({ box: { x0: 0.5, y0: -0.25, x1: 1.5, y1: 0.5 }, of: { role: 'subject' } });
  });

  it('rejects empty, out-of-range, non-finite or extra-keyed boxes, and a box as a frame subject', () => {
    for (const box of [{ x0: 0.5, y0: 0.1, x1: 0.5, y1: 0.9 }, { x0: -0.6, y0: 0, x1: 1, y1: 1 }, { x0: 0, y0: 0, x1: 1.6, y1: 1 },
      { x0: 0, y0: 0, x1: Number.NaN, y1: 1 }, { x0: 0, y0: 0, x1: 1, y1: 1, z: 1 }]) {
      expect(parseRoleProgram(program({ box } as unknown as RoleMatteExpr))).toBeNull();
    }
    expect(parseRoleProgram(program({ box: { x0: 0, y0: 0, x1: 1, y1: 1 }, extra: 1 } as unknown as RoleMatteExpr))).toBeNull();
    const framed = buildCatalogueFramingRoleProgram({ name: 'F', width: 300, height: 300, margin: 0.08, removeCornerMarks: false });
    const subjectBox = { ...framed, reframe: { ...framed.reframe!, subject: canvasBox } };
    expect(parseRoleProgram(JSON.parse(JSON.stringify(subjectBox)))).toBeNull();
  });

  it('compiles a canvas box to a hard rect on the 0..10000 grid', () => {
    const compiled = compileRoleProgramToLayerProgram(program(canvasBox), { sourceSha256: 'a'.repeat(64), tier: 'browser-only',
      atlas: atlasOf({ subject: SUBJECT }), strictRoleBinding: true });
    expect(compiled.missingRequiredRoles).toEqual([]);
    expect(compiled.program.pre[0]?.where).toEqual({ rect: { left: 1000, top: 2000, right: 5000, bottom: 6000 } });
  });

  it('compiles a box of the subject from its grounded box, clamped to the canvas', () => {
    const where: RoleMatteExpr = { box: { x0: 0.5, y0: -0.25, x1: 1.5, y1: 0.5 }, of: { role: 'subject' } };
    const compiled = compileRoleProgramToLayerProgram(program(where), { sourceSha256: 'a'.repeat(64), tier: 'browser-only',
      atlas: atlasOf({ subject: SUBJECT }), strictRoleBinding: true });
    expect(compiled.program.pre[0]?.where).toEqual({ rect: { left: 4000, top: 500, right: 8000, bottom: 5000 } });
    const missing = compileRoleProgramToLayerProgram(program(where), { sourceSha256: 'a'.repeat(64), tier: 'browser-only',
      atlas: atlasOf({ backdrop: SUBJECT }), strictRoleBinding: true });
    expect(missing.program.pre).toHaveLength(0);
    expect(missing.missingRequiredRoles).toContain('subject');
    const noMeta = compileRoleProgramToLayerProgram(program(where), { sourceSha256: 'a'.repeat(64), tier: 'browser-only',
      atlas: atlasOf({ subject: SUBJECT }, false), strictRoleBinding: true });
    // Without a meta box the place is measured from the part's mask bounds (the catalogue atlas has no meta).
    expect(noMeta.program.pre).toHaveLength(1);
    expect(noMeta.boxHolds).toBeUndefined();
  });

  it('is accepted as a project role method', () => {
    expect(projectRoleProgram(program(canvasBox))?.pre[0]?.where).toEqual(canvasBox);
  });
});

function photo(): Raster {
  const data = new Uint8Array(SIZE * SIZE * 4).fill(200);
  return { width: SIZE, height: SIZE, data };
}

describe('a project run of a box layer', () => {
  it('writes only inside the box', async () => {
    const source = photo();
    const subjectMask = new Uint8Array(SIZE * SIZE);
    for (let y = 30; y < 70; y++) subjectMask.fill(255, y * SIZE + 30, y * SIZE + 70);
    const result = await runRoleProgramPhoto({ photoId: 'box', source, subjectMask, template: program(canvasBox),
      ports: createFallbackCataloguePorts(), strictProjectMethod: true, personMask: null });
    const out = result.raster;
    let inside = 0, outside = 0;
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const changed = out.data[i] !== source.data[i] || out.data[i + 1] !== source.data[i + 1] || out.data[i + 2] !== source.data[i + 2];
      const inBox = x >= 10 && x < 50 && y >= 20 && y < 60;
      if (changed && inBox) inside++;
      if (changed && !inBox) outside++;
    }
    console.log(`box-run inside=${inside} outside=${outside} state=${result.verdict.state}`);
    expect(outside).toBe(0);
    expect(inside).toBe(40 * 40);
  });
});
