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

const SHA = 'e'.repeat(64);
const framing = buildCatalogueFramingRoleProgram({ name: 'Square', width: 300, height: 300, margin: 0.08, removeCornerMarks: false });
// The shape from the audit: protect the marks and any person while brightening the backdrop.
const marksAndPerson: RoleMatteExpr = { union: [{ role: 'corner-marks', selection: 'all' }, { role: 'person' }] };
const layer = (where: RoleMatteExpr, protect: RoleMatteExpr | undefined, optional = false): RoleLayer => ({ id: 'brighten-backdrop',
  kind: 'adjust', intent: 'Brighten the backdrop, keep the marks.', where, ...(protect ? { protect } : {}),
  ...(optional ? { optional: true } : {}), node: { type: 'exposure', params: { exposure: 0.2, blackLevel: 0 } } });
const program = (protect: RoleMatteExpr | undefined, opts: { where?: RoleMatteExpr; optional?: boolean } = {}): RoleProgram =>
  ({ ...framing, reframe: null, pre: [layer(opts.where ?? { role: 'backdrop' }, protect, opts.optional)], post: [] });
const clean = ['subject', 'backdrop'];
const withPerson = [...clean, 'person'];
const marked = [...clean, 'corner-marks', 'corner-mark-bottom-right'];
const twoMarks = [...clean, 'corner-mark-top-left', 'corner-mark-bottom-right'];
const compile = (protect: RoleMatteExpr | undefined, parts: readonly string[],
  opts: { where?: RoleMatteExpr; optional?: boolean; strict?: boolean } = {}) =>
  compileRoleProgramToLayerProgram(program(protect, opts), { sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(parts),
    ...(opts.strict === false ? {} : { strictRoleBinding: true as const }) });

describe('strict layer with an absent role in protect', () => {
  it('binds with nothing to protect there and reports nothing incompatible', () => {
    const compiled = compile(marksAndPerson, clean);
    expect(compiled.incompatibleParameters ?? []).toEqual([]);
    expect(compiled.missingRequiredRoles).toEqual([]);
    expect(compiled.program.pre).toHaveLength(1);
    expect(compiled.program.pre[0]!.where).toEqual({ part: 'backdrop' });
    // The absent mark contributes nothing; the person role (always bound to the fail-closed query) still protects.
    expect(compiled.program.pre[0]!.protect).toEqual({ union: [{ part: 'person' }, { part: 'person' }] });
    // A protect naming only the absent mark is exactly the protection of a layer with no `protect`.
    const marksOnly = compile({ role: 'corner-marks', selection: 'all' }, clean);
    expect(marksOnly.incompatibleParameters ?? []).toEqual([]);
    expect(marksOnly.program.pre[0]!.protect).toEqual(compile(undefined, clean).program.pre[0]!.protect);
    expect(marksOnly.program.pre[0]!.protect).toEqual({ part: 'person' });
  });

  it('protects a present mark exactly as before', () => {
    const compiled = compile(marksAndPerson, marked);
    expect(compiled.incompatibleParameters ?? []).toEqual([]);
    expect(compiled.program.pre[0]!.protect).toEqual({ union: [{ union: [{ part: 'corner-marks' }, { part: 'person' }] }, { part: 'person' }] });
  });

  it('keeps an absent where role as a hold', () => {
    const compiled = compile(marksAndPerson, clean, { where: { role: 'corner-marks', selection: 'all' } });
    expect(compiled.incompatibleParameters).toContain('corner-marks');
    expect(compiled.missingRequiredRoles).toContain('corner-marks');
    expect(compiled.program.pre).toHaveLength(0);
  });

  it('keeps an explicit missing part in protect as a hold', () => {
    const compiled = compile({ union: [{ part: 'corner-mark-top-left' }, { role: 'person' }] }, clean);
    expect(compiled.incompatibleParameters).toContain('corner-mark-top-left');
  });

  it('keeps an ambiguous selection in protect as a hold', () => {
    const compiled = compile({ role: 'corner-marks', selection: 'one' }, twoMarks);
    expect(compiled.ambiguousRoles).toContain('corner-marks');
  });

  it('holds an absent role under a complement, whose absence would mean protecting everything', () => {
    const negated = compile({ not: { role: 'corner-marks', selection: 'all' } }, clean);
    expect(negated.incompatibleParameters).toContain('corner-marks');
    const nested = compile({ union: [{ role: 'subject' }, { minus: [{ role: 'backdrop' }, { not: { role: 'learned-brand-marks' } }] }] }, clean);
    expect(nested.incompatibleParameters).toContain('learned-brand-marks');
  });

  it('holds an absent role under a complement in a where subtrahend too', () => {
    const compiled = compile(undefined, clean, { where: { minus: [{ role: 'backdrop' }, { not: { role: 'corner-marks', selection: 'all' } }] } });
    expect(compiled.incompatibleParameters).toContain('corner-marks');
  });

  it('leaves non-strict and optional compiles byte-identical to main', async () => {
    const shapes: (RoleMatteExpr | undefined)[] = [marksAndPerson, undefined, { not: { role: 'corner-marks', selection: 'all' } },
      { union: [{ part: 'corner-mark-top-left' }, { role: 'person' }] }, { minus: [{ role: 'subject' }, { role: 'learned-brand-marks' }] }];
    const results = shapes.flatMap(protect => [clean, withPerson, marked].flatMap(parts => [
      compile(protect, parts, { strict: false }), compile(protect, parts, { optional: true, strict: false }),
      compile(protect, parts, { optional: true, where: { role: 'corner-marks', selection: 'all' } })]));
    // Recorded on main at 532862bfb6c2 with the same inputs.
    expect(await sha256Text(JSON.stringify(results), { domain: 'tl7-protectabsent' })).toBe('d3a7d01e1d4e00fcb1d62e48d4dbb8d2e03ef9b63100cd38148d84bc0fec9eaf');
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

describe('strict project run of a layer protecting corner marks and people', () => {
  const run = (withMark: boolean) => runRoleProgramPhoto({ photoId: withMark ? 'marked' : 'clean', ...photo(240, 220, withMark),
    template: program(marksAndPerson), ports: createFallbackCataloguePorts(), strictProjectMethod: true, personMask: null });

  it('runs a mark-free photo with the backdrop matte and an empty protect', async () => {
    const result = await run(false);
    const holds = result.verdict.doubts.filter(doubt => doubt.gating).map(doubt => doubt.note);
    console.log(`protect-absent clean ${result.verdict.state} ${result.outputSha256} holds=${JSON.stringify(holds)}`);
    expect(holds).toEqual([]);
    expect(result.verdict.state).toBe('clean');
  });

  it('protects a present mark byte-identically to main', async () => {
    const result = await run(true);
    const record = `${result.outputSha256}:${result.verdict.state}`;
    console.log(`protect-absent marked ${record}`);
    // Recorded on main at 532862bfb6c2.
    expect(record).toBe('4ffaa92658fdc37bea935078650e654d93409c46990411eacce47a168fbd4533:clean');
  });
});
