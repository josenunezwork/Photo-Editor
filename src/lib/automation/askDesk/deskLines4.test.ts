/** A desk whose programs are of front 4: what stays of them, and under which name. */
import { expect, it } from 'vitest';

import { at, deskWith } from './linesHere.harness';

const four = (): ReturnType<typeof deskWith> => deskWith(undefined, undefined, { front: 4 });

it('keeps what a program of front 4 gives back, what its last line made, and what a line saves', async () => {
  for (const program of ["found[1].recolor('#7c1f2b');", "return found[1].recolor('#7c1f2b');", "return await found[1].recolor('#7c1f2b');"]) {
    const desk = await four(), { answer, isError, words } = await desk.run(program), [r, , b] = at(desk, 100, 120);
    expect([program, isError, answer, r! > b!]).toEqual([program, undefined, undefined, true]);
    expect(words).toContain('Kept: result');
  }
  for (const program of ["found[1].recolor('#7c1f2b').save('mug.jpg');", "return found[1].recolor('#7c1f2b').save('mug.jpg');", "photo.light(0.2).save('mug.jpg');"]) expect([program, (await (async () => { const desk = await four(); await desk.run(program); return desk.madeResults(); })())]).toEqual([program, ['mug']]);
  // Code of its own: what it returns is the result, and the photo it only read is none.
  const own = await four();
  await own.run('const one = await photo; for (let n = 0; n < one.data.length; n += 4) one.data[n] = 9; return one;');
  expect([own.madeResults(), at(own, 5, 5)[0]]).toEqual([['result'], 9]);
  const read = await four();
  await read.run('const one = await photo; console.log(one.width);');
  expect(read.madeResults()).toEqual([]);
  const desk = await four(), { words } = await desk.run("found[1].recolor('#7c1f2b').save('shop/mug.jpg');");
  expect(words).toContain('Saved for the owner, who gets it when it is handed in: shop/mug.jpg.');
  expect([desk.saved(), desk.madeResults(), desk.savedAs('mug')]).toEqual([['mug'], ['mug'], 'shop/mug.jpg']);
  // It goes on as the line it was, and the file keeps its name only where it is saved again.
  await desk.run("kept('mug').light(-0.2);");
  expect([desk.savedAs('mug'), desk.savedAs('result'), desk.pictures.has('result')]).toEqual(['shop/mug.jpg', undefined, true]);
});

it('hears what a program of front 4 says to the owner, and not what a line says of itself', async () => {
  const said = async (program: string) => (await (await four()).run(program)).answer ?? null;
  expect(await said("found[1].recolor('#7c1f2b').save('mug.jpg'); say('It is red now.');")).toMatchObject({ did: 'done', say: 'It is red now.' });
  expect(await said("found[1].recolor('#7c1f2b').say('It is red now.');")).toMatchObject({ did: 'done', say: 'It is red now.' });
  expect(await said("found[1].recolor('#7c1f2b').save('mug.jpg');")).toBeNull();
  expect(await said("ask('Which logo?');")).toMatchObject({ did: 'ask', say: 'Which logo?' });
});

it('keeps a picture that a program of front 4 saves once, and hands that one over', async () => {
  for (const program of ["found[1].recolor('#7c1f2b').save('mug.jpg');", "return found[1].recolor('#7c1f2b').save('mug.jpg');", "const red = found[1].recolor('#7c1f2b'); red.save('mug.jpg'); return red;"]) {
    const desk = await four();
    await desk.run(program);
    expect([program, [...desk.pictures.keys()].filter((name) => !name.startsWith('found')), desk.madeResults(), desk.saved()]).toEqual([program, ['mug'], ['mug'], ['mug']]);
  }
});

it('a file that was asked to be light stays so at the desk, also when it is saved again as it is', async () => {
  const desk = await four(), pressed = (name: string): number | undefined => desk.pictures.get(name)?.facts.quality;
  await desk.run("const { width, height } = await photo; photo.fit([width, height], {weight: 6}).save('mug.jpg');");
  expect(pressed('mug')).toBeGreaterThan(1); expect(pressed('mug')).toBeLessThan(93);
  await desk.run("kept('mug').save('cup.jpg');");
  await desk.run("photo.light(0.2).save('pot.jpg');");
  expect([pressed('cup'), pressed('pot')]).toEqual([pressed('mug'), undefined]);
});
