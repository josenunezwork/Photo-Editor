import { describe, expect, it } from 'vitest';
import { sha256Text } from '@/lib/automation/core/digest';
import { createFallbackCataloguePorts, runRoleProgramPhoto } from './catalogueLayerRunner';
import type { PartAtlas, Raster } from './layerProgramTypes';
import { buildCatalogueFramingRoleProgram, compileRoleProgramToLayerProgram } from './roleProgram';
import type { RoleLayer, RoleMatteExpr, RoleProgram } from './roleProgramTypes';

function mockAtlas(parts: readonly string[]): PartAtlas {
  const set = new Set(parts);
  return {
    workingSize: { width: 100, height: 100 },
    nativeSize: { width: 100, height: 100 },
    getMask: ref => ('part' in ref && set.has(ref.part) ? new Uint8Array(100 * 100) : null),
    isReliable: ref => 'part' in ref && set.has(ref.part),
    listPicks: () => [],
    listParts: () => [...set],
  };
}

const SHA = 'd'.repeat(64);
const framing = buildCatalogueFramingRoleProgram({ name: 'Square', width: 300, height: 300, margin: 0.08, removeCornerMarks: false });
const backdropMinusMarks: RoleMatteExpr = { minus: [{ role: 'backdrop' }, { role: 'corner-marks', selection: 'all' }] };
const layer = (where: RoleMatteExpr, optional = false): RoleLayer => ({ id: 'brighten-backdrop', kind: 'adjust',
  intent: 'Brighten the backdrop, not the marks.', where, ...(optional ? { optional: true } : {}),
  node: { type: 'exposure', params: { exposure: 0.2, blackLevel: 0 } } });
const program = (where: RoleMatteExpr, optional = false): RoleProgram => ({ ...framing, reframe: null, pre: [layer(where, optional)], post: [] });
const clean = ['subject', 'backdrop'];
const marked = [...clean, 'corner-marks', 'corner-mark-bottom-right'];
const compile = (where: RoleMatteExpr, parts: readonly string[], opts: { optional?: boolean; strict?: boolean } = {}) =>
  compileRoleProgramToLayerProgram(program(where, opts.optional), { sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(parts),
    ...(opts.strict === false ? {} : { strictRoleBinding: true as const }) });

