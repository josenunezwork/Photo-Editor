import { describe, expect, it } from 'vitest';
import { applyGroundingReference, groundLayerProgramQueries, type GroundedQueryOutcome, type PartQueryResolver } from './layerProgramGrounding';
import type { LayerProgram, NamedPartQuery } from './layerProgramTypes';

const box = { left: 1000, top: 1000, right: 3000, bottom: 3000 };
const program: LayerProgram = {
  programId: 'lp-pq', sourceSha256: 'c'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Remove the cable and its shadow.', layerId: 'fix' }],
  queries: [
    { id: 'cable', query: { kind: 'sam-points', foreground: [[1500, 1500]], background: [[2900, 1500]], within: { part: 'table' } } },
    { id: 'cable-shadow', query: { kind: 'attached-shadow', of: { part: 'cable' } } },
    { id: 'specks', query: { kind: 'scattered-defects', surface: { part: 'table' } } },
    { id: 'stain', query: { kind: 'color-region', seed: [2000, 2000], near: box, within: { part: 'table' } } },
  ],
  pre: [
    { id: 'fix', kind: 'patch', where: { part: 'cable' }, source: { inpaint: 'lama' }, detail: 'none' },
    { id: 'fix-shadow', kind: 'patch', where: { part: 'cable-shadow' }, source: { inpaint: 'lama' }, detail: 'none' },
    { id: 'clean', kind: 'patch', where: { union: [{ part: 'specks' }, { part: 'stain' }] }, source: { inpaint: 'lama' }, detail: 'none' },
  ],
  reframe: null, post: [], attempts: [],
};

const resolved = (id: string): GroundedQueryOutcome => ({ kind: 'resolved', id, reliable: true, box });

describe('grounding the click, speck, shadow and colour queries', () => {
  it('skips a shadow whose object was not grounded, and names each query in its doubt', async () => {
    const asked: string[] = [];
    const resolver: PartQueryResolver = async (entry: NamedPartQuery) => {
      asked.push(entry.id);
      return entry.id === 'cable'
        ? { kind: 'missing', id: entry.id, query: entry.query, noun: 'clicked area', reason: 'No candidate covers the clicks.' }
        : resolved(entry.id);
    };
    const result = await groundLayerProgramQueries(program, resolver, new AbortController().signal, 'Remove the cable.');
    expect(asked).toEqual(['cable', 'specks', 'stain']);
    expect(result.missingIds).toEqual(['cable', 'cable-shadow']);
    expect(result.resolvedIds).toEqual(['specks', 'stain']);
    expect(result.skippedLayerIds).toEqual(['fix', 'fix-shadow']);
    expect(result.doubts.map(doubt => doubt.note)).toEqual(['No candidate covers the clicks.', expect.stringContaining('attached shadow')]);
  });

  it('tells the resolver a sam-points query is a removal target, as it does for find', async () => {
    const contexts = new Map<string, unknown>();
    await groundLayerProgramQueries(program, async (entry, _signal, context) => {
      contexts.set(entry.id, context);
      return resolved(entry.id);
    }, new AbortController().signal, 'Remove the cable.');
    expect(contexts.get('cable')).toMatchObject({ removalTarget: true });
    for (const id of ['cable-shadow', 'specks', 'stain']) expect(contexts.get(id)).not.toHaveProperty('removalTarget');
  });

  it('rebinds the scopes of the new queries when a grounding answer picks a part', () => {
    const scoped: LayerProgram = {
      ...program,
      queries: [{ id: 'table', query: { kind: 'find', noun: 'table', count: 'one' } }, ...program.queries],
    };
    const next = applyGroundingReference(scoped, 'table', { pick: 3 });
    const byId = Object.fromEntries(next.queries.map(entry => [entry.id, entry.query]));
    expect(byId.cable).toMatchObject({ within: { pick: 3 } });
    expect(byId.specks).toMatchObject({ surface: { pick: 3 } });
    expect(byId.stain).toMatchObject({ within: { pick: 3 } });
    expect(byId['cable-shadow']).toEqual({ kind: 'attached-shadow', of: { part: 'cable' } });
    expect(applyGroundingReference(program, 'cable', { pick: 4 }).queries
      .find(entry => entry.id === 'cable-shadow')?.query).toEqual({ kind: 'attached-shadow', of: { pick: 4 } });
  });
});
