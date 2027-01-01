import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { boxesAtOnce } from '@/lib/automation/programBox/programBox';

import { howEven, isOddSize, measureSetPhoto, offIn, standsOut, usualOf } from './measure';
import { evenLightOf, knowPhoto, roomAround, withoutFalseHoles } from './photoFacts';
import { desksAtOnce, oneAfterAnother, oneOf, partsInOrder, sideBySide } from './sideBySide';
import { runSet, SetError, withEdges } from './runSet';
import { shareOfThing } from './mostLost';
import { threeThatDiffer } from './three';
import { PhotoGone, Unanswered, type PhotoFacts, type RunOne, type SetAsk, type SetFacts, type SetPorts, type SetRow } from './types';
import { ownIn } from './words';
import { BY_GROUND, PLAIN_DOUBT } from './byGround';

/** A gray ground with a red box on it and, if wanted, a shadow beside it. */
function photo({ box, ground = 230, shade = 0 }: { box: readonly [number, number, number, number]; ground?: number; shade?: number }): { picture: Pixels; cover: Uint8Array } {
  const width = 400, height = 400, data = new Uint8ClampedArray(width * height * 4), cover = new Uint8Array(width * height), [left, top, right, bottom] = box;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x, isIn = x >= left && x < right && y >= top && y < bottom, isShade = shade > 0 && x >= right && x < right + 40 && y >= bottom - 60 && y < bottom;
    data.set(isIn ? [180, 40, 40, 255] : [0, 1, 2].map(() => Math.round(ground * (isShade ? 1 - shade : 1))).concat(255), p * 4);
    if (isIn) cover[p] = 255;
  }
  return { picture: { width, height, data }, cover };
}
const factsOf = (one: Parameters<typeof photo>[0]): SetFacts => { const { cover, picture } = photo(one); return measureSetPhoto(picture, cover)!; };

describe('what makes a set', () => {
  it('is measured: place, size, ground, and the side and strength of the shadow', () => {
    const one = factsOf({ box: [100, 100, 300, 340], shade: 0.4 });
    expect(one.foot).toBeCloseTo(0.85, 2); expect(one.middle).toBeCloseTo(0.5, 2); expect(one.size).toBeCloseTo(0.6, 2);
    expect(one.ground).toEqual([230, 230, 230]); expect(one.shadow.strength).toBeGreaterThan(0.3); expect(one.shadow.side).toBeGreaterThan(0.8);
  });
  it('names the photo that falls out, and why', () => {
    const same = [0, 1, 2, 3].map(() => factsOf({ box: [100, 100, 300, 340] })), odd = factsOf({ box: [100, 40, 300, 280] }), dark = factsOf({ box: [100, 100, 300, 340], ground: 150 }), usual = usualOf([...same, odd, dark]);
    expect(howEven(same).all).toBe(1); expect(howEven([...same, odd, dark]).all).toBeCloseTo(4 / 6);
    expect(standsOut(odd, usual)[0]!.words).toBe('stands higher than the others'); expect(standsOut(dark, usual)[0]!.trait).toBe('ground');
  });
  it('does not hold the foot against a photo where neither feet nor middles are on one line', () => {
    const rows = [[40, 340], [80, 300], [100, 340], [150, 300], [60, 260], [180, 340]].map(([top, bottom]) => factsOf({ box: [100, top!, 300, bottom!] })), usual = usualOf(rows);
    expect(rows.filter((one) => offIn(one, usual).foot <= 1).length / rows.length).toBeLessThan(0.75);
    const level = [[40, 340], [80, 300], [130, 250], [150, 230]].map(([top, bottom]) => factsOf({ box: [100, top!, 300, bottom!] })), high = factsOf({ box: [100, 20, 300, 160] });
    expect(standsOut(high, usualOf([...level, high]))[0]!.words).toBe('its middle lies higher than those of the others');
  });
  it('reads no shadow where other things are around the product', () => {
    const shade = { box: [100, 100, 300, 340], shade: 0.4 } as const, plain = factsOf({ box: [100, 100, 300, 340] }), busy = { ...factsOf(shade), isShadowRead: false };
    expect(standsOut(busy, usualOf([plain, plain, plain, busy]))).toEqual([]);
    expect(standsOut(factsOf(shade), usualOf([plain, plain, plain, busy]))[0]!.trait).toBe('shadow');
  });
  it('takes one smaller product for a mistake only where the others are of one size', () => {
    const mug = factsOf({ box: [100, 100, 300, 340] }), small = factsOf({ box: [120, 150, 280, 340] }), pen = factsOf({ box: [180, 200, 220, 300] });
    expect([isOddSize(small, [mug, mug, mug, mug, small]), isOddSize(mug, [mug, mug, mug, mug, small]), isOddSize(pen, [mug, mug, small, pen])]).toEqual([true, false, false]);
  });
});

