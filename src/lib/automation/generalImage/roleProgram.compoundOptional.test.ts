import { describe, expect, it } from 'vitest';
import { sha256Text } from '@/lib/automation/core/digest';
import type { PartAtlas } from './layerProgramTypes';
import { buildCatalogueFramingRoleProgram, compileRoleProgramToLayerProgram } from './roleProgram';
import type { RoleLayer, RoleProgram } from './roleProgramTypes';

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

const SHA = 'c'.repeat(64);
const stock = buildCatalogueFramingRoleProgram({ name: 'Shop square', width: 1000, height: 1000, margin: 0.08, removeCornerMarks: true });
const cleanup = stock.pre[0]!;
const withCleanup = (layer: RoleLayer): RoleProgram => ({ ...stock, pre: [layer, ...stock.pre.slice(1)] });
const clean = ['subject', 'backdrop'];
const marked = [...clean, 'corner-marks', 'corner-mark-bottom-right'];
const twoMarks = [...marked, 'corner-mark-top-left'];

describe('strict optional clean-up layers', () => {
  it('treats the stock union as a clean no-op when every mark role is absent', () => {
    const compiled = compileRoleProgramToLayerProgram(stock, { sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(clean), strictRoleBinding: true });
    expect(compiled.skippedOptionalLayerIds).toContain('remove-corner-marks');
    expect(compiled.absentOptionalLayerIds).toContain('remove-corner-marks');
    expect(compiled.incompatibleParameters ?? []).not.toContain('corner-marks');
    expect(compiled.incompatibleParameters ?? []).not.toContain('learned-brand-marks');
    expect(compiled.program.pre.map(layer => layer.id)).not.toContain('remove-corner-marks');
  });

  it('binds the union when one branch binds, without reporting the absent branch', () => {
    const compiled = compileRoleProgramToLayerProgram(stock, { sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(marked), strictRoleBinding: true });
    expect(compiled.program.pre[0]).toMatchObject({ id: 'remove-corner-marks' });
    expect(compiled.incompatibleParameters ?? []).not.toContain('learned-brand-marks');
    expect(compiled.absentOptionalLayerIds).toBeUndefined();
  });

  it('keeps ambiguous roles, required layers and explicit parts as holds', () => {
    const ambiguous = compileRoleProgramToLayerProgram(withCleanup({ ...cleanup,
      where: { union: [{ role: 'corner-marks', selection: 'one' }, { role: 'learned-brand-marks' }] } }),
    { sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(twoMarks), strictRoleBinding: true });
    expect(ambiguous.ambiguousRoles).toContain('corner-marks');
    expect(ambiguous.absentOptionalLayerIds).toBeUndefined();
    const required = compileRoleProgramToLayerProgram(withCleanup({ ...cleanup, optional: false }),
      { sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(clean), strictRoleBinding: true });
    expect(required.missingRequiredRoles).toEqual(expect.arrayContaining(['corner-marks', 'learned-brand-marks']));
    expect(required.incompatibleParameters).toEqual(expect.arrayContaining(['corner-marks', 'learned-brand-marks']));
    expect(required.absentOptionalLayerIds).toBeUndefined();
    const part = compileRoleProgramToLayerProgram(withCleanup({ ...cleanup, where: { part: 'corner-mark-top-left' } }),
      { sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(clean), strictRoleBinding: true });
    expect(part.incompatibleParameters).toContain('corner-mark-top-left');
    expect(part.absentOptionalLayerIds).toBeUndefined();
  });

  it('leaves non-strict compiles byte-identical to main', async () => {
    const programs = [stock, withCleanup({ ...cleanup, optional: false }),
      withCleanup({ ...cleanup, where: { union: [{ role: 'corner-marks', selection: 'one' }, { role: 'learned-brand-marks' }] } })];
    const results = programs.flatMap(program => [clean, marked, twoMarks].map(parts =>
      compileRoleProgramToLayerProgram(program, { sourceSha256: SHA, tier: 'browser-only', atlas: mockAtlas(parts) })));
    expect(results.some(result => 'absentOptionalLayerIds' in result)).toBe(false);
    // Recorded on main at 8b14e4dd72ac with the same inputs.
    expect(await sha256Text(JSON.stringify(results), { domain: 'tl4-compoundoptional' })).toBe('0306b019d14b3fa7a0c08d5089c4bde361293f10a5326448b3eac0f0a421d8d8');
  });
});
