import type { Layer as PsdLayer } from 'ag-psd';
import { expect, it } from 'vitest';

import { nameKey, resultName } from '@/lib/automation/programBox/fileNames';

import { block, boxOf, photoshopFile } from './photoshopSaved.harness';
import { cut, fill, measure } from './pictures';

const px = (value: number) => ({ units: 'Pixels' as const, value }), ON = { enabled: true, present: true, showInDialog: true } as const;
/** White on the left half, black on the right. */
const leftHalf = (width: number, height: number) => { const { data } = fill(width, height, '#ffffff'); for (let y = 0; y < height; y += 1) for (let x = Math.floor(width / 2); x < width; x += 1) data.set([0, 0, 0, 255], (y * width + x) * 4); return { width, height, data }; };
const shadow = { dropShadow: [{ ...ON, blendMode: 'normal' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1, angle: 90, distance: px(2), size: px(0) }] };
const words: PsdLayer = { ...block('Title', 40, 2, 24, 12, 4, '#000000'), text: { text: 'Soup', transform: [1, 0, 0, 1, 2, 28], style: { font: { name: 'Block' }, fontSize: 6, fillColor: { r: 0, g: 0, b: 0 } } } };
/** Two layers of one name in one group and a third four groups deep, a photo clipped to its frame, a mask, a layer at half its opacity, a shadow, a hidden layer, and three that are no pictures: a group, an adjustment layer, a layer without pixels. */
const design = (more: readonly PsdLayer[] = []): Uint8Array => photoshopFile([
  block('Ground', 1, -2, -2, 44, 34, '#ffffff'),
  { name: 'On', id: 10, children: [block('Off', 11, 2, 2, 6, 6, '#111111'), block('Off', 12, 10, 2, 6, 6, '#222222')] },
  { name: 'Deep', id: 20, children: [{ name: 'A', id: 21, children: [{ name: 'B', id: 22, children: [block('Off', 23, 20, 2, 6, 6, '#333333')] }] }] },
  block('Frame', 30, 4, 12, 10, 10, '#0000ff'), block('Photo', 31, 0, 10, 20, 14, '#00aa00', { clipping: true }),
  block('Masked', 32, 20, 12, 10, 10, '#ff0000', { mask: { left: 20, top: 12, right: 30, bottom: 22, defaultColor: 0, imageData: leftHalf(10, 10) } }),
  block('Faint', 33, 32, 12, 6, 6, '#000000', { opacity: 0.5 }), block('Shadowed', 34, 30, 22, 4, 4, '#808080', { effects: shadow }),
  words, { name: 'Lighter', id: 41, adjustment: { type: 'invert' } }, block('.dot', 35, 0, 26, 3, 3, '#123456', { hidden: true }), { name: 'Nothing', id: 36 }, ...more,
]);
const NAMES = ['dot', 'Title', 'Shadowed', 'Faint', 'Masked', 'Photo', 'Frame', 'Deep - A/B/Off', 'On/Off 1', 'On/Off 2', 'Ground'];

it('lists the layers that hold pixels, top first, each by a name that only it has, that a file can have and that set takes', async () => {
  const box = boxOf({ 'a.psd': design() }), all = await box.layers('a.psd').all;
  expect(all.map(({ name }) => name)).toEqual(NAMES);
  expect([all.every(({ name }) => resultName(`${name}.png`) !== null), new Set(all.map(({ name }) => nameKey(name))).size]).toEqual([true, NAMES.length]);
  expect(all.map(({ hidden, kind, name }) => (hidden || kind !== 'picture' ? `${name} ${kind}${hidden ? ' hidden' : ''}` : '')).filter(Boolean)).toEqual(['dot picture hidden', 'Title text']);
  await box.layers('a.psd').set(Object.fromEntries(NAMES.filter((name) => name !== 'Ground').map((name) => [name, null]))).save('b.psd');
  expect((await box.again('b.psd')).all().filter(({ inside, name, width }) => !inside && width > 0 && name !== 'Ground').map(({ hidden, path }) => `${path} ${String(hidden)}`).filter((one) => one.endsWith('false'))).toEqual([]);
});

