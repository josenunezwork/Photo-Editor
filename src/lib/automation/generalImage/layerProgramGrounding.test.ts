import { describe, expect, it, vi } from 'vitest';
import { resolveMatte } from './matteExpr';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';
import {
  applyPointDisambiguation,
  confirmLayerProgramMattes,
  filterSkippedLayers,
  fringeGrowthOf,
  formatGroundingQuestion,
  groundLayerProgramQueries,
  parseGroundingAnswerPick,
  partitionLayerUnconfirmedQueries,
} from './layerProgramGrounding';

const program: LayerProgram = {
  programId: 'prog-ground',
  sourceSha256: 'b'.repeat(64),
  steerEpoch: 0,
  intent: [
    { id: 'i-1', say: 'Recolour the door.', layerId: 'l-door' },
    { id: 'i-2', say: 'Remove the price tag.', layerId: 'l-tag' },
  ],
  queries: [
    { id: 'door', query: { kind: 'find', noun: 'locker door', count: 'one' } },
    { id: 'tag', query: { kind: 'find', noun: 'price tag', count: 'one' } },
  ],
  pre: [
    { id: 'l-door', kind: 'patch', where: { part: 'door' }, source: { fill: [20, 40, 80] }, detail: 'preserve-hf' },
    { id: 'l-tag', kind: 'patch', where: { part: 'tag' }, source: { fill: 'match-ring' }, detail: 'none' },
  ],
  reframe: null,
  post: [],
  attempts: [],
};

describe('layerProgramGrounding', () => {
  it('classifies missing protect finds separately from targets, ambiguity and unresolved query scopes', async () => {
    const query = { kind: 'find', noun: 'part', count: 'all' } as const;
    const patch = { kind: 'patch', source: { fill: 'match-ring' }, detail: 'none' } as const;
    const scoped: LayerProgram = {
      ...program,
      queries: [
        ...['shared', 'ambiguous', 'target', 'composite', 'scope'].map(id => ({ id, query })),
        { id: 'cascade', query: { ...query, within: { part: 'target' } } },
        { id: 'dependent', query: { ...query, within: { part: 'scope' } } },
      ],
      pre: [
        { ...patch, id: 'tag-1', where: { pick: 1 }, protect: { part: 'shared' } },
        { ...patch, id: 'tag-2', where: { pick: 2 }, protect: { part: 'shared' } },
        { ...patch, id: 'tag-3', where: { pick: 3 }, protect: { part: 'ambiguous' } },
        { ...patch, id: 'mark', where: { part: 'target' } },
        { ...patch, id: 'combo', where: { union: [{ pick: 1 }, { part: 'composite' }] }, protect: { part: 'composite' } },
        { ...patch, id: 'cascade-edit', where: { pick: 4 }, protect: { part: 'cascade' } },
        { ...patch, id: 'scope-edit', where: { pick: 5 }, protect: { part: 'scope' } },
      ],
    };
    const result = await groundLayerProgramQueries(scoped, entry => {
      if (entry.id === 'ambiguous') {
        return { kind: 'ambiguous', id: entry.id, query: entry.query, noun: 'part', candidates: [] };
      }
      expect(entry.id).not.toMatch(/cascade|dependent/);
      return { kind: 'missing', id: entry.id, query: entry.query, noun: 'part', reason: 'No part found.' };
    }, new AbortController().signal);
    expect(result.protectOnlyMissingIds).toEqual(['shared']);
    expect(result.nonProtectSkippedLayerIds).toEqual(['tag-3', 'mark', 'combo', 'scope-edit', 'cascade-edit']);
  });

  it.each([
    { protect: { part: 'cabinet' } },
    { over: 'l-door' },
  ])('marks edits with an additional scope %j', async scope => {
    const [door, tag] = program.pre;
    const scopedProgram: LayerProgram = { ...program, pre: [door!, { ...tag!, ...scope }] };
    const contexts = new Map<string, boolean | undefined>();
    await groundLayerProgramQueries(scopedProgram, (entry, _signal, context) => {
      contexts.set(entry.id, context?.hasExternalWriteScope);
      return { kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 1, bottom: 1 } };
    }, new AbortController().signal, 'Remove the price tag.');
    expect(contexts.get('door')).toBeUndefined();
    expect(contexts.get('tag')).toBe(true);
  });

  it('stops on an ambiguous query and applies interactive or unattended pick disambiguation', async () => {
    const controller = new AbortController();
    const res = await groundLayerProgramQueries(program, entry => {
      if (entry.id === 'door') {
        return {
          kind: 'ambiguous',
          id: 'door',
          query: entry.query,
          noun: 'locker door',
          candidates: [
            { pick: 4, label: 'Top-left door', box: { left: 1000, top: 1000, right: 3000, bottom: 4000 } },
            { pick: 5, label: 'Top-right door', box: { left: 4000, top: 1000, right: 6000, bottom: 4000 } },
          ],
        };
      }
      return { kind: 'resolved', id: entry.id, reliable: true, box: { left: 7000, top: 7000, right: 9000, bottom: 9000 } };
    }, controller.signal);

    expect(res.ambiguous?.id).toBe('door');
    const question = formatGroundingQuestion(res.ambiguous!);
    expect(question.options).toEqual(['4. Top-left door', '5. Top-right door']);
    expect(parseGroundingAnswerPick('5. Top-right door', question.picks)).toBe(5);
    expect(parseGroundingAnswerPick('4', question.picks)).toBe(4);

    const updated = applyPointDisambiguation(program, 'door', 5, null);
    expect(updated.queries.map(q => q.id)).toEqual(['tag']);
    expect(updated.pre[0]?.where).toEqual({ pick: 5 });
  });

  it('skips layers referencing missing queries and emits measured gating doubts instead of widening to the whole photo', async () => {
    const controller = new AbortController();
    const res = await groundLayerProgramQueries(program, entry => {
      if (entry.id === 'door') {
        return { kind: 'resolved', id: 'door', reliable: true, box: { left: 1000, top: 1000, right: 5000, bottom: 8000 } };
      }
      return { kind: 'missing', id: 'tag', query: entry.query, noun: 'price tag', reason: 'No price tag found.' };
    }, controller.signal);

    expect(res.ambiguous).toBeNull();
    expect(res.resolvedIds).toEqual(['door']);
    expect(res.missingIds).toEqual(['tag']);
    expect(res.skippedLayerIds).toEqual(['l-tag']);
    expect(res.doubts).toHaveLength(1);
    expect(res.doubts[0]).toMatchObject({ layerId: 'l-tag', from: 'measured', about: 'where', gating: true });

    const filtered = filterSkippedLayers(program, res.skippedLayerIds);
    expect(filtered.pre.map(l => l.id)).toEqual(['l-door']);
  });
});


