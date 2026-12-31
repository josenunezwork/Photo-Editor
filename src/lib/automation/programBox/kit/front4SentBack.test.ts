/** What sent programs of front 4 back in the second comparison, on 84 wishes that no builder had seen: each way of writing it does its job now, or says how it is written. */
import { expect, it } from 'vitest';

import { at, made, type One, type Start } from './lines.harness';
import { cut, fill, type Picture } from './pictures';

const FOUR: Start = { front: 4 }, refused = async (program: string, says: string | RegExp, start: Start = FOUR): Promise<void> => { await expect(made(program, [], start), program).rejects.toThrow(says); };
const picture = (all: readonly One[]): One => all.filter(({ kind }) => kind === 'picture').at(-1)!;
/** Nobody knows which file the found things are of. */
const UNKNOWN = { '~kept/found1.json': { is: 'value' } };
const logo: Picture = { ...cut(fill(40, 20, '#28a046'), { left: -20, top: -20, right: 60, bottom: 40 }), left: 0, top: 0 };

it('`photo` is the one photo beside a logo or a cut out thing, and with two photos it says what to write', async () => {
  for (const line of ["photo.light(0.3).save('a.png')", "photo.place(px.pad(px.resize(await open('logo.png'), 30), 4, '#ffffff'), {at: [20, 20, 60, 50]}).save('a.png')"]) {
    const all = await made(line, [], { ...FOUR, files: { ...UNKNOWN, 'logo.png': logo } });
    expect([all.length, (picture(all) as One & { width: number }).width], line).toEqual([1, 320]);
  }
  await refused('photo.light(0.3)', "There are 2 photos, and `photo` is none of them: name one, open('a.jpg'), or take `photos`, all of them.", { ...FOUR, files: { ...UNKNOWN, 'b.png': fill(320, 240, '#c8c8c4') } });
  await refused('photo.light(0.3)', "There are 2 photos: open('a.jpg') is one of them, and photos are all.", { front: 3, files: { ...UNKNOWN, 'logo.png': logo } });
});

it('a spot on a pattern is refused in the words of a line', async () => {
  const files = { 'a.jpg': { ...fill(320, 240, '#c8c8c4'), left: 0, top: 0, data: fill(320, 240, '#c8c8c4').data.map((one, n) => (n % 4 === 3 ? 255 : (Math.floor(n / 4) * 7919) % 255)) } };
  for (const line of ['photo.find([200, 120], {apart: 4}).light(0.3)', 'photo.find([200, 120]).light(0.3)']) {
    const why = await made(line, [], { ...FOUR, files }).then(() => 'none', (error: unknown) => (error as Error).message);
    expect(why, line).not.toMatch(/none|flood|cutOut/u);
    expect(why, line).toContain('photo.find(');
  }
});
