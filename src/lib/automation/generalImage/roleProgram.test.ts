import { describe, expect, it } from 'vitest';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { LayerProgramWireScene } from './layerProgramContract';
import type { LayerProgram, PartAtlas, PartQuery } from './layerProgramTypes';
import {
  assertReadOnlyMethodV1ToV5,
  buildCatalogueFramingRoleProgram,
  compileMethodV6ToRoleProgram,
  compileRoleProgramToLayerProgram,
  digestRoleProgram,
  generalizeLayerProgramToRoleProgram,
  isLegacyReadOnlyMethodSchema,
  parseRoleProgram,
} from './roleProgram';
import { ROLE_PROGRAM_SCHEMA } from './roleProgramTypes';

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

const SHA_A = 'a'.repeat(64);

describe('roleProgram contract and compiler', () => {
  it('admits source-relative dimensions only in remembered geometry', () => {
    const base = buildCatalogueFramingRoleProgram({ name: 'Square', width: 1000, height: 1000, margin: 0.08 });
    expect(parseRoleProgram({ ...base, reframe: { ...base.reframe, width: 0, height: 0 } })).toBeNull();
  });

  it('round-trips a valid RoleProgram and rejects generative sources or unknown keys', async () => {
    const program = buildCatalogueFramingRoleProgram({
      name: 'Studio square',
      width: 1000,
      height: 1000,
      margin: 0.08,
    });
    const parsed = parseRoleProgram(program);
    expect(parsed).toEqual(program);
    expect(await digestRoleProgram(parsed!)).toMatch(/^[a-f0-9]{64}$/);

    // Unknown top-level key fails closed.
    expect(parseRoleProgram({ ...program, unexpected: true })).toBeNull();

    // Paid/generative sources are forbidden in device-local role templates.
    const withGen = {
      ...program,
      pre: [
        {
          id: 'gen-1',
          kind: 'patch',
          intent: 'Never allowed locally.',
          where: { role: 'backdrop' },
          source: { generative: { prompt: 'paint a sunset', refs: [] } },
          detail: 'none',
        },
      ],
    };
    expect(parseRoleProgram(withGen)).toBeNull();
    const withToneReference = { ...withGen, pre: [{
      ...withGen.pre[0], where: { role: 'full-frame' }, source: { op: 'match-reference-look', params: {} },
    }] };
    expect(parseRoleProgram(withToneReference)).toBeNull();
  });

  it('compiles a saved general-image-method-v6 (.look.json) into a RoleProgram at 0 tokens', async () => {
    const saved = await handBuiltMethodVersion({
      name: 'Catalogue 1000',
      request: '1000 x 1000 white square with 80 px padding and corner badge removal',
      size: { width: 1000, height: 1000 },
      margin: 0.08,
      background: '#ffffff',
      shadow: 'remove',
      logos: { policy: 'remove' },
    });

    const roleProgram = compileMethodV6ToRoleProgram(saved.definition, {
      sourceMethodDigest: saved.contentDigest,
    });
    expect(roleProgram.schema).toBe(ROLE_PROGRAM_SCHEMA);
    expect(roleProgram.policies).toMatchObject({
      personProtection: 'fail-closed',
      browserFallback: 'degrade',
      logos: 'remove',
      shadow: 'remove',
    });
    expect(roleProgram.pre.map(layer => layer.id)).toEqual(['remove-corner-marks', 'normalize-backdrop']);
    expect(roleProgram.reframe).toMatchObject({
      kind: 'frame',
      width: 1000,
      height: 1000,
      square: true,
      margin: 0.08,
      padding: [255, 255, 255],
    });
    expect(parseRoleProgram(roleProgram)).toEqual(roleProgram);
  });

  it('keeps general-image-method v1-v5 strictly read-only and refuses compiling them into local role programs', () => {
    const v1Method = {
      schema: 'general-image-method-v1',
      name: 'Legacy v1 python look',
      purpose: 'Archival saved method',
      appliesWhen: 'Plain studio photos',
      excludes: 'People',
      guidance: 'Read-only archival record.',
      parameters: [],
      referenceSlots: [],
      artifact: { kind: 'python', program: 'print("ok")' },
    };
    const v2Method = {
      ...v1Method,
      schema: 'general-image-method-v2',
      artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Clean up' }] },
    };

    expect(isLegacyReadOnlyMethodSchema('general-image-method-v1')).toBe(true);
    expect(isLegacyReadOnlyMethodSchema('general-image-method-v5')).toBe(true);
    expect(isLegacyReadOnlyMethodSchema('general-image-method-v6')).toBe(false);

    const readV1 = assertReadOnlyMethodV1ToV5(v1Method);
    const readV2 = assertReadOnlyMethodV1ToV5(v2Method);
    expect(readV1.schema).toBe('general-image-method-v1');
    expect(readV2.schema).toBe('general-image-method-v2');
    expect(Object.isFrozen(readV1)).toBe(true);

    expect(() => compileMethodV6ToRoleProgram(v1Method)).toThrow(/read-only/i);
    expect(() => compileMethodV6ToRoleProgram(v2Method)).toThrow(/read-only/i);
  });

  it('binds symbolic roles to concrete LayerProgram parts at 0 tokens and enforces fail-closed person protection', () => {
    const template = buildCatalogueFramingRoleProgram({
      name: 'E15 Catalogue',
      width: 1000,
      height: 1000,
      margin: 0.08,
      removeCornerMarks: true,
    });
    const atlas = mockAtlas(['subject', 'backdrop', 'corner-mark-bottom-right', 'person']);
    const compiled = compileRoleProgramToLayerProgram(template, {
      sourceSha256: SHA_A,
      atlas,
      tier: 'paired-worker',
    });

    expect(compiled.tokensUsed).toBe(0);
    expect(compiled.providerCalls).toBe(0);
    expect(compiled.missingRequiredRoles).toEqual([]);
    expect(compiled.program.pre).toHaveLength(2);
    expect(compiled.program.queries).toContainEqual({ id: 'person', query: { kind: 'auto-people' } });

    // Every layer must include fail-closed person protection.
    for (const layer of compiled.program.pre) {
      expect(JSON.stringify(layer.protect)).toContain('"part":"person"');
    }
    expect(compiled.program.reframe).toMatchObject({
      kind: 'frame',
      width: 1000,
      height: 1000,
      margin: 0.08,
      subject: { part: 'subject' },
    });
  });

  it('degrades worker-preferred sources in browser-only tier without refusing', () => {
    const template = buildCatalogueFramingRoleProgram({
      name: 'Browser tier test',
      width: 800,
      height: 800,
      margin: 0.08,
      removeCornerMarks: false,
    });
    const workerTemplate = {
      ...template,
      pre: [
        {
          id: 'inpaint-mark',
          kind: 'patch' as const,
          intent: 'Remove mark with LaMa when worker is available.',
          where: { role: 'corner-marks' as const },
          source: { inpaint: 'lama' as const },
          detail: 'none' as const,
        },
        ...template.pre,
      ],
    };

    const compiled = compileRoleProgramToLayerProgram(workerTemplate, {
      sourceSha256: SHA_A,
      atlas: mockAtlas(['subject', 'backdrop', 'corner-marks']),
      tier: 'browser-only',
    });

    expect(compiled.tokensUsed).toBe(0);
    expect(compiled.degradations).toHaveLength(1);
    expect(compiled.degradations[0]).toMatchObject({
      layerId: 'inpaint-mark',
      requestedSourceKind: 'inpaint:lama',
      fallbackSourceKind: 'inpaint:donor',
    });
    const layer = compiled.program.pre[0];
    expect(layer?.kind === 'patch' && 'inpaint' in layer.source ? layer.source.inpaint : null).toBe('donor');
  });

  it('skips optional layers when their role is absent while reporting missing required roles', () => {
    const template = buildCatalogueFramingRoleProgram({
      name: 'Optional marks',
      width: 1000,
      height: 1000,
      margin: 0.08,
      removeCornerMarks: true,
    });
    const compiledNoMarks = compileRoleProgramToLayerProgram(template, {
      sourceSha256: SHA_A,
      atlas: mockAtlas(['subject', 'backdrop']),
      tier: 'browser-only',
    });
    expect(compiledNoMarks.skippedOptionalLayerIds).toEqual(['remove-corner-marks']);
    expect(compiledNoMarks.missingRequiredRoles).toEqual([]);
    expect(compiledNoMarks.program.pre.map(layer => layer.id)).toEqual(['normalize-backdrop']);

    const compiledNoSubject = compileRoleProgramToLayerProgram(template, {
      sourceSha256: SHA_A,
      atlas: mockAtlas(['backdrop']),
      tier: 'browser-only',
    });
    expect(compiledNoSubject.missingRequiredRoles).toContain('subject');
  });

  it('refuses a replacement with no grounded brand mark slot', () => {
    const template = buildCatalogueFramingRoleProgram({ name: 'Restamp', width: 100, height: 100, margin: 0.08 });
    const compiled = compileRoleProgramToLayerProgram({
      ...template,
      post: [{
        id: 'restamp', kind: 'patch', intent: 'Place the replacement mark.',
        where: { role: 'brand-mark-slot' }, source: { asset: 'replacement-logo', fit: 'contain' }, detail: 'none',
      }],
    }, { sourceSha256: SHA_A, atlas: mockAtlas(['subject', 'backdrop', 'whole-photo']), tier: 'browser-only' });
    expect(compiled.missingRequiredRoles).toContain('brand-mark-slot');
    expect(compiled.program.post).toEqual([]);
  });

  it('already unions distinct corner marks in layer mattes', () => {
    const template = buildCatalogueFramingRoleProgram({ name: 'Remove', width: 100, height: 100, margin: 0.08, removeCornerMarks: true });
    const corners = ['corner-mark-bottom-right', 'corner-mark-top-left'];
    const compiled = compileRoleProgramToLayerProgram(template, {
      sourceSha256: SHA_A, atlas: mockAtlas(['subject', 'backdrop', ...corners]), tier: 'browser-only',
    });
    expect(compiled.program.pre[0]?.where).toEqual({ union: corners.map(part => ({ part })) });
  });
});