it('partitions unconfirmed where and protect queries without changing layer flags', async () => {
  const layer = { ...program.pre[0]!, where: { minus: [{ union: [{ part: 'where' }, { part: 'both' }] }, { part: 'minus' }] },
    protect: { union: [{ part: 'both' }, { part: 'protect' }] } } as const;
  const input: LayerProgram = { ...program, pre: [layer], queries: ['where', 'both', 'protect', 'minus', 'confirmed'].map(id =>
    ({ id, query: { kind: 'find', noun: 'red text', count: 'all' } })) };
  const result = await groundLayerProgramQueries(input, entry => ({ kind: 'resolved', id: entry.id, reliable: true,
    box: { left: 0, top: 0, right: 10000, bottom: 10000 }, ...(entry.id !== 'confirmed' ? { unconfirmed: true } : {}) }),
  new AbortController().signal);
  expect(result.unconfirmedLayerIds).toEqual(['l-door']);
  expect(result.unconfirmedQueryIds).toEqual(['where', 'both', 'protect', 'minus']);
  expect(partitionLayerUnconfirmedQueries(layer, [...result.unconfirmedQueryIds, 'protect'])).toEqual({
    whereQueryIds: ['where', 'both', 'minus'], protectOnlyQueryIds: ['protect'],
  });
});

it('retains union uncertainty when the evaluator forwards the fifth matte argument', () => {
  const alpha = new Uint8Array(64).fill(255);
  const atlas: PartAtlas = {
    workingSize: { width: 8, height: 8 }, nativeSize: { width: 8, height: 8 },
    isReliable: () => true, listParts: () => ['door'], listPicks: () => [6], getMask: () => alpha,
    getPartMeta: ref => ({ id: 'part' in ref ? ref.part : String(ref.pick), kind: 'mark', label: 'red words', reliable: true,
      coverage: 1, box: { left: 0, top: 0, right: 10000, bottom: 10000 }, dominantRgb: [220, 35, 35] }),
  };
  const union: LayerProgram = { ...program, pre: [{ ...program.pre[0]!, where: { union: [{ part: 'door' }, { pick: 6 }] } }], post: [] };
  const forwarded = confirmLayerProgramMattes(union, atlas,
    (where, protect, parts, grid, confirmation) => resolveMatte(where, protect, parts, grid, confirmation), [], new Map(), 'Remove the red words.');
  const dropped = confirmLayerProgramMattes(union, atlas,
    (where, protect, parts, grid) => resolveMatte(where, protect, parts, grid), [], new Map(), 'Remove the red words.');
  expect(forwarded.unconfirmedLayerIds).toEqual(['l-door']);
  expect(dropped.unconfirmedLayerIds).toEqual([]);
});