const USUAL = factsOf({ box: [100, 100, 300, 340] });
const known = (name: string, over: Partial<PhotoFacts> = {}): PhotoFacts => ({ name, print: name, width: 400, height: 400, facts: USUAL, product: { width: 200, height: 240, brightness: 0.3, stands: 1, pieces: 1 }, not: null, sides: [], ...over });
const blank: Pixels = { width: 8, height: 8, data: new Uint8ClampedArray(256).fill(200) };

/** Answers from a list; everything that is made is kept, as in a folder. */
function desk(over: { readonly run?: SetPorts['run']; readonly ask?: (ask: SetAsk) => string | undefined; readonly know?: Partial<Record<string, Partial<PhotoFacts>>>; readonly kept?: Map<string, RunOne> } = {}): { ports: SetPorts; asked: string[]; ran: string[]; kept: Map<string, RunOne> } {
  const asked: string[] = [], ran: string[] = [], kept = over.kept ?? new Map<string, RunOne>();
  return {
    asked, ran, kept,
    ports: {
      know: (name, { box }) => Promise.resolve(known(name, box ? {} : over.know?.[name])), small: () => Promise.resolve(blank),
      ask: (ask) => {
        asked.push(ask.for);
        const many = Number(/shows (\d+)/u.exec(ask.words)?.[1] ?? 0), all = (of: object): string => JSON.stringify(Array.from({ length: many }, (_, n) => ({ n: n + 1, ...of })));
        return Promise.resolve(over.ask?.(ask) ?? { sort: all({ is: 'product', what: 'a ring', lies: false }), program: '```js\nanswer({say: "x"});\n```', look: all({ ok: true }), cut: '', own: '{"leave": "hopeless"}' }[ask.for]);
      },
      look: (all) => Promise.resolve(all.map(() => ({ wrong: null, isMended: false }))),
      run: over.run ?? ((_program, name, { own }) => { ran.push(name); return Promise.resolve({ made: { name, facts: USUAL, kept: `${name}${own ? '.own' : ''}.jpg` }, say: '' }); }),
      record: { get: (key) => Promise.resolve(kept.get(key) ?? null), put: (key, one) => { kept.set(key, one); return Promise.resolve(); } },
    },
  };
}
const files = ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg'], job = { words: 'same ground', files, lists: [] }, on = (): AbortSignal => new AbortController().signal;

