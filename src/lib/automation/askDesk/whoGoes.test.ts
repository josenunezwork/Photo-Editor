import { describe, expect, it, vi } from 'vitest';
import { NoAnswer } from '@/lib/automation/askChain/types';
import { files, photos, run, thing } from '@/lib/automation/askRoad/kitRun.harness';
import { WALK_PAGE } from '@/lib/automation/askLook/look';
import { newMemory, type PassJob, type Step } from '@/lib/automation/askRoad/passes';
import { takeRoad, type RoadEnd } from '@/lib/automation/askRoad/road';
import { doubtsIn, hardKind, roadOrDesk } from './whoGoes';

const end = (say: string, more: { did?: 'done' | 'refuse' | 'ask'; doubts?: string[] } = {}): RoadEnd => ({ program: `// ${say}`, outcome: { results: more.did && more.did !== 'done' ? [] : [{ kind: 'picture', name: `${say}.png`, width: 1, height: 1, quality: null, bytes: new Uint8Array(4) }], printed: '', answer: { did: more.did ?? 'done', say, value: null } }, doubts: more.doubts ?? [], looks: [], memory: newMemory() });
const go = (wish: string, road: (agree: PassJob['agree']) => Promise<RoadEnd>, desk: (handed: string) => Promise<RoadEnd>): Promise<RoadEnd> => roadOrDesk({ wish, road, desk, signal: new AbortController().signal });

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
  it('begins nothing at the desk for a fault that the person can live with, and does for one that they cannot', async () => {
    const desk = vi.fn(() => Promise.resolve(end('desk'))), seen = (isSlight: boolean): RoadEnd => ({ ...end('road'), looks: [{ name: 'road.png', doubts: [{ place: null, why: 'A thin strip at the top.', ...(isSlight ? { isSlight: true as const } : {}) }], close: { places: [], isPair: true, ground: null } }] });
    const left = await go('The bags on white', () => Promise.resolve(seen(true)), desk);
    expect([left.outcome.answer?.say, left.looks[0]?.doubts?.length, desk.mock.calls.length]).toEqual(['road', 1, 0]);
    await go('The bags on white', () => Promise.resolve(seen(false)), desk);
    expect(desk).toHaveBeenCalledTimes(1);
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
  it('hears the larger model when neither made anything, and takes no failure for a ban by its words', async () => {
    const refused = (say: string) => () => Promise.resolve(end(say, { did: 'refuse' }));
    expect((await go('The mug on white', refused('An image model would find its edge'), refused('The mug lies half in the dark'))).outcome.answer?.say).toBe('The mug lies half in the dark');
    expect((await go('The mug on white', refused('No edge was found'), () => Promise.resolve({ ...end('No time was left', { did: 'refuse' }), isCutOff: true }))).outcome.answer?.say).toBe('No edge was found');
    const tried = end('The ribbon belongs to the box and could not be cut out', { did: 'refuse' });
    tried.memory.steps.set('one', { tool: 'cutOut', state: 'refused' } as Step);
    expect((await go('The box on white', () => Promise.resolve(tried), () => Promise.resolve(end('desk')))).outcome.answer?.say).toBe('desk');
  });
  it('takes a question to the owner as a good end', () => { expect(doubtsIn(end('Which one?', { did: 'ask' }))).toEqual([]); });
});