it('gives each layer as the design shows it: inside its frame, under its mask, at its opacity, with its shadow, and no farther than the canvas', async () => {
  const hid = block('Covered', 50, 20, 24, 6, 4, '#00ffff', { mask: { left: 20, top: 24, right: 26, bottom: 28, defaultColor: 0, imageData: { width: 6, height: 4, data: fill(6, 4, '#000000').data } } });
  const all = await boxOf({ 'a.psd': design([hid]) }).layers('a.psd').all, one = (name: string) => all.find((own) => own.name === name)!, size = (name: string): number[] => { const { height, left, top, width } = one(name); return [left, top, width, height]; };
  expect([size('Photo'), size('Masked'), size('Shadowed'), size('Ground'), size('Covered')]).toEqual([[4, 12, 10, 10], [20, 12, 5, 10], [30, 22, 4, 6], [0, 0, 40, 30], [20, 24, 1, 1]]);
  expect([one('Photo').box, [...one('Photo').data.subarray(0, 4)], [...one('Faint').data.subarray(0, 4)], one('Faint').opacity, [...one('Covered').data]]).toEqual([{ left: 4, top: 12, right: 14, bottom: 22 }, [0, 170, 0, 255], [0, 0, 0, 128], 0.5, [0, 0, 0, 0]]);
  // A picture like any other of the kit.
  expect([cut(one('Shadowed'), { left: 30, top: 26, right: 34, bottom: 28 }).data[3], measure(one('Masked')).filled, one('dot').width]).toEqual([255, 1, 3]);
});

it('draws a layer when its pixels are asked for, so one that cannot be drawn here says why then, and the list is still there', async () => {
  const button = block('Button', 60, 4, 4, 10, 6, '#c0392b', { effects: { bevel: { ...ON, size: px(3), strength: 1, style: 'inner bevel' } } });
  const all = await boxOf({ 'a.psd': photoshopFile([block('Ground', 1, 0, 0, 40, 30, '#ffffff'), words, button], { picture: fill(40, 30, '#ffffff') }) }).layers('a.psd').all;
  expect([all.map(({ name }) => name), all.flatMap(({ fonts }) => fonts), all[1]!.text, all[1]!.width]).toEqual([['Button', 'Title', 'Ground'], ['Block'], 'Soup', 12]);
  expect(() => all[0]!.data).toThrow('“Button”: it has a bevel as an effect');
  expect(JSON.parse(JSON.stringify(all)) as unknown[]).toMatchObject([{ name: 'Button', box: null }, { name: 'Title', box: { left: 2, top: 24, right: 14, bottom: 28 } }, { name: 'Ground', kind: 'picture' }]);
  // A file in the inks of a printer: its fonts can be read, its pixels are not drawn here.
  const inks = design();
  new DataView(inks.buffer, inks.byteOffset).setUint16(24, 4);
  const printed = await boxOf({ 'a.psd': inks }).layers('a.psd').all;
  expect([printed.flatMap(({ fonts }) => fonts), printed.length]).toEqual([['Block'], NAMES.length]);
  expect(() => printed[0]!.data).toThrow('8-bit RGB');
});

it('tells the fonts of a file and saves each layer as a picture of its own, in two lines of a program each', async () => {
  const fonts = boxOf({ 'a.psd': design() }), files = boxOf({ 'a.psd': design() });
  expect(await fonts.run("const all = await layers('a.psd').all;\nreturn [...new Set(all.flatMap((layer) => layer.fonts))];")).toEqual(['Block']);
  await files.run("for (const layer of await layers('a.psd').all)\n  open(layer).save(layer.name + '.png');");
  expect(files.folder.results.map((one) => (one.kind === 'picture' ? `${one.name} ${one.width.toString()}x${one.height.toString()}` : one.kind))).toEqual(['dot.png 3x3', 'Title.png 12x4', 'Shadowed.png 4x6', 'Faint.png 6x6', 'Masked.png 5x10', 'Photo.png 10x10', 'Frame.png 10x10', 'Deep - A/B/Off.png 6x6', 'On/Off 1.png 6x6', 'On/Off 2.png 6x6', 'Ground.png 40x30']);
});
