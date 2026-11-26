import { expect, it } from 'vitest';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectRememberedLayerProgram } from './generalImageRememberedProgram';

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
  expect(projected?.intent[0]?.layerId).toBe('remembered-layer-1');
  expect(projected?.pre[1]).toMatchObject({
    id: 'remembered-layer-2', over: 'remembered-layer-1', where: { ring: { part: 'remembered-part-1' }, px: 2 },
  });
  expect(JSON.stringify(projected)).not.toMatch(/private|previous request/);
});
