import { expect, it } from 'vitest';
import type { LayerProgram, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { confirmedRecipeGrounding, projectRememberedLayerProgram } from './generalImageRememberedProgram';

it('confirms a reliable whole-product exposure target and leaves qualified targets open for grounding checks', () => {
  const size = { width: 64, height: 64 };
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size,
    getMask: () => new Uint8Array(64 * 64).fill(255),
    isReliable: () => true,
    listPicks: () => [1], listParts: () => ['product'],
    getPartMeta: () => ({
      id: 'product', pick: 1, kind: 'product', label: 'Product',
      box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
      coverage: 1, dominantRgb: [80, 80, 80], reliable: true,
    }),
  };
  const program: LayerProgram = {
    programId: 'exposure', sourceSha256: '1'.repeat(64), steerEpoch: 0,
    queries: [], intent: [], post: [], reframe: null, attempts: [],
    pre: [{ kind: 'adjust', id: 'exposure', where: { part: 'product' },
      node: { type: 'exposure', params: { exposure: 0.3 } } }],
  };
  expect(confirmedRecipeGrounding(program, atlas, 'Brighten the product by 0.3 EV.').get('exposure')).toEqual({ part: 'product' });
  expect(confirmedRecipeGrounding(program, atlas, 'Brighten the red product by 0.3 EV.').size).toBe(0);
  expect(confirmedRecipeGrounding(program, { ...atlas, isReliable: () => false }, 'Brighten the product by 0.3 EV.').size).toBe(0);
});

it('binds remembered queries and layer references only when their object is named in the current request', () => {
  const program: LayerProgram = {
    programId: 'private-prior-request',
    sourceSha256: 'a'.repeat(64),
    steerEpoch: 0,
    queries: [{ id: 'private-query', query: { kind: 'find', noun: 'ZEISS mark', count: 'one' } }],
    pre: [
      { id: 'private-mark', kind: 'patch', where: { part: 'private-query' }, source: { fill: 'match-ring' }, detail: 'none' },
      {
        id: 'private-rim', kind: 'patch', where: { ring: { part: 'private-query' }, px: 2 },
        source: { inpaint: 'donor' }, detail: 'none', over: 'private-mark',
      },
    ],
    intent: [{ id: 'private-intent', layerId: 'private-mark', say: 'Text retained from the previous request.' }],
    reframe: null,
    post: [],
    attempts: [],
  };
  expect(projectRememberedLayerProgram(program, 'current-task', 'Remove the Bosch mark.')).toBeNull();
  const projected = projectRememberedLayerProgram(program, 'current-task', 'Remove the Zeiss mark.');
  expect(projected?.queries).toEqual([{ id: 'remembered-part-1', query: { kind: 'find', noun: 'zeiss mark', count: 'one' } }]);
  expect(projected?.intent[0]).toEqual({
    id: 'remembered-intent-1',
    layerId: 'remembered-layer-1',
    say: 'Text retained from the previous request.',
  });
  expect(projected?.pre[1]).toMatchObject({
    id: 'remembered-layer-2', over: 'remembered-layer-1', where: { ring: { part: 'remembered-part-1' }, px: 2 },
  });
  // Layer, query, and program ids are sanitized while each intent preserves its original wording for reviewDraft.
  expect(projected?.programId).toBe('current-task');
  expect(projected?.pre[0]?.id).toBe('remembered-layer-1');
  expect(projected?.queries[0]?.id).toBe('remembered-part-1');
});