describe('one sentence for a whole set', () => {
  it('is written once and runs on each photo; what has no place in it is named and left alone', async () => {
    const { asked, ports, ran } = desk({ ask: ({ for: what, words }) => (what === 'sort' && words.includes('1 photo,') ? '[{"n":1,"is":"person","what":"b"}]' : what === 'sort' ? '[{"n":1,"is":"product","what":"a"},{"n":2,"is":"person","what":"b"},{"n":3,"is":"product","what":"c"},{"n":4,"is":"product","what":"d"},{"n":5,"is":"print","what":"e"}]' : undefined) });
    const { rows } = await runSet(job, 'page', ports, on());
    expect(asked.filter((one) => one === 'program')).toHaveLength(1); expect([...new Set(ran)].sort()).toEqual(['1.jpg', '3.jpg', '4.jpg']); expect(ran).toHaveLength(3);
    expect(rows.map(({ state }) => state)).toEqual(['good', 'alone', 'good', 'good', 'alone']); expect(rows[1]!.why).toContain('person');
  });
  it('shows a photo alone before it is left out, but only where the device cut a whole thing out of it', async () => {
    const sheets: string[] = [], { ports } = desk({ know: { '2.jpg': { not: 'nothing', facts: null, product: null } }, ask: ({ for: what, words }) => { if (what !== 'sort') return undefined; sheets.push(words); return words.includes('1 photo,') ? undefined : '[{"n":1,"is":"person","what":"a shirt"},{"n":2,"is":"scene","what":"b"},{"n":3,"is":"product","what":"c"}]'; } });
    const { rows } = await runSet({ ...job, files: files.slice(0, 3) }, 'page', ports, on());
    expect(rows.map(({ state }) => state)).toEqual(['good', 'alone', 'good']); expect(sheets).toHaveLength(2);
  });
  it('tries a second cut along a plain ground before it asks where the product is, and takes it only when the looks do', async () => {
    const drive = async (passes: boolean): Promise<{ asked: string[]; row: SetRow }> => {
      const { asked, ports } = desk({ ask: ({ for: what }) => (what === 'own' ? '{"leave": "hopeless"}' : undefined) }), know: SetPorts['know'] = async (name, own, signal) => ({ ...await ports.know(name, own, signal), ...(own.even ? { doubt: PLAIN_DOUBT } : {}) });
      const look: SetPorts['look'] = (all, _signal, isAgain) => Promise.resolve(all.map(({ name, own }) => ({ wrong: name === '1.jpg' && (!own?.even || (isAgain && !passes)) ? 'the leg is missing' : null, isMended: false })));
      return { asked, row: (await runSet({ ...job, files: files.slice(0, 3) }, 'page', { ...ports, know, look }, on())).rows[0]! };
    };
    const good = await drive(true), bad = await drive(false);
    expect(good.row).toMatchObject({ state: 'good', own: { even: true } }); expect(good.asked).not.toContain('own');
    expect(bad.row).toMatchObject({ state: 'check', why: 'the leg is missing', own: null, kept: '1.jpg.jpg' });
  });
  it('goes on after a stop without making anything twice', async () => {
    const kept = new Map<string, RunOne>(), stop = new AbortController(), first = desk({ kept });
    let made = 0;
    const run: SetPorts['run'] = (...all) => { made += 1; if (made === 4) stop.abort(); return first.ports.run(...all); };
    await expect(runSet(job, 'page', { ...first.ports, run }, stop.signal)).rejects.toThrow('Stopped');
    // What was under way when it stopped is not taken for finished.
    expect(kept.size).toBe(3);
    const next = desk({ kept }), { rows } = await runSet(job, 'page', next.ports, on());
    expect(next.ran).toHaveLength(2); expect(rows.every(({ state }) => state === 'good')).toBe(true);
  });
  it.each(['small', 'look', 'run'] as const)('leaves one photo alone that is gone at any moment, and makes the others: %s', async (where) => {
    const nine = Array.from({ length: 9 }, (_, n) => `${(n + 1).toString()}.jpg`), { rows: whole } = await runSet({ ...job, files: nine }, 'page', desk().ports, on());
    expect(whole.every(({ state }) => state === 'good')).toBe(true);
    for (let from = 0; from < 40; from += 1) for (const gone of ['1.jpg', '5.jpg']) {
      let calls = 0;
      const { ports } = desk(), is = (name: string): void => { if ((calls += 1) > from && name === gone) throw new PhotoGone(name); };
      const mine: SetPorts = { ...ports, ...(where === 'small' ? { small: async (one, edge) => { await Promise.resolve(); if ('name' in one) is(one.name); return ports.small(one, edge); } } : where === 'look' ? { look: async (all, ...more) => { await Promise.resolve(); for (const { name } of all) is(name); return ports.look(all, ...more); } } : { run: async (program, name, ...more) => { await Promise.resolve(); is(name); return ports.run(program, name, ...more); } }) };
      const { rows } = await runSet({ ...job, files: nine }, 'page', mine, on()), others = rows.filter(({ name }) => name !== gone), one = rows.find(({ name }) => name === gone)!;
      expect(others.map(({ state }) => state)).toEqual(others.map(() => 'good'));
      if (one.state !== 'good') expect(one).toMatchObject({ state: 'alone', why: 'it could not be read', kept: null });
    }
  });
  it('does not blame the photos when the cutter fails for most of them', async () => {
    const busy = { not: 'busy' as const, facts: null, product: null }, most = desk({ know: { '1.jpg': busy, '2.jpg': busy, '3.jpg': busy } }), one = desk({ know: { '1.jpg': busy } });
    await expect(runSet(job, 'page', most.ports, on())).rejects.toMatchObject({ code: 'too-busy' });
    expect((await runSet(job, 'page', one.ports, on())).rows.map(({ state }) => state)).toEqual(['alone', 'good', 'good', 'good', 'good']);
  });
  it.each([['look', 'check', 'nobody has looked at it'], ['cut', 'check', 'nobody has looked at its cut closely'], ['sort', 'good', ''], ['own', 'check', 'the lid is gone']])('loses no set for one question that nobody answers: %s', async (which, state, why) => {
    const none = (): never => { throw new Unanswered('Claude gave no whole answer.'); };
    const { ports } = desk({ ask: ({ for: what, words }) => { if (what === which) none(); return which === 'own' && what === 'look' ? JSON.stringify([1, 2, 3].map((n) => ({ n, ok: words.includes('1 row') || n > 1, see: 'the lid is gone', bad: 3 }))) : undefined; } });
    const { rows } = await runSet({ ...job, files: files.slice(0, 3) }, 'page', which === 'cut' ? { ...ports, look: () => Promise.reject(new Unanswered('late')) } : { ...ports, ask: async (...all) => ports.ask(...all) }, on());
    expect(rows[0]).toMatchObject({ state, why });
  });
  it('makes a set of photos of which none could be cut out by itself, once they have a box', async () => {
    const unsure = Object.fromEntries(files.map((name) => [name, { not: 'unsure' as const, product: null }])), box = ({ for: what }: SetAsk): string | undefined => (what === 'own' ? '{"box": [1, 1, 7, 7]}' : undefined), { asked, ports } = desk({ know: unsure, ask: box });
    expect((await runSet(job, 'page', ports, on())).rows.map(({ state }) => state)).toEqual(files.map(() => 'good')); expect(asked.filter((one) => one === 'own')).toHaveLength(5);
    await expect(runSet(job, 'page', desk({ know: unsure }).ports, on())).rejects.toMatchObject({ code: 'none-fit' });
  });
  it('hands over what is made when nothing more may be asked, and begins nothing without a program', async () => {
    const within = (most: number): { ports: SetPorts; count: () => number } => { let asks = 0; const { ports } = desk(), pay = (): void => { if (asks >= most) throw new SetError('limit', 'enough'); asks += 1; }; return { count: () => asks, ports: { ...ports, ask: async (...all) => { await Promise.resolve(); pay(); return ports.ask(...all); }, look: async (...all) => { await Promise.resolve(); pay(); return ports.look(...all); } } }; };
    for (let most = 0; most < 9; most += 1) {
      const { count, ports } = within(most), end = await runSet(job, 'page', ports, on()).catch((error: unknown) => error);
      expect(count()).toBeLessThanOrEqual(most);
      if (end instanceof Error) { expect(end).toMatchObject({ code: 'limit' }); expect(most).toBeLessThan(4); continue; }
      const { rows, say } = end as Awaited<ReturnType<typeof runSet>>, isAll = rows.every(({ state }) => state === 'good');
      expect(rows.every(({ kept, state }) => kept !== null && state !== 'alone')).toBe(true); expect(say.includes('may cost')).toBe(!isAll);
    }
  });
  it('leaves a photo alone that is gone while the last sheet is made', async () => {
    const { ports } = desk(), small: SetPorts['small'] = async (one, edge) => { await new Promise((done) => { setTimeout(done, 3); }); if ('name' in one && one.name === '2.jpg') throw new PhotoGone('2.jpg'); return ports.small(one, edge); };
    expect((await runSet({ ...job, files: files.slice(0, 3) }, 'page', { ...ports, small }, on())).rows.map(({ state }) => state)).toEqual(['good', 'alone', 'good']);
  });
  it('keeps the fault that was named for the first cut when a second one is taken back', async () => {
    const { ports } = desk({ ask: ({ for: what, words }) => (what === 'own' ? '{"turn": 3}' : what === 'look' && words.includes('1 row') && isEven ? '[{"n":1,"ok":false,"see":"it is torn","bad":2}]' : undefined) });
    let isEven = false;
    const know: SetPorts['know'] = async (name, own, signal) => ({ ...await ports.know(name, own, signal), ...(own.even ? { doubt: PLAIN_DOUBT } : {}) }), look: SetPorts['look'] = (all) => Promise.resolve(all.map(({ name, own }) => ({ wrong: name === '1.jpg' && !own?.even ? 'the handle is missing' : null, isMended: false })));
    const { rows } = await runSet({ ...job, files: files.slice(0, 3) }, 'page', { ...ports, know, look, run: (program, name, how, signal) => { isEven = Boolean(how.own?.even); return ports.run(program, name, how, signal); } }, on());
    expect(rows[0]).toMatchObject({ state: 'check' });
  });
  it('keeps a fault that was named, and a picture that was made, when the next question gets no answer', async () => {
    const none = (): never => { throw new Unanswered('late'); }, bad = '[{"n":1,"ok":false,"see":"the lid is gone","bad":3},{"n":2,"ok":true},{"n":3,"ok":true}]', few = { ...job, files: files.slice(0, 3) };
    const named = desk({ ask: ({ for: what, words }) => (what === 'own' || (what === 'look' && words.includes('1 row')) ? none() : what === 'look' ? bad : undefined) }).ports;
    expect((await runSet(few, 'page', { ...named, ask: async (...all) => named.ask(...all) }, on())).rows[0]).toMatchObject({ state: 'check', why: 'the lid is gone', kept: '1.jpg.jpg' });
    const { ports } = desk({ ask: ({ for: what, words }) => (what === 'own' ? none() : what === 'look' && words.includes('1 row') ? '[{"n":1,"ok":false,"see":"its rim is ragged","bad":2}]' : undefined) }), know: SetPorts['know'] = async (name, own, signal) => ({ ...await ports.know(name, own, signal), ...(name !== '1.jpg' ? {} : own.even ? { doubt: PLAIN_DOUBT } : { not: 'unsure' as const, product: null }) });
    expect((await runSet({ ...few, files }, 'page', { ...ports, know, ask: async (...all) => ports.ask(...all) }, on())).rows[0]).toMatchObject({ state: 'check', kept: '1.jpg.own.jpg' });
  });
  it('asks nothing more for a set once one question has failed', async () => {
    let asks = 0;
    const many = Array.from({ length: 120 }, (_, n) => `${n.toString()}.jpg`), { ports } = desk(), ask: SetPorts['ask'] = async (...all) => { asks += 1; if (asks === 1) throw new Error('It took too long.'); await new Promise((done) => { setTimeout(done, 1); }); return ports.ask(...all); };
    await expect(runSet({ ...job, files: many }, 'page', { ...ports, ask }, on())).rejects.toThrow('too long');
    await new Promise((done) => { setTimeout(done, 40); });
    expect(asks).toBeLessThanOrEqual(4);
  });
  it('gives a photo that came out wrong one more try of its own, and keeps the better one', async () => {
    let looks = 0;
    const { ports, asked } = desk({ ask: ({ for: what, words }) => { if (what === 'own') return '{"box": [1, 1, 7, 7], "turn": 3}'; if (what !== 'look') return undefined; looks += 1; return looks <= 2 ? '[{"n":1,"ok":false,"see":"the handle is missing","bad":3},{"n":2,"ok":true},{"n":3,"ok":true}]' : words.includes('1 row') ? '[{"n":1,"ok":true}]' : undefined; } });
    // One lot of looks after the other, so that the first answer is for the first three.
    const { rows } = await runSet({ ...job, files: files.slice(0, 3) }, 'page', ports, on());
    expect(asked.filter((one) => one === 'own')).toHaveLength(1); expect(rows[0]).toMatchObject({ state: 'good', kept: '1.jpg.own.jpg', own: { turn: 3 } });
  });
  it('calls nothing good that the close look at its cut has found wrong, though the sheet of three has not', async () => {
    const { ports } = desk(), look: SetPorts['look'] = (all) => Promise.resolve(all.map(({ name }) => ({ wrong: name === '2.jpg' ? 'the right drum is missing' : null, isMended: false })));
    const { rows } = await runSet(job, 'page', { ...ports, look }, on());
    expect(rows.map(({ state }) => state)).toEqual(['good', 'check', 'good', 'good', 'good']); expect(rows[1]!.why).toBe('the right drum is missing');
  });
  it('lets one ok of the look alone wipe out no bad of the look at three', async () => {
    const said = (bad: number): Promise<Awaited<ReturnType<typeof runSet>>['rows']> => {
      const { ports } = desk({ ask: ({ for: what, words }) => (what === 'own' ? '{"turn": 3}' : what === 'look' && words.includes('3 rows') ? `[{"n":1,"ok":false,"see":"only the siphon is left","bad":${bad.toString()}},{"n":2,"ok":true},{"n":3,"ok":true}]` : undefined) });
      return runSet({ ...job, files: files.slice(0, 3) }, 'page', ports, on()).then(({ rows }) => rows);
    };
    expect((await said(3))[0]).toMatchObject({ state: 'check', why: 'only the siphon is left' });
    // A small one may be the fault of the row beside it: it goes when two looks at this one alone, the second told of it, see nothing.
    expect((await said(2))[0]).toMatchObject({ state: 'good' });
  });
  it('knows by measure that most of a thing was lost, whatever the looks say', async () => {
    const { ports } = desk({ know: { '2.jpg': { isMostLost: true } } });
    const { rows } = await runSet(job, 'page', ports, on());
    expect(rows.map(({ state }) => state)).toEqual(['good', 'check', 'good', 'good', 'good']); expect(rows[1]!.why).toContain('most of the product');
  });
  it('measures how much of its thing a cut has, and says nothing on a ground that is not plain', () => {
    const { cover, picture } = photo({ box: [100, 100, 300, 340], shade: 0.3 }), part = cover.map((v, p) => (p % 400 < 150 && p < 400 * 220 ? v : 0)), busy = { ...picture, data: picture.data.map((v, i) => (i % 4 === 3 ? v : (Math.floor(i / 160) % 2 ? 30 : v))) };
    expect(shareOfThing(picture, cover)).toBeGreaterThan(0.9); expect(shareOfThing(picture, part)).toBeLessThan(0.3); expect(shareOfThing(busy, cover)).toBeNull();
  });
  it('keeps the fault of a cut that the second try did not touch, whatever a second look would say', async () => {
    let looks = 0;
    const { ports } = desk({ ask: ({ for: what }) => (what === 'own' ? '{"turn": 8}' : undefined) }), look: SetPorts['look'] = (all) => { looks += 1; return Promise.resolve(all.map(({ name }) => ({ wrong: name === '1.jpg' && looks < 3 ? 'only the print on its cover was cut out' : null, isMended: false }))); };
    const { rows } = await runSet(job, 'page', { ...ports, look }, on());
    expect(rows[0]).toMatchObject({ state: 'check', why: 'only the print on its cover was cut out' }); expect(looks).toBe(2);
  });
  it('shows the person a cut made along the color of its ground, though both looks like it', async () => {
    const { ports } = desk({ know: { '3.jpg': { doubt: BY_GROUND } } });
    expect((await runSet(job, 'page', ports, on())).rows.map(({ state }) => state)).toEqual(['good', 'good', 'check', 'good', 'good']);
  });
  it('makes a photo only when the look at its cut is over, so that it is made once, with the mended cut', async () => {
    let isOver = false;
    const { ports, ran } = desk(), early: string[] = [], look: SetPorts['look'] = async (all) => { await new Promise((resolve) => { setTimeout(resolve, 5); }); isOver = true; return all.map(({ name }) => ({ wrong: null, isMended: name === '1.jpg' })); };
    await runSet({ ...job, files: files.slice(0, 3) }, 'page', { ...ports, look, run: (...all) => { if (!isOver) early.push(all[1]); return ports.run(...all); } }, on());
    expect(early).toEqual([]); expect(ran).toHaveLength(3);
  });
  it('neither makes nor asks again where the look has named the fault and the second try leaves the cut as it was', async () => {
    const { asked, ports, ran } = desk({ ask: ({ for: what }) => (what === 'own' ? '{"turn": 8}' : undefined) }), look: SetPorts['look'] = (all) => Promise.resolve(all.map(({ name }) => ({ wrong: name === '1.jpg' ? 'the handle is missing' : null, isMended: false })));
    const { rows } = await runSet({ ...job, files: files.slice(0, 3) }, 'page', { ...ports, look }, on());
    expect(rows[0]).toMatchObject({ state: 'check', why: 'the handle is missing', own: null, kept: '1.jpg.jpg' }); expect(ran).toHaveLength(3); expect(asked.filter((one) => one === 'look')).toHaveLength(1);
  });
  it('asks the second look at a new cut as a new question', async () => {
    const { ports } = desk({ ask: ({ for: what }) => (what === 'own' ? '{"box": [1, 1, 7, 7]}' : undefined) }), looks: string[] = [], look: SetPorts['look'] = (all, _signal, isAgain) => { looks.push(`${all.map(({ name }) => name).join(' ')}${isAgain ? ' again' : ''}`); return Promise.resolve(all.map(({ name, own }) => ({ wrong: name === '1.jpg' && !own ? 'the handle is missing' : null, isMended: false }))); };
    expect((await runSet({ ...job, files: files.slice(0, 3) }, 'page', { ...ports, look }, on())).rows[0]).toMatchObject({ state: 'good', kept: '1.jpg.own.jpg' });
    expect(looks).toEqual(['1.jpg 2.jpg 3.jpg', '1.jpg', '1.jpg again']);
  });
  it('looks again only at the cuts that passed and that the cutter doubts, and believes the second look', async () => {
    const { ports } = desk({ know: { '1.jpg': { doubt: 'One place in it has the color of the ground.' }, '2.jpg': { doubt: BY_GROUND }, '4.jpg': { doubt: 'It may be ragged.' } } }), again: string[] = [], look: SetPorts['look'] = (all, _signal, isAgain) => Promise.resolve(all.map(({ name }) => { if (isAgain) again.push(name); return { wrong: name === '4.jpg' || (isAgain && name === '1.jpg') ? 'old ground is left in its gap' : null, isMended: false }; }));
    const { rows } = await runSet(job, 'page', { ...ports, look }, on());
    expect(again).toEqual(['1.jpg']); expect(rows.map(({ state }) => state)).toEqual(['check', 'check', 'good', 'check', 'good']);
  });
  it('makes nothing of a new cut that has a fault again', async () => {
    const own = ({ for: what }: SetAsk): string | undefined => (what === 'own' ? '{"box": [1, 1, 7, 7]}' : undefined), few = { ...job, files: files.slice(0, 3) }, { ports, ran } = desk({ ask: own }), looks: boolean[] = [];
    const look: SetPorts['look'] = (all, _signal, isAgain = false) => Promise.resolve(all.map(({ fault, name, own: how }) => { expect(fault).toBe(isAgain ? 'the handle is missing' : undefined); if (how) looks.push(isAgain); return { wrong: name === '1.jpg' && (!how || isAgain) ? 'the handle is missing' : null, isMended: false }; }));
    const { rows } = await runSet(few, 'page', { ...ports, look }, on());
    expect(looks).toEqual([false, true]); expect([...ran].sort()).toEqual(['1.jpg', '2.jpg', '3.jpg']); expect(rows[0]).toMatchObject({ state: 'check', kept: '1.jpg.jpg' });
  });
  it('gives a photo its second try while others are still made', async () => {
    const own = ({ for: what }: SetAsk): string | undefined => (what === 'own' ? '{"box": [1, 1, 7, 7]}' : undefined), { ports } = desk({ ask: own }), order: string[] = [];
    let goOn: () => void = () => undefined;
    const second = new Promise<void>((resolve) => { goOn = resolve; });
    // The last photo comes only when the first one has had its second try: whoever waits for all of them first never ends.
    const run: SetPorts['run'] = async (...all) => { const [, name, { own: how }] = all; if (name === '5.jpg') await second; order.push(`${name}${how ? ' again' : ''}`); if (how) goOn(); return ports.run(...all); };
    const look: SetPorts['look'] = (all) => Promise.resolve(all.map(({ name, own: how }) => ({ wrong: name === '1.jpg' && !how ? 'the handle is missing' : null, isMended: false })));
    const { rows } = await runSet(job, 'page', { ...ports, look, run }, on());
    expect(order.at(-1)).toBe('5.jpg'); expect(order).toContain('1.jpg again'); expect(rows.map(({ state }) => state)).toEqual(['good', 'good', 'good', 'good', 'good']);
  });
  it('asks for no other program and keeps no fault when only the Mac was too busy', async () => {
    const busy = desk({ run: () => Promise.resolve({ made: null, why: 'too busy', isProgram: false, isMac: true }) });
    await expect(runSet(job, 'page', busy.ports, on())).rejects.toThrow('too busy');
    expect(busy.asked.filter((one) => one === 'program')).toHaveLength(1); expect(busy.kept.size).toBe(0);
  });
  it('gives one product among other things its box before the program is written', async () => {
    const how: unknown[] = [], { asked, ports } = desk({ ask: ({ for: what }) => (what === 'sort' ? '[{"n":1,"is":"amid","what":"a soap"},{"n":2,"is":"product","what":"b"}]' : what === 'own' ? '{"box": [1, 1, 7, 7]}' : undefined) }), know: SetPorts['know'] = (name, own, signal) => { if (own.box) how.push([name, own]); return ports.know(name, own, signal); };
    const { rows } = await runSet({ ...job, files: files.slice(0, 2) }, 'page', { ...ports, know }, on());
    expect(asked.slice(0, 3)).toEqual(['sort', 'own', 'program']); expect(how).toEqual([['1.jpg', { box: { left: 50, top: 50, right: 350, bottom: 350 }, near: true }]]);
    expect(rows.map(({ state }) => state)).toEqual(['good', 'good']);
  });
  it('does not call right what nobody has looked at', async () => {
    const { rows } = await runSet(job, 'page', desk({ ask: ({ for: what }) => (what === 'look' ? 'I cannot see that.' : undefined) }).ports, on());
    expect(rows.every(({ state }) => state === 'check')).toBe(true);
  });
  it('asks once more when an answer cannot be read', async () => {
    let looks = 0;
    const { rows } = await runSet({ ...job, files: files.slice(0, 3) }, 'page', desk({ ask: ({ for: what }) => (what === 'look' && (looks += 1) === 1 ? 'The first one is fine.' : undefined) }).ports, on());
    expect(looks).toBe(2); expect(rows.every(({ state }) => state === 'good')).toBe(true);
  });
});

