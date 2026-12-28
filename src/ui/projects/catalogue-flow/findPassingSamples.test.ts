import { expect, it } from 'vitest';
import type { ProjectSampleOption, ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { findPassingSamples, MAX_EXTRA_SAMPLE_TRIES } from './findPassingSamples';

const option = (id: string, more: object = {}) => ({ sample: { id, originalByteDigest: id, width: 1000, height: 1000 }, subjectRefusal: null, ...more }) as unknown as ProjectSampleOption;
const trial = (refId: string, passed: boolean) => ({ refId, trial: { result: { status: passed ? 'checks-passed' : 'needs-check' } } }) as unknown as ProjectSampleTrial;

function search(works: ReadonlySet<string>, options: readonly ProjectSampleOption[], trials: readonly ProjectSampleTrial[], leaveOut: ReadonlySet<string> = new Set(), stopAfter = Infinity) {
  const rounds: string[][] = [];
  const found = findPassingSamples({
    options, trials, leaveOut, triedBefore: new Set(['before']), size: { width: 1000, height: 1000 },
    tryPhotos: async (ids, kept) => {
      rounds.push(ids.filter(id => !kept.some(one => one.refId === id)));
      return rounds.length > stopAfter ? null : ids.map(id => kept.find(one => one.refId === id) ?? trial(id, works.has(id)));
    },
  });
  return { found, rounds };
}

it('keeps what passed and swaps only the others, never a rejected, edited or repeated photo', async () => {
  const options = [option('a'), option('b'), option('c'), option('small', { sample: { id: 'small', originalByteDigest: 'small', width: 300, height: 300 } }),
    option('twin', { sample: { id: 'twin', originalByteDigest: 'a', width: 1000, height: 1000 } }), option('no', { rejected: true }), option('before'), option('mine', { edited: true }), option('d'), option('e')];
  const { found, rounds } = search(new Set(['a', 'c', 'd', 'e', 'small']), options, [trial('a', true), trial('b', false)]);
  expect((await found)!.trials.map(one => one.refId)).toEqual(['a', 'c', 'd', 'e', 'small']);
  expect(rounds).toEqual([['c', 'd', 'e', 'small']]);
});

it('stops at the limit, says how few passed, and never counts a photo the person rejected', async () => {
  const options = Array.from({ length: 60 }, (_, index) => option(`p${String(index)}`));
  const { found } = search(new Set(['p0', 'p5']), options, [trial('p0', true), trial('p1', false), trial('p2', false)], new Set(['p0', 'p1', 'p2']));
  const { passed, triedIds } = (await found)!;
  expect([passed, triedIds.size]).toEqual([1, 4 + MAX_EXTRA_SAMPLE_TRIES]);
});

it('gives nothing back once the person stopped it', async () => {
  const { found } = search(new Set(), [option('a'), option('b'), option('c')], [trial('a', false)], new Set(), 0);
  expect(await found).toBeNull();
});
