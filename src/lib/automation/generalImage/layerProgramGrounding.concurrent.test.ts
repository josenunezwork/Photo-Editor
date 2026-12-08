import { expect, it } from 'vitest';
import type { LayerProgram } from './layerProgramTypes';
import { groundLayerProgramQueries, type GroundedQueryOutcome, type PartQueryResolver } from './layerProgramGrounding';

const find = (noun: string) => ({ kind: 'find', noun, count: 'one' }) as const;
const patch = (id: string, part: string) => ({
  id, kind: 'patch', where: { part }, source: { fill: [1, 2, 3] }, detail: 'none',
}) as const;

const program: LayerProgram = {
  programId: 'p', sourceSha256: 'c'.repeat(64), steerEpoch: 0,
  intent: [],
  queries: [
    { id: 'a', query: find('a') }, { id: 'b', query: find('b') }, { id: 'c', query: find('c') },
    { id: 'inner', query: { ...find('inner'), within: { part: 'b' } } },
  ],
  pre: [patch('la', 'a'), patch('lb', 'b'), patch('lc', 'c'), patch('li', 'inner')],
  reframe: null, post: [], attempts: [],
};

function resolver(log: string[], flags: { independentQueries?: true }) {
  let live = 0, peak = 0;
  const fn: PartQueryResolver = async (entry): Promise<GroundedQueryOutcome> => {
    log.push(entry.id);
    live++; peak = Math.max(peak, live);
    // Earlier queries finish later, so a folded order that followed completion would differ.
    await new Promise(resolve => setTimeout(resolve, entry.id === 'a' ? 30 : entry.id === 'b' ? 20 : 5));
    live--;
    return entry.id === 'b' || entry.id === 'c'
      ? { kind: 'missing', id: entry.id, query: entry.query, noun: entry.id, reason: `no ${entry.id}` }
      : { kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 1, bottom: 1 } };
  };
  return { fn: Object.assign(fn, flags), peak: () => peak };
}

it('grounds independent queries together with the serial result, and keeps scoped queries cascading', async () => {
  const serialLog: string[] = [], fastLog: string[] = [];
  const serial = resolver(serialLog, {});
  const fast = resolver(fastLog, { independentQueries: true });
  const expected = await groundLayerProgramQueries(program, serial.fn, new AbortController().signal);
  const actual = await groundLayerProgramQueries(program, fast.fn, new AbortController().signal);
  expect(actual).toEqual(expected);
  expect(expected.resolvedIds).toEqual(['a']);
  expect(expected.missingIds).toEqual(['b', 'c', 'inner']);
  // 'inner' is scoped to the missing 'b', so it never reaches the resolver in either run.
  expect(serialLog).toEqual(['a', 'b', 'c']);
  expect(fastLog).toEqual(['a', 'b', 'c']);
  expect(serial.peak()).toBe(1);
  expect(fast.peak()).toBe(3);
});

it('does not start anything together unless the resolver declares its queries independent', async () => {
  const plain = resolver([], {});
  await groundLayerProgramQueries(program, plain.fn, new AbortController().signal);
  expect(plain.peak()).toBe(1);
});
