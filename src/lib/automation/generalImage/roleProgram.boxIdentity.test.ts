import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PartAtlas } from './layerProgramTypes';
import { projectRoleProgram } from './projectMethodSynthesis';
import { buildCatalogueFramingRoleProgram, compileRoleProgramToLayerProgram, parseRoleProgram } from './roleProgram';
import { extractGoalShapeFromRoleProgram } from './roleProgramMemory';
import type { RoleProgram } from './roleProgramTypes';

// Saved role methods without a box leaf must stay byte-identical: the digests below were taken on main
// before the box leaf existed (rec-rectmask).

function atlas(): PartAtlas {
  const size = 64;
  const ids = ['subject', 'backdrop', 'corner-marks', 'corner-mark-top-left'];
  const masks = new Map(ids.map((id, index) => {
    const mask = new Uint8Array(size * size);
    for (let y = 8 * index; y < 8 * index + 16; y++) mask.fill(255, y * size + 4 * index, y * size + 4 * index + 20);
    return [id, mask] as const;
  }));
  return {
    workingSize: { width: size, height: size },
    nativeSize: { width: size, height: size },
    getMask: ref => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true,
    listPicks: () => [],
    listParts: () => ids,
  };
}

const framing = buildCatalogueFramingRoleProgram({ name: 'Square', width: 300, height: 300, margin: 0.08, removeCornerMarks: true });
const layered: RoleProgram = {
  ...framing,
  pre: [
    { id: 'a', kind: 'adjust', intent: 'Brighten backdrop', where: { minus: [{ role: 'backdrop' }, { role: 'corner-marks', selection: 'all' }] },
      node: { type: 'exposure', params: { exposure: 0.2, blackLevel: 0 } } },
    { id: 'b', kind: 'adjust', intent: 'Edge', where: { ring: { role: 'subject' }, px: 3 }, protect: { not: { role: 'backdrop' } },
      node: { type: 'brightness-contrast', params: { brightness: 0.1 } } },
  ],
};

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

describe('role programs without a box stay byte-identical', () => {
  it.each([['framing', framing], ['layered', layered]] as const)('%s round-trips and compiles unchanged', (name, program) => {
    const parsed = parseRoleProgram(JSON.parse(JSON.stringify(program)));
    expect(JSON.stringify(parseRoleProgram(parsed))).toBe(JSON.stringify(parsed));
    expect(JSON.stringify(projectRoleProgram(program))).toBe(JSON.stringify(parseRoleProgram(program, { bindRememberedGeometry: true })));
    const compiled = compileRoleProgramToLayerProgram(program, { sourceSha256: 'e'.repeat(64), tier: 'browser-only', atlas: atlas() });
    const digests = { parsed: sha(parsed), compiled: sha(compiled), goal: sha(extractGoalShapeFromRoleProgram(program)) };
    expect(digests).toEqual(EXPECTED[name]);
  });
});

const EXPECTED: Record<'framing' | 'layered', Record<string, string>> = {
  framing: { parsed: '823875a8fc516572', compiled: '26985602d33d0311', goal: 'f883f46e9e4c2a5f' },
  layered: { parsed: '68bce8ef3683751b', compiled: '8fc2462d195a143c', goal: '784c36eb5d19ec5e' },
};