describe('generalizing kept query ids', () => {
  const scene: LayerProgramWireScene = {
    native: { width: 1000, height: 1000 },
    working: { width: 512, height: 512 },
    backdrop: 'plain',
    subject: { x: 80, y: 60, width: 340, height: 390 },
    tilt: null,
    corners: [],
    logoReference: false,
    upscale: false,
    parts: [
      { pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 1562, top: 1172, right: 8203, bottom: 8789 }, reliable: true },
      { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
    ],
  };
  const near = { left: 7000, top: 7000, right: 9000, bottom: 9000 };
  const keptProgram = (query: PartQuery): LayerProgram => ({
    programId: 'lp-query-id',
    sourceSha256: SHA_A,
    intent: [{ id: 'i-1', say: 'Remove the mark.', layerId: 'l-mark' }],
    // The id spells a role word: only a lifted query may carry it into a saved recipe.
    queries: [{ id: 'logo', query }],
    pre: [{ id: 'l-mark', kind: 'patch', where: { part: 'logo' }, source: { fill: 'match-ring' }, detail: 'none' }],
    reframe: null,
    post: [],
    attempts: [],
    steerEpoch: 0,
  });
  const generalize = (query: PartQuery) =>
    generalizeLayerProgramToRoleProgram({ program: keptProgram(query), scene, goal: 'Remove the mark.' });

  // A Record over every PartQuery kind: a kind added to the union without a row here fails typecheck.
  const samples: Readonly<Record<PartQuery['kind'], Readonly<{ query: PartQuery; lifts: boolean }>>> = {
    find: { query: { kind: 'find', noun: 'logo', count: 'one' }, lifts: true },
    'mark-stroke': { query: { kind: 'mark-stroke', near }, lifts: false },
    'auto-people': { query: { kind: 'auto-people' }, lifts: true },
    'auto-hardware': { query: { kind: 'auto-hardware', inside: { pick: 1 } }, lifts: true },
    'interior-holes': { query: { kind: 'interior-holes', inside: { pick: 1 } }, lifts: true },
    'person-selection': { query: { kind: 'person-selection', regionKey: 'person-1' }, lifts: false },
    'capability-mask': { query: { kind: 'capability-mask', capabilityId: 'sky' }, lifts: true },
    'sam-points': { query: { kind: 'sam-points', foreground: [[0.8, 0.8]], background: [[0.5, 0.5]] }, lifts: false },
    'scattered-defects': { query: { kind: 'scattered-defects', surface: { pick: 1 } }, lifts: false },
    'attached-shadow': { query: { kind: 'attached-shadow', of: { pick: 1 } }, lifts: false },
    'color-region': { query: { kind: 'color-region', seed: [0.8, 0.8], near }, lifts: false },
  };

  it('never remembers clicks on one photo as the next photo\'s logo', () => {
    const remembered = generalize(samples['sam-points'].query);
    // Before every kind had a case, the patch was saved on `{ role: 'corner-marks', selection: 'one' }`.
    expect(remembered?.pre[0]?.where ?? null).toBeNull();
    expect(remembered).toBeNull();
  });

  it('still lifts a find query that uses the same id', () => {
    const remembered = generalize(samples.find.query);
    expect(remembered?.queries).toEqual([{ id: 'logo', query: { kind: 'find', noun: 'logo', count: 'one' } }]);
    expect(remembered?.pre[0]?.where).toEqual({ part: 'logo' });
  });

  it('decides every query kind', () => {
    for (const [kind, { query, lifts }] of Object.entries(samples)) {
      expect({ kind, lifted: generalize(query) !== null }).toEqual({ kind, lifted: lifts });
    }
    // An unscoped speck search is photo-specific as well: RoleQuery has no form to re-ground it.
    expect(generalize({ kind: 'scattered-defects' })).toBeNull();
    expect(generalize({ kind: 'scattered-defects', near })).toBeNull();
  });
});