it('shows its writer the photos that differ most, and always the same ones', () => {
  const all = [...['a', 'b', 'c', 'd'].map((name) => known(name)), known('tall', { product: { width: 60, height: 300, brightness: 0.3, stands: 1, pieces: 1 } }), known('dark', { facts: factsOf({ box: [100, 100, 300, 340], ground: 20 }) })], three = threeThatDiffer(all);
  expect(three).toContain('tall'); expect(three).toContain('dark'); expect(threeThatDiffer(all)).toEqual(three);
});
it('takes a small change only within its limits', () => {
  expect(ownIn('Here: {"turn": 90, "size": 5, "box": [10, 10, 100, 9999]}', { width: 1000, height: 800 }, 2)).toEqual({ own: { turn: 15, size: 1.3, box: { left: 20, top: 20, right: 200, bottom: 800 } } });
  expect(ownIn('nothing', { width: 10, height: 10 }, 1)).toBeNull();
});

describe('the product alone', () => {
  const wide = 200, tall = 160, ground = [250, 250, 250] as const;
  /** A cream box on light paper, open in the middle like a ring; the model saw only its dark left half. */
  const photo: Pixels = { width: wide, height: tall, data: new Uint8ClampedArray(wide * tall * 4).fill(255) }, half = new Uint8Array(wide * tall);
  for (let y = 0; y < tall; y += 1) for (let x = 0; x < wide; x += 1) {
    const p = y * wide + x, isBox = x >= 40 && x < 160 && y >= 30 && y < 130, isHole = x >= 60 && x < 80 && y >= 60 && y < 100;
    photo.data.set(isBox && !isHole ? (x < 90 || y < 34 || x > 155 ? [90, 60, 40] : [245, 232, 200]) : ground, p * 4);
    half[p] = isBox && !isHole && (x < 90 || y < 34 || x > 155) ? 255 : 0;
  }
  it('gets back its light parts, also where they are open to the side, and keeps its real openings', () => {
    const cover = withoutFalseHoles(half, photo, ground);
    expect(cover[80 * wide + 120]).toBe(255); expect(cover[80 * wide + 70]).toBe(0); expect(cover[80 * wide + 180]).toBe(0);
    expect(withoutFalseHoles(half, photo, null, true)[80 * wide + 70]).toBe(255);
  });
  it('is what the photo brings along, when somebody has cut it out already', async () => {
    const cutOut: Pixels = { ...photo, data: photo.data.slice() };
    for (let p = 0; p < half.length; p += 1) if (p % wide < 40 || p % wide >= 160 || p < 30 * wide || p >= 130 * wide) cutOut.data[p * 4 + 3] = 0;
    // The model saw only half of it.
    const { cover, facts } = await knowPhoto('a.png', 'a', cutOut, half);
    expect(cover[80 * wide + 120]).toBe(255); expect(cover[10 * wide + 10]).toBe(0); expect(facts).toMatchObject({ not: null, product: { width: 120, height: 100 } });
  });
  it('keeps its colors when the paper is colored and not the light', () => {
    expect(evenLightOf([231, 255, 255], true, [255, 255, 255])).toEqual([1, 1, 1]);
    const [r, , b] = evenLightOf([230, 218, 200], true, [240, 226, 205]);
    expect(b).toBeGreaterThan(r);
  });
  it('gets a little room, and goes to the end of the photo when it nearly lies there', () => {
    expect(roomAround({ left: 6, top: 40, right: 100, bottom: 90 }, { width: wide, height: tall })).toEqual({ left: 0, top: 34, right: 106, bottom: 96 });
  });
});