describe('a picture that has to be paid', () => {
  /** The road itself, whose writer answers with these programs, and whoever looks finds no kitchen. */
  const roadWith = (programs: string[], memory = newMemory(), cutter: PassJob['cutOut'] = thing) => (agree: PassJob['agree'], watched: (one: PassJob['cutOut']) => PassJob['cutOut'] = (one) => one): Promise<RoadEnd> => takeRoad({
    wish: 'The mug in a kitchen', files, lists: '', page: 'THE PAGE', task: { words: 'The mug in a kitchen', about: 'a.jpg: photo', pictures: 1 }, pictures: [], memory, run: (program, tools) => run(program, tools), agree,
    photo: (name) => Promise.resolve(photos[name] ?? null), cutOut: watched(cutter), ports: { ask: ({ page }) => Promise.resolve({ usd: 0, ms: 1, text: JSON.stringify(page === WALK_PAGE ? { asked: [{ what: 'the kitchen', see: 'it is only darker', ok: false }], stands: [], whole: [{ see: 'x', ok: true }], first: { see: 'x', ok: true } } : { close: [] }) }), cutout: vi.fn(), paint: () => Promise.reject(new Error('This was paid.')) },
    imagine: async (_, ports, signal) => { await ports.paint!({} as never, signal); return { ok: false, usd: 0, say: '' }; },
    signal: new AbortController().signal, glance: () => Promise.resolve({ words: 'It answered.', pictures: [] }), look: 'always', jpeg: () => Promise.resolve(new Uint8Array(2)), onStage: () => undefined,
    write: () => Promise.resolve(`\`\`\`js\n${programs.shift()!}\n\`\`\``),
  });
  const DRAWS = "savePicture(await imagine(await readPicture('a.jpg'), 'A kitchen behind the mug'), 'new.png'); answer({say: 'Done.'});";

  it('is asked for by nobody before the desk has looked, which may still ask for the very same one', async () => {
    const memory = newMemory(), desk = vi.fn((handed: string) => { expect(handed).toContain('A kitchen behind the mug'); return Promise.resolve(end('desk')); });
    expect((await go('Die Tasse in einer Küche', roadWith([DRAWS], memory), desk)).outcome.answer?.say).toBe('desk');
    expect([desk.mock.calls.length, memory.paid.pictures, memory.paid.isRefused, [...memory.steps.values()].map(({ state }) => state)]).toEqual([1, 0, false, ['noted']]);
  });
  it('takes nothing away that the short way had made without it', async () => {
    const darker = "const photo = await readPicture('a.jpg'); for (let at = 0; at < 6000; at += 4) photo.data[at] = 60; savePicture(photo, 'new.png'); answer({say: 'Darker.'});", given: (RoadEnd | null)[] = [];
    const desk = (handed: string, first: RoadEnd | null): Promise<RoadEnd> => { given.push(first); expect(handed).toContain('it is only darker'); expect(handed).toContain('A kitchen behind the mug'); return Promise.reject(new NoAnswer('off')); };
    const kept = await roadOrDesk({ wish: 'The mug in a kitchen', road: roadWith([darker, DRAWS]), desk, signal: new AbortController().signal });
    expect([given.length, given[0]?.outcome.results.length, kept.outcome.answer?.say]).toEqual([1, 1, 'Darker.']);
  });
  it('is not offered either when nobody can lead at the desk: that is what is said', async () => {
    await expect(go('The mug in a kitchen', roadWith([DRAWS]), () => Promise.reject(new NoAnswer('off')))).rejects.toThrow('off');
    await expect(go('Remove the tag', roadWith([DRAWS]), () => Promise.reject(new NoAnswer('off')))).rejects.toThrow('off');
  });

  const CUTS = "const photo = await readPicture('a.jpg'); let cup; try { cup = await cutOut(photo, 'the mug', [2, 2, 40, 40]); } catch { for (let at = 0; at < 6000; at += 4) photo.data[at] = 60; cup = photo; } savePicture(cup, 'new.png'); answer({say: 'By hand.'});";
  it('goes there at once with a cut-out that was refused, and its small writer mends none; where nobody leads it does', async () => {
    const cutter = vi.fn(() => Promise.resolve({ ok: false as const, usd: 0, isRefused: true as const, say: 'cutOut could not get “the mug” whole and alone. A handle is missing.' })), programs = [CUTS, CUTS];
    const desk = vi.fn((handed: string) => { expect(handed).toContain('A handle is missing.'); return Promise.resolve(end('desk')); });
    expect((await go('Der Becher freigestellt', roadWith(programs, newMemory(), cutter), desk)).outcome.answer?.say).toBe('desk');
    expect([desk.mock.calls.length, programs.length, cutter.mock.calls.length]).toEqual([1, 1, 1]);
    // What the box alone was wrong for is for the writer: no finder was asked.
    const misplaced = vi.fn(() => Promise.resolve({ ok: false as const, usd: 0, say: 'The box holds nothing.' })), idle = vi.fn(() => Promise.resolve(end('desk')));
    await go('Der Becher freigestellt', roadWith([CUTS, CUTS, CUTS], newMemory(), misplaced), idle).catch(() => null);
    expect(misplaced).toHaveBeenCalled();
    const alone = await go('Der Becher freigestellt', roadWith([CUTS, CUTS, CUTS], newMemory(), cutter), () => Promise.reject(new NoAnswer('off')));
    expect(alone.outcome.answer?.say).toContain('could not be cut out cleanly');
  });
});