it.each(['empty', 'useful remainder', 'below overlap floor', 'target query', 'compound protect', 'count one', 'mixed sibling'] as const)(
  'scope-sized protect classification preserves %s', async scenario => {
    const size = { width: 10, height: 10 };
    const full = new Uint8Array(100).fill(255);
    const large = full.slice(); large.fill(0, scenario === 'below overlap floor' ? 80 : 90);
    const target = full.slice(); target.fill(0, 50);
    const protection = scenario === 'empty' || scenario === 'target query' || scenario === 'compound protect'
      || scenario === 'count one' ? full : large;
    const getMask = vi.fn<PartAtlas['getMask']>(ref => 'part' in ref && ref.part === 'details' ? protection
      : 'pick' in ref && ref.pick === 2 ? target : full);
    const atlas: PartAtlas = { workingSize: size, nativeSize: size, isReliable: () => true,
      listParts: () => ['details'], listPicks: () => [1, 2], getMask };
    const scoped: LayerProgram = { ...program, intent: [], post: [],
      queries: [{ id: 'details', query: { kind: 'find', noun: 'small fittings',
        count: scenario === 'count one' ? 'one' : 'all', within: { pick: 1 } } }],
      pre: [{ id: 'edit', kind: 'adjust', where: scenario === 'target query' ? { part: 'details' }
        : scenario === 'below overlap floor' || scenario === 'mixed sibling' ? { pick: 2 } : { pick: 1 },
        protect: scenario === 'compound protect' ? { not: { part: 'details' } } : { part: 'details' },
        node: { type: 'exposure', params: { exposure: 0.5 } } },
      ...(scenario === 'mixed sibling' ? [{ id: 'sibling', kind: 'adjust' as const, where: { pick: 1 },
        protect: { part: 'details' }, node: { type: 'exposure' as const, params: { exposure: 0.5 } } }] : [])],
    };
    const result = await groundLayerProgramQueries(scoped,
      entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
      new AbortController().signal, undefined, undefined, false, atlas);
    expect(result.protectOnlyMissingIds).toEqual(scenario === 'empty' ? ['details'] : []);
    if (scenario === 'empty' || scenario === 'useful remainder' || scenario === 'below overlap floor') expect(getMask).toHaveBeenCalled();
    console.info('PROTECT_SCOPE_GUARD', JSON.stringify({ scenario, atlasReads: getMask.mock.calls.length,
      retry: result.protectOnlyMissingIds.length }));
  });

describe('removal targets in grounding context', () => {
  it('marks only the removal patch target, not its protection or a recolour target', async () => {
    const removal: LayerProgram = {
      ...program,
      queries: [...program.queries, { id: 'watch', query: { kind: 'find', noun: 'watch', count: 'one' } }],
      pre: [
        program.pre[0]!,
        { id: 'l-tag', kind: 'patch', where: { part: 'tag' }, protect: { part: 'watch' }, source: { inpaint: 'donor' }, detail: 'none' },
      ],
    };
    const contexts = new Map<string, unknown>();
    await groundLayerProgramQueries(removal, (entry, _signal, context) => {
      contexts.set(entry.id, context);
      return { kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10, bottom: 10 } };
    }, new AbortController().signal);
    expect(contexts.get('tag')).toMatchObject({ primaryTarget: true, removalTarget: true });
    expect(contexts.get('door')).toMatchObject({ primaryTarget: true });
    expect(contexts.get('door')).not.toHaveProperty('removalTarget');
    expect(contexts.get('watch')).not.toHaveProperty('primaryTarget');
    expect(contexts.get('watch')).not.toHaveProperty('removalTarget');
  });
});

describe('fringe growth receipts', () => {
  it('collects measured fringe growth from resolved outcomes', async () => {
    const result = await groundLayerProgramQueries(program, entry => ({
      kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10, bottom: 10 },
      ...(entry.id === 'tag' ? fringeGrowthOf({ metadata: { fringeGrownPx: 40, fringeRingBefore: 90, fringeRingAfter: 6 } }) : {}),
    }), new AbortController().signal);
    expect(result.fringeGrowth).toEqual([{ id: 'tag', grownPx: 40, ringResidueBefore: 90, ringResidueAfter: 6 }]);
    expect(fringeGrowthOf({ metadata: { other: 1 } })).toEqual({});
  });
});