describe('a set side by side', () => {
  it('asks about the same parts in whatever order the photos are ready', async () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f'], parts: string[] = [], { all, ready } = partsInOrder(names, 2, (name) => name !== 'b', (part) => { parts.push(part.join('')); return Promise.resolve(); });
    for (const name of ['d', 'a', 'f', 'b']) ready(name);
    expect(parts).toEqual([]);
    ready('c');
    expect(parts).toEqual(['ac']);
    ready('e');
    await all();
    expect(parts).toEqual(['ac', 'de', 'f']);
  });
  it('lets one in at a time where it matters, and is not held up by one that never comes', async () => {
    const turns = oneAfterAnother(), first = turns(), never = turns(), second = turns(), seen: string[] = [];
    await first.turn();
    const waits = second.turn().then(() => { seen.push('second'); });
    never.end();
    await Promise.resolve();
    expect(seen).toEqual([]);
    first.end();
    await waits;
    expect(seen).toEqual(['second']);
  });
  it('gives each program a box that no other one has, and a small Mac only one', async () => {
    const GB = 1024 ** 3, busy = new Set<string>(), inBox = oneOf(['first', 'second', 'third']);
    let most = 0;
    const work = (fails: boolean) => async (box: string): Promise<void> => { expect(busy.has(box)).toBe(false); busy.add(box); most = Math.max(most, busy.size); await new Promise((done) => { setTimeout(done, 1); }); busy.delete(box); if (fails) throw new Error('no'); };
    await Promise.allSettled(Array.from({ length: 20 }, (_, n) => inBox(work(n % 3 === 0))));
    expect(most).toBe(3);
    expect(busy.size).toBe(0);
    expect([8, 16, 32, 48, 64, 96, 192].map((memory) => boxesAtOnce(memory * GB))).toEqual([1, 1, 1, 2, 2, 4, 4]);
  });
  it('cuts out two photos at once on a small Mac, and never so many that a set fills a large one', () => {
    const GB = 1024 ** 3;
    expect(sideBySide(4, 8 * GB)).toEqual({ cuts: 2, asks: 4 });
    expect(sideBySide(10, 16 * GB)).toEqual({ cuts: 2, asks: 4 });
    expect(sideBySide(18, 48 * GB)).toEqual({ cuts: 3, asks: 6 });
    expect(sideBySide(30, 96 * GB)).toEqual({ cuts: 3, asks: 12 });
    expect([8, 16, 18, 24, 96].map((memory) => desksAtOnce(memory * GB))).toEqual([2, 2, 3, 4, 4]);
  });
});

it('takes a box that grazes the found product out past its edge, and leaves a side that is meant to cut something off', () => {
  // Found from 200 to 800 across and 100 to 900 down, with a stand below the product.
  const found = { width: 1000, height: 1000, facts: { ...USUAL, box: { left: 0.2, top: 0.1, right: 0.8, bottom: 0.9 } } };
  expect(withEdges({ box: { left: 190, top: 100, right: 795, bottom: 820 }, even: true }, found)).toEqual({ box: { left: 190, top: 100, right: 810, bottom: 820 }, even: true });
});