describe('strict required layer with an absent subtrahend', () => {
  it('binds to the minuend alone and reports nothing incompatible', () => {
    const compiled = compile(backdropMinusMarks, clean);
    expect(compiled.incompatibleParameters ?? []).toEqual([]);
    expect(compiled.missingRequiredRoles).toEqual([]);
    expect(compiled.program.pre).toHaveLength(1);
    expect(compiled.program.pre[0]!.where).toEqual({ part: 'backdrop' });
  });

  it('still subtracts a mark that is present', () => {
    const compiled = compile(backdropMinusMarks, marked);
    expect(compiled.incompatibleParameters ?? []).toEqual([]);
    expect(compiled.program.pre[0]!.where).toEqual({ minus: [{ part: 'backdrop' }, { part: 'corner-marks' }] });
  });

  it('keeps an absent minuend as a hold', () => {
    const compiled = compile({ minus: [{ role: 'corner-marks', selection: 'all' }, { role: 'subject' }] }, clean);
    expect(compiled.incompatibleParameters).toContain('corner-marks');
    expect(compiled.missingRequiredRoles).toContain('corner-marks');
    expect(compiled.program.pre).toHaveLength(0);
  });

  it('keeps an absent role outside subtrahend position as a hold', () => {
    const united = compile({ union: [{ role: 'backdrop' }, { role: 'corner-marks', selection: 'all' }] }, clean);
    expect(united.incompatibleParameters).toContain('corner-marks');
    const intersected = compile({ intersect: [{ role: 'backdrop' }, { role: 'corner-marks', selection: 'all' }] }, clean);
    expect(intersected.incompatibleParameters).toContain('corner-marks');
  });

  it('treats a minus one level down inside a union or intersect the same way', () => {
    const united = compile({ union: [{ role: 'subject' }, backdropMinusMarks] }, clean);
    expect(united.incompatibleParameters ?? []).toEqual([]);
    expect(united.program.pre[0]!.where).toEqual({ union: [{ part: 'subject' }, { part: 'backdrop' }] });
    const intersected = compile({ intersect: [{ role: 'subject' }, backdropMinusMarks] }, clean);
    expect(intersected.incompatibleParameters ?? []).toEqual([]);
    expect(intersected.program.pre[0]!.where).toEqual({ intersect: [{ part: 'subject' }, { part: 'backdrop' }] });
    // A compound subtrahend: every absence inside it only shrinks what is subtracted.
    const compound = compile({ minus: [{ role: 'backdrop' }, { union: [{ role: 'corner-marks', selection: 'all' }, { role: 'learned-brand-marks' }] }] }, clean);
    expect(compound.incompatibleParameters ?? []).toEqual([]);
    expect(compound.program.pre[0]!.where).toEqual({ part: 'backdrop' });
  });

  it('keeps an explicit missing part in subtrahend position as a hold', () => {
    const compiled = compile({ minus: [{ role: 'backdrop' }, { part: 'corner-mark-top-left' }] }, clean);
    expect(compiled.incompatibleParameters).toContain('corner-mark-top-left');
  });

  it('leaves optional and non-strict compiles byte-identical to main', async () => {
    const shapes: RoleMatteExpr[] = [backdropMinusMarks, { minus: [{ role: 'corner-marks', selection: 'all' }, { role: 'subject' }] },
      { union: [{ role: 'subject' }, backdropMinusMarks] }, { union: [{ role: 'backdrop' }, { role: 'corner-marks', selection: 'all' }] }];
    const results = shapes.flatMap(where => [clean, marked].flatMap(parts => [
      compile(where, parts, { optional: true }), compile(where, parts, { strict: false }), compile(where, parts, { optional: true, strict: false })]));
    // Recorded on main at 0a2f26d2aa64 with the same inputs.
    expect(await sha256Text(JSON.stringify(results), { domain: 'tl6-minusabsent' })).toBe('1e57ce79615322d53e7a94844da599fdfd59e2f4fbe235f77a002477f80817be');
  });
});

function photo(width: number, height: number, withMark: boolean): Readonly<{ source: Raster; subjectMask: Uint8Array }> {
  const data = new Uint8Array(width * height * 4).fill(235);
  const subjectMask = new Uint8Array(width * height);
  for (let y = Math.round(height * 0.2); y < Math.round(height * 0.8); y++) {
    for (let x = Math.round(width * 0.25); x < Math.round(width * 0.7); x++) {
      subjectMask[y * width + x] = 255;
      data.set([80, 104, 150, 255], (y * width + x) * 4);
    }
  }
  if (withMark) {
    for (let y = Math.round(height * 0.88); y < Math.round(height * 0.96); y++) {
      for (let x = Math.round(width * 0.78); x < Math.round(width * 0.96); x++) data.set([20, 40, 120, 255], (y * width + x) * 4);
    }
  }
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { source: { width, height, data }, subjectMask };
}

describe('strict project run of backdrop minus corner marks', () => {
  const run = (withMark: boolean) => runRoleProgramPhoto({ photoId: withMark ? 'marked' : 'clean', ...photo(240, 220, withMark),
    template: program(backdropMinusMarks), ports: createFallbackCataloguePorts(), strictProjectMethod: true, personMask: null });

  it('runs a photo with no mark on the backdrop matte', async () => {
    const result = await run(false);
    const holds = result.verdict.doubts.filter(doubt => doubt.gating).map(doubt => doubt.note);
    console.log(`minus-absent clean ${result.verdict.state} ${result.outputSha256} holds=${JSON.stringify(holds)}`);
    expect(holds).toEqual([]);
    expect(result.verdict.state).toBe('clean');
  });

  it('subtracts a present mark byte-identically to main', async () => {
    const result = await run(true);
    const record = `${result.outputSha256}:${result.verdict.state}`;
    console.log(`minus-absent marked ${record}`);
    // Recorded on main at 0a2f26d2aa64.
    expect(record).toBe('4ffaa92658fdc37bea935078650e654d93409c46990411eacce47a168fbd4533:clean');
  });
});
