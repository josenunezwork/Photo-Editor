/** The lines for another format, for several things in one picture and for a set, from the words of a program to the files that it saves. */
import { beforeAll, expect, it } from 'vitest';

import { photos, plain, run } from '@/lib/automation/askRoad/kitRun.harness';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

const noTools = { answer: () => Promise.reject(new Error('none')) } as unknown as ProgramBoxTools;
type Saved = Readonly<Record<'height' | 'width', number>> & { readonly name: string; readonly bytes: Uint8Array };
const saved = async (program: string, names = ['jar.jpg', 'tin.jpg']): Promise<{ readonly files: Record<string, readonly [number, number]>; readonly red: readonly number[]; readonly said: string }> => {
  const { answer, results } = await run(program, noTools, names), all = results as unknown as Saved[];
  return { files: Object.fromEntries(all.map(({ height, name, width }) => [name, [width, height]])), red: all.map(({ bytes }) => { let sum = 0; for (let at = 0; at < bytes.length; at += 4) if (bytes[at]! - bytes[at + 1]! > 90) sum += 1; return sum; }), said: answer?.say ?? '' };
};
const JAR = '[[160, 80], [240, 80], [240, 260], [160, 260]]', TIN = '[[140, 160], [280, 160], [280, 240], [140, 240]]';
beforeAll(() => {
  for (const [name, left, top, right, bottom] of [['jar.jpg', 160, 80, 240, 260], ['tin.jpg', 140, 160, 280, 240]] as const) {
    const photo = plain(480, 360, 210);
    for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) photo.data.set([180, 30, 30], (y * 480 + x) * 4);
    photos[name] = photo;
  }
});

it('one line gives a file for each format, and the thing is whole in all of them', async () => {
  const { files, red, said } = await saved("open('jar.jpg').fit(['4:5', 'square', [600, 400]])");
  expect(Object.keys(files)).toEqual(['jar-4x5.jpg', 'jar-square.jpg', 'jar-600x400.jpg']);
  expect(files['jar-600x400.jpg']).toEqual([600, 400]);
  expect(red.slice(0, 2)).toEqual([80 * 180, 80 * 180]);
  expect(said).toContain('3 formats');
});
it('what the line is for goes along into the new format', async () => {
  const { red } = await saved(`open('jar.jpg').find('the jar', ${JAR}).fit('square').color('#1d3f8a')`);
  expect(red[0]).toBeLessThan(80 * 180 * 0.02);
});
it('a list of formats comes last', async () => { await expect(saved("open('jar.jpg').fit(['4:5', 'square']).light(0.3)")).rejects.toMatchObject({ detail: expect.stringContaining('comes last') as unknown }); });
it('several things on one picture, true to size', async () => {
  const { files, red } = await saved(`together([open('jar.jpg').find('the jar', ${JAR}), open('tin.jpg').find('the tin', ${TIN})], {size: [900, 600], tall: [18, 8]}).save('both.jpg')`);
  expect(files).toEqual({ 'both.jpg': [900, 600] });
  expect(red[0]).toBeGreaterThan(80 * 180);
});
it('a set stands on pictures of one size, each alone and saved by itself', async () => {
  const { files } = await saved(`[['jar.jpg', ${JAR}], ['tin.jpg', ${TIN}]].forEach(([name, at]) => open(name).find('the thing', at).stand({size: [500, 500]}))`);
  expect(files).toEqual({ 'jar-new.jpg': [500, 500], 'tin-new.jpg': [500, 500] });
});
it('the program goes on with them in its own code', async () => {
  const { files } = await saved("const wide = await open('jar.jpg').fit('wide'); savePicture(resize(wide, {width: 160, height: 90, fit: 'stretch'}), 'small.jpg')");
  expect(files).toEqual({ 'small.jpg': [160, 90] });
});
it('waits for no cut: what stands in for one that is still being made is set down like it', async () => {
  const { files } = await saved("const box = {...fill(80, 120, '#777777'), foot: 120, name: 'the jar', cutOff: []}; savePicture(stand([box, box], {size: [400, 400]})[1], 'one.jpg'); savePicture(await together([box, box], {size: [600, 400]}), 'two.jpg')");
  expect(files).toEqual({ 'one.jpg': [400, 400], 'two.jpg': [600, 400] });
});

it('does not save unlike things side by side while nobody said how tall they are', async () => {
  await expect(saved(`together([open('jar.jpg').find('the jar', ${JAR}), open('tin.jpg').find('the tin', ${TIN})]).save('both.jpg')`)).rejects.toMatchObject({ detail: expect.stringContaining('tall: [') as unknown });
});
