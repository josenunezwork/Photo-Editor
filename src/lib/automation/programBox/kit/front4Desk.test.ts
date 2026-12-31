/** The desk under front 4: what leaves a program, each picture once, and which of its words are for the owner. */
import { expect, it } from 'vitest';

import { KEPT_LIST, lineKeyIn, nameOfOut, type KeptSaid } from '@/lib/automation/programBox/keptNames';

import { at, isGreen, ran, shelfOf, type One } from './lines.harness';
import { fill } from './pictures';

const text = (one: One): KeptSaid => JSON.parse(new TextDecoder().decode(one.bytes)) as KeptSaid;
/** Each picture that a program left at the desk, with the file it is for. */
const left = async (program: string, files: Record<string, unknown> = { [KEPT_LIST]: [] }): Promise<{ readonly all: [string, string | undefined][]; readonly pictures: One[]; readonly said: string | null; readonly results: One[] }> => {
  const { results, said } = await ran(program, [], { front: 4, files }), pictures = results.filter(({ kind }) => kind === 'picture'), facts = new Map(results.filter((one) => one.kind === 'file' && lineKeyIn(nameOfOut(one.name) ?? '') === null).map((one) => [nameOfOut((one as { name: string }).name), text(one)]));
  return { all: pictures.map((one) => { const name = nameOfOut((one as { name: string }).name)!, its = facts.get(name); return [name, its?.is === 'picture' ? its.facts.savedAs : undefined]; }), pictures, said: said()?.say ?? null, results };
};

it('keeps a line that nobody took as `result`, once, with `return` and without', async () => {
  for (const program of ["found[1].recolor('#2f8b46')", "return found[1].recolor('#2f8b46')", "return await found[1].recolor('#2f8b46')", "const one = found[1].recolor('#2f8b46'); return one", "photo.find(1).recolor('#2f8b46')", "return photo.find(1).recolor('#2f8b46')"]) {
    const { all, pictures } = await left(program);
    expect([program, all, isGreen(at(pictures[0]!, 100, 120))]).toEqual([program, [['result', undefined]], true]);
  }
});

it('keeps a picture that was saved once, under its name and with its file, returned or not', async () => {
  for (const line of ["found[1].recolor('#2f8b46').save('shop/mug.jpg')", "photo.light(0.2).save('shop/mug.jpg')"]) for (const program of [line, `return ${line}`, `return await ${line}`, `const one = await ${line}; return one`, `const one = ${line}; return one`, `const one = await ${line}; console.log(one.data[0]); return one`, `const one = await ${line}; return {width: one.width, height: one.height, data: one.data}`]) expect([program, (await left(program)).all]).toEqual([program, [['mug', 'shop/mug.jpg']]]);
  for (const program of ["return found[1].background('transparent').save('mug.jpg')", "const x = found[1].recolor('#2f8b46'); x.save('mug.jpg'); return x", "return photo.find(1).background('#ffffff', {size: [300, 300]}).text('Hello', {at: 'top'}).save('mug.jpg')"]) expect([program, (await left(program)).all]).toEqual([program, [['mug', 'mug.jpg']]]);
});

it('keeps both where what is returned is another picture than what was saved, or was only laid aside', async () => {
  expect((await left("photo.light(0.2).save('light.jpg'); return photo.light(-0.2)")).all).toEqual([['light', 'light.jpg'], ['result', undefined]]);
  expect((await left("const x = found[1].recolor('#2f8b46'); x.light(-0.4).save('dark.jpg'); return x")).all).toEqual([['dark', 'dark.jpg'], ['result', undefined]]);
  expect((await left("const one = await photo.light(0.2); keep('one', one); return one")).all.map(([name]) => name)).toEqual(['one', 'result']);
  expect((await left('photo.light(0.2); return photo.light(-0.2)')).all.map(([name]) => name)).toEqual(['result', 'result 2']);
  // What it keeps as its result itself is the result.
  expect((await left("keep('result', photo.light(0.2)); return photo.light(-0.2)")).all).toEqual([['result', undefined]]);
  expect((await left("photo.light(0.2).save('a.jpg'); photo.light(-0.2).save('b.jpg')")).all).toEqual([['a', 'a.jpg'], ['b', 'b.jpg']]);
});

