import { describe, expect, it } from 'vitest';
import type { LayerProgram } from './layerProgramTypes';
import {
  applyPointDisambiguation,
  filterSkippedLayers,
  formatGroundingQuestion,
  groundLayerProgramQueries,
  parseGroundingAnswerPick,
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
