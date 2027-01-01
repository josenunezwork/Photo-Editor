import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import type { Picture } from './pictures';

interface Layer { picture(): Picture }
interface Doc { add(picture: Picture, how?: { name?: string; left?: number; top?: number }): Layer; draw(): Picture; saveCopy(name: string): void }
interface Names {
  newFile(size: { width: number; height: number }): Doc;
  openFile(name: string): Promise<Doc>;
  fill(width: number, height: number, color: string): Picture;
  shadow(thing: Picture, how?: { toRight?: number }): Picture;
  savePicture(picture: Picture, path: string): void;
  together(things: readonly Picture[], how?: object): Promise<Picture & { parts: { things: readonly Picture[]; shadows: readonly Picture[] } }>;
}
const PAGE = { width: 900, height: 500 };
function box(files: Readonly<Record<string, Uint8Array>> = {}): { readonly folder: KitFolder; readonly kit: Names; readonly printed: string[] } {
  const printed: string[] = [], folder = { names: Object.keys(files), open: null, results: [], letters: () => null, print: (line) => { printed.push(line); }, read: (name) => Promise.resolve(files[name] ? new Uint8Array(files[name]) : null), readLayer: () => Promise.reject(new Error('none')) } as KitFolder;
  return { folder, printed, kit: makeCommands(folder).names as unknown as Names };
}
/** A round pot, cut out, that is lighter on one side: -1 on the left, 1 on the right. */
function pot(name: string, side: number, left: number): Picture & { readonly name: string } {
  const width = 160, height = 220, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 2; y < height; y += 1) for (let x = 2; x < width - 2; x += 1) { const by = 0.7 + (x / width - 0.5) * 0.6 * side; data.set([220 * by, 150 * by, 110 * by, 255], (y * width + x) * 4); }
  return { width, height, left, top: 180, data, name };
}
/** How much more of a shadow lies on the right of its thing than on the left. */
function leansRight({ data, height, left, width }: Picture, thing: Picture): number {
  let sum = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const at = x + left - thing.left; if (at < 0 || at >= thing.width) sum += data[(y * width + x) * 4 + 3]! * (at < 0 ? -1 : 1); }
  return Math.sign(sum);
}

it('throws all shadows on one ground to one side, and whoever saves it hears that it has two lights', () => {
  const { kit, printed } = box(), doc = kit.newFile(PAGE), mug = pot('mug', -1, 120), bowl = pot('bowl', 1, 560);
  doc.add(kit.fill(PAGE.width, PAGE.height, '#eeeeea'), { name: 'Ground' });
  const [one, other] = [mug, bowl].map((thing) => { const laid = doc.add(kit.shadow(thing), { name: 'Shadow' }).picture(); doc.add(thing, { name: thing.name }); return leansRight(laid, thing); });
  expect([leansRight(kit.shadow(bowl), bowl), one, other]).toEqual([-1, 1, 1]);
  kit.savePicture(doc.draw(), 'pair.png');
  expect(printed).toEqual([expect.stringMatching(/^Careful: in pair\.png “bowl” is lit from the right and “mug” from the left: .*Mirror one of them/u)]);
});

it('says nothing where both are lit from one side, leaves a shadow that was told where to fall, and moves none that was put somewhere', () => {
  const { kit, printed } = box(), doc = kit.newFile(PAGE), mug = pot('mug', -1, 120), jar = pot('jar', -1, 560);
  doc.add(kit.shadow(mug));
  const told = kit.shadow(jar, { toRight: -0.8 }), laid = doc.add(told, { left: told.left + 7, top: told.top }).picture();
  expect([leansRight({ ...laid, left: laid.left - 7 }, jar), laid.left]).toEqual([-1, told.left + 7]);
  const bowl = pot('bowl', 1, 560), own = kit.shadow(bowl), like = kit.shadow(bowl, { toRight: 0.8 });
  expect(doc.add(own, { left: own.left + 7 }).picture().left).toBe(like.left + 7);
  const alike = kit.newFile(PAGE);
  for (const one of [mug, jar]) { alike.add(kit.shadow(one)); alike.add(one); }
  kit.savePicture(alike.draw(), 'pair.png');
  expect(printed).toEqual([]);
});

it('takes the light of a file that was saved and opened again from the shadow that lies in it, and says it where another thing is lit from the other side', async () => {
  for (const [toRight, name, side] of [[undefined, 'bowl', 1], [-0.8, 'jar', -1]] as const) {
    const first = box(), doc = first.kit.newFile(PAGE), mug = pot('mug', -1, 120);
    doc.add(first.kit.fill(PAGE.width, PAGE.height, '#eeeeea'), { name: 'Ground' });
    doc.add(first.kit.shadow(mug, toRight === undefined ? {} : { toRight }), { name: 'Shadow' }); doc.add(mug, { name: 'mug' });
    doc.saveCopy('card.psd');
    const { kit, printed } = box({ 'card.psd': new Uint8Array(first.folder.results[0]!.bytes) }), again = await kit.openFile('card.psd'), other = pot(name, side, 560);
    // Alone it falls to the other side.
    expect([leansRight(kit.shadow(other), other), leansRight(again.add(kit.shadow(other), { name: 'Shadow' }).picture(), other)]).toEqual(toRight === undefined ? [-1, 1] : [1, -1]);
    again.add(other, { name });
    kit.savePicture(again.draw(), 'pair.png');
    expect(printed).toEqual([expect.stringMatching(new RegExp(`“${name}” is lit from the ${side > 0 ? 'right' : 'left'} and “mug” from the ${side > 0 ? 'left' : 'right'}`, 'u'))]);
  }
});

it('sets things together in one light, that of most of them, and says which one is lit otherwise', async () => {
  const { kit, printed } = box(), made = await kit.together([pot('mug', -1, 0), pot('bowl', 1, 0), pot('jar', -1, 0)], { size: [900, 500], tall: 'alike' }), { shadows, things } = made.parts;
  expect(shadows.map((one, n) => leansRight(one, things[n]!))).toEqual([1, 1, 1]);
  expect(printed.filter((line) => line.includes('lit from'))).toEqual([expect.stringMatching(/“bowl” is lit from the right and “(?:mug|jar)” from the left/u)]);
});