it('takes a picture that the program made itself, and nothing where it only read', async () => {
  const own = await left('const one = await photo; for (let n = 0; n < one.data.length; n += 4) one.data[n] = 9; return one');
  expect([own.all, at(own.pictures[0]!, 5, 5)[0]]).toEqual([[['result', undefined]], 9]);
  for (const program of ['const one = await photo; console.log(one.width)', 'const one = await photo.facts; console.log(one.width)', "return 'done'", 'return (await found[1].mask).box', 'const one = await photo.light(0.2); if (one.width > 5000) return photo.contrast(0.3)', 'const one = await photo.light(0.2); console.log(one.width)']) expect([program, (await left(program)).all]).toEqual([program, []]);
});

it('goes on from what was kept as the line it was, returned or not: it still knows its thing', async () => {
  const whole = (await left("found[1].recolor('#2f8b46').light(-0.4)")).pictures[0]!;
  for (const [first, name] of [["found[1].recolor('#2f8b46')", 'result'], ["return found[1].recolor('#2f8b46')", 'result'], ["found[1].recolor('#2f8b46').save('mug.jpg')", 'mug'], ["return found[1].recolor('#2f8b46').save('mug.jpg')", 'mug']] as const) {
    const { pictures: [next] } = await left(`kept('${name}').light(-0.4)`, shelfOf((await left(first)).results));
    expect([first, Buffer.compare(Buffer.from(next!.bytes), Buffer.from(whole.bytes))]).toEqual([first, 0]);
  }
});

it('goes on from what was saved, and its file name stays with that picture', async () => {
  const first = await left("found[1].recolor('#2f8b46').save('shop/mug.jpg')"), next = await left("kept('mug').light(-0.2)", shelfOf(first.results));
  expect(next.all).toEqual([['result', undefined]]);
  expect((await left("kept('mug').light(-0.2).save('mug-dark.jpg')", shelfOf(first.results))).all).toEqual([['mug-dark', 'mug-dark.jpg']]);
});

it('hears what a program says to the owner, and not what a line says of itself', async () => {
  const said = async (program: string): Promise<string | null> => (await left(program)).said;
  expect(await said("found[1].recolor('#2f8b46').save('mug.jpg'); say('It is green now.')")).toBe('It is green now.');
  expect(await said("found[1].recolor('#2f8b46').say('It is green now.')")).toBe('It is green now.');
  expect(await said("keep('n', 7); return found[1].recolor('#2f8b46').save('mug.jpg').say('It is green now.')")).toBe('It is green now.');
  expect(await said("found[1].recolor('#2f8b46').save('mug.jpg')")).toBeNull();
  expect((await ran("ask('Which logo?')", [], { front: 4, files: { [KEPT_LIST]: [] } })).said()).toMatchObject({ did: 'ask', say: 'Which logo?' });
  expect((await ran("refuse('There is no logo here.')", [], { front: 4, files: { [KEPT_LIST]: [] } })).said()).toMatchObject({ did: 'refuse' });
});

it('calls each result of several photos as its photo, and the one of a single photo `result`', async () => {
  const names = async (program: string, more: readonly string[]): Promise<[string, string | undefined][]> => (await left(program, { [KEPT_LIST]: [], ...Object.fromEntries(more.map((name) => [name, fill(320, 240, '#28a046')])) })).all, two = ['shop/b.jpg'];
  expect(await names('photos.forEach((one) => one.light(0.2))', two)).toEqual([['result-a', undefined], ['result-b', undefined]]);
  expect(await names("photos[0].light(0.2).save('mug.jpg'); photos[1].light(0.2)", two)).toEqual([['mug', 'mug.jpg'], ['result-b', undefined]]);
  expect(await names('photos.forEach((one) => one.light(0.2))', ['a.png', 'IMG (1).jpg'])).toEqual([['result-a', undefined], ['result-a 2', undefined], ['result-IMG -1-', undefined]]);
  expect(await names('photos[0].light(0.2)', two)).toEqual([['result', undefined]]);
});
