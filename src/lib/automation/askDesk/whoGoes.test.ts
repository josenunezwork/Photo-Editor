import { describe, expect, it, vi } from 'vitest';
import { NoAnswer } from '@/lib/automation/askChain/types';
import type { RoadEnd } from '@/lib/automation/askRoad/road';
import { doubtsIn, hardKind, roadOrDesk } from './whoGoes';

const end = (say: string, more: { did?: 'done' | 'refuse' | 'ask'; doubts?: string[] } = {}): RoadEnd => ({ program: `// ${say}`, outcome: { results: more.did && more.did !== 'done' ? [] : [{ kind: 'picture', name: `${say}.png`, width: 1, height: 1, quality: null, bytes: new Uint8Array(4) }], printed: '', answer: { did: more.did ?? 'done', say, value: null } }, doubts: more.doubts ?? [], looks: [], memory: {} as RoadEnd['memory'] });
const go = (wish: string, road: () => Promise<RoadEnd>, desk: (handed: string) => Promise<RoadEnd>): Promise<RoadEnd> => roadOrDesk({ wish, road, desk, signal: new AbortController().signal });

describe('hardKind', () => {
  it.each([
    ['Make the handle of the pan red.', 'part'], ['The cushion in navy, #1F2F4F. The chair stays.', 'part'], ['Recolor the cap', 'part'],
    ['Remove the price tag', 'away'], ['Take the spoon away, please.', 'away'], ['The chair on white, the cable can go.', 'away'],
    ['Only the blue cup on white', 'apart'], ['Cut out the plant', 'apart'], ['The necklace chain on a white background', 'apart'],
  ])('%s', (wish, kind) => { expect(hardKind(wish)).toBe(kind); });
  it.each(['Make the background white', 'Remove the background', 'A bit brighter', 'Crop it to 4:5', 'Make it black and white', 'Write SALE in red at the top', 'The mug on a sage green background, #C9D3C0', 'Put our logo in the corner', 'Turn it by 90 degrees', 'Make the title text blue', 'The colors look yellow, make them neutral'])('stays on the road: %s', (wish) => { expect(hardKind(wish)).toBeNull(); });
});

describe('roadOrDesk', () => {
  it('asks no desk for an easy wish that came out well', async () => {
    const desk = vi.fn(() => Promise.resolve(end('desk')));
    expect((await go('A bit brighter', () => Promise.resolve(end('road')), desk)).outcome.answer?.say).toBe('road');
    expect(desk).not.toHaveBeenCalled();
  });
  it('sends what is hard by kind there at once, and back to the road when nobody leads', async () => {
    const road = vi.fn(() => Promise.resolve(end('road')));
    expect((await go('Remove the tag', road, () => Promise.resolve(end('desk')))).outcome.answer?.say).toBe('desk');
    expect(road).not.toHaveBeenCalled();
    expect((await go('Remove the tag', road, () => Promise.reject(new NoAnswer('off')))).outcome.answer?.say).toBe('road');
  });
  it('hands on what the road found, and keeps the one with less against it', async () => {
    const desk = vi.fn((handed: string) => { expect(handed).toContain('no edge found'); return Promise.resolve(end('desk')); });
    expect((await go('The mug on white', () => Promise.resolve(end('no edge found', { did: 'refuse' })), desk)).outcome.answer?.say).toBe('desk');
    expect((await go('The mug on white', () => Promise.resolve(end('road', { doubts: ['a halo'] })), () => Promise.resolve(end('desk', { doubts: ['a hole', 'a halo'] })))).outcome.answer?.say).toBe('road');
    expect((await go('The mug on white', () => Promise.resolve(end('road', { doubts: ['a halo'] })), () => Promise.resolve(end('desk', { did: 'refuse' })))).outcome.answer?.say).toBe('road');
  });
  it('never loses what the short way made: not to a state nobody checked, and not to a desk that broke', async () => {
    const road = () => Promise.resolve(end('road', { doubts: ['a small halo'] }));
    expect((await go('The mug on white', road, () => Promise.resolve({ ...end('desk', { doubts: ['ended early'] }), against: 0, isUnseen: true as const }))).outcome.answer?.say).toBe('road');
    expect((await go('The mug on white', road, () => Promise.reject(new Error('This is no question.')))).outcome.answer?.say).toBe('road');
    expect((await go('The mug on white', road, () => Promise.resolve({ ...end('desk', { doubts: ['its own honest word'] }), against: 0 }))).outcome.answer?.say).toBe('desk');
    await expect(go('Remove the tag', road, () => Promise.reject(Object.assign(new Error('changed'), { code: 'changed' })))).rejects.toThrow('changed');
  });
  it('tries nothing again that may not be done, and leaves marks of others to the short way', async () => {
    const desk = vi.fn(() => Promise.resolve(end('desk')));
    expect((await go('The tag on white', () => Promise.resolve(end("That is another shop's name.", { did: 'refuse' })), desk)).outcome.answer?.did).toBe('refuse');
    expect(desk).not.toHaveBeenCalled();
    expect(['Remove the watermark from this supplier photo', 'Take the © off this picture', "Take the maker's logo away"].map(hardKind)).toEqual([null, null, null]);
  });
  it('takes a question to the owner as a good end', () => { expect(doubtsIn(end('Which one?', { did: 'ask' }))).toEqual([]); });
});
