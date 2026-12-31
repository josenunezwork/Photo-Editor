import type { Layer as PsdLayer, LayerEffectsInfo } from 'ag-psd';
import { expect, it } from 'vitest';

import { splitPsd } from './container';
import { block, boxOf, photoshopFile, planeOf } from './photoshopSaved.harness';
import { fill, type Picture } from './pictures';

const at = ({ data, width }: Picture, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
const mark = (bytes: Uint8Array): number | undefined => splitPsd(bytes).resources.find(({ id }) => id === 1057)?.data[4];
const ON = { enabled: true, present: true, showInDialog: true } as const, OFF = { ...ON, enabled: false } as const, BLACK = { r: 0, g: 0, b: 0 };
const OLD = 'The finished picture inside the file is the old one';

it('draws a gradient overlay as long as its layer, from the share that Photoshop stores as 100 percent', async () => {
  const stops = { colorStops: [{ color: BLACK, location: 0, midpoint: 0.5 }, { color: { r: 255, g: 255, b: 255 }, location: 1, midpoint: 0.5 }], opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 1, location: 1, midpoint: 0.5 }] };
  const effects: LayerEffectsInfo = { gradientOverlay: [{ ...ON, blendMode: 'normal', opacity: 1, type: 'linear', angle: 90, scale: 1, reverse: false, align: true, gradient: { name: 'Two', type: 'solid', smoothness: 1, ...stops } }] };
  const given = photoshopFile([block('Plate', 1, 0, 0, 40, 30, '#808080', { effects })]), stored = splitPsd(given).records[0]!.blocks.find(({ key }) => key === 'lfx2')!.data, scale = new TextDecoder('latin1').decode(stored).indexOf('Scl UntF#Prc');
  expect(new DataView(stored.buffer, stored.byteOffset).getFloat64(scale + 12)).toBe(100);
  const drawn = (await boxOf({ 'a.psd': given }).open('a.psd')).draw(), light = [7, 15, 22].map((y) => at(drawn, 20, y)[0]!);
  // White at the top, black at the bottom, and a quarter of the way between them a quarter of the light: no hard edge in the middle.
  light.forEach((value, n) => { expect(Math.abs(value - [191, 123, 64][n]!)).toBeLessThan(8); });
});

it('tells only the effects that are switched on, of the nine that Photoshop stores once the style dialog was open', async () => {
  const px = (value: number) => ({ units: 'Pixels' as const, value }), shadow = { blendMode: 'multiply' as const, color: BLACK, opacity: 0.5, angle: 90, distance: px(2), size: px(2) };
  const effects: LayerEffectsInfo = { dropShadow: [{ ...ON, ...shadow }], innerShadow: [{ ...OFF, ...shadow }], solidFill: [{ ...OFF, blendMode: 'normal', color: BLACK, opacity: 1 }], stroke: [{ ...OFF, size: px(3), color: BLACK, opacity: 1, position: 'outside', fillType: 'color', blendMode: 'normal' }], bevel: { ...OFF, size: px(5), strength: 1, style: 'inner bevel' } };
  const doc = await boxOf({ 'a.psd': photoshopFile([block('Plate', 1, 5, 5, 20, 10, '#808080', { effects })], { picture: fill(40, 30, '#808080') }) }).open('a.psd');
  expect(Object.keys(doc.one('Plate').effects ?? {}).length).toBeGreaterThan(3);
  expect(doc.list({ show: ['effects'] }).split('\n')[1]).toBe('picture "Plate" dropShadow');
});

it('takes the white out of a finished picture with clear places, and takes a saved selection for no clear place', async () => {
  const glass = block('Glass', 1, 5, 5, 20, 10, '#ff0000');
  for (let n = 3; n < 20 * 10 * 4; n += 4) glass.imageData!.data[n] = 128;
  const [r, g, b, a] = at((await boxOf({ 'a.psd': photoshopFile([glass]) }).open('a.psd')).stored()!, 10, 10);
  // In the file it lies as light red, half of it white.
  expect([r! > 250, g! < 4, b! < 4, a]).toEqual([true, true, true, 128]);
  const whole = await boxOf({ 'a.psd': photoshopFile([block('Ground', 1, 0, 0, 40, 30, '#336699'), block('Dot', 2, 25, 5, 10, 10, '#ff0000')], { selections: ['Edges'] }) }).open('a.psd');
  expect([whole.file.channels, whole.file.mergedAlpha, at(whole.stored()!, 1, 0)]).toEqual([4, false, [0x33, 0x66, 0x99, 255]]);
});

it('never trusts a finished picture that the file calls old, and writes into each file whether its own is', async () => {
  const card = (): PsdLayer[] => [block('Ground', 1, 0, 0, 40, 30, '#ffffff'), block('Title', 2, 4, 4, 20, 6, '#000000'), block('Button', 3, 4, 16, 20, 8, '#c0392b')];
  for (const isReal of [true, null]) {
    const box = boxOf({ 'a.psd': photoshopFile(card(), { isReal }) }), doc = await box.open('a.psd');
    doc.one('Button').setEffects({ bevel: { size: 3, strength: 1, style: 'inner bevel' } } as never);
    doc.one('Title').hidden = true;
    expect(doc.saveCopy('b.psd').notes.join(' ')).toContain(`${OLD}, because “Button”: it has a bevel as an effect`);
    expect([mark(box.saved('b.psd')), (await box.again('b.psd')).stored()]).toEqual([0, null]);
  }
  const old = boxOf({ 'a.psd': photoshopFile(card(), { isReal: false }) }), doc = await old.open('a.psd');
  expect(doc.stored()).toBeNull();
  doc.one('Title').hidden = true;
  expect(doc.saveCopy('c.psd').notes).toEqual([]);
  const again = await old.again('c.psd');
  expect([mark(old.saved('c.psd')), at(again.stored()!, 6, 6), again.stored()!.data]).toEqual([1, [255, 255, 255, 255], again.draw().data]);
});

it('keeps saved selections behind a new finished picture, to the byte', async () => {
  const layers = (): PsdLayer[] => [block('Left', 1, 0, 0, 20, 30, '#336699'), block('Dot', 2, 25, 5, 10, 10, '#ff0000')], given = photoshopFile(layers(), { selections: ['Edges', 'Content'] }), before = splitPsd(given);
  expect([before.channels, before.mergedAlpha, planeOf(before, 4).slice(0, 4)]).toEqual([6, true, Uint8Array.of(255, 0, 0, 255)]);
  const box = boxOf({ 'a.psd': given }), doc = await box.open('a.psd');
  doc.one('Dot').hidden = true;
  expect(doc.saveCopy('b.psd').notes).toEqual([]);
  // Then a sheet of paper over all of it: the picture has no clear place any more, and the file still a channel for them.
  doc.add(fill(40, 30, '#ffffff'), { name: 'Paper' }).put('bottom');
  doc.saveCopy('c.psd');
  for (const name of ['b.psd', 'c.psd']) {
    const after = splitPsd(box.saved(name)), again = await box.again(name);
    expect([name, after.channels, after.mergedAlpha, mark(box.saved(name))]).toEqual([name, 6, true, 1]);
    expect([planeOf(after, 4), planeOf(after, 5)]).toEqual([planeOf(before, 4), planeOf(before, 5)]);
    expect([at(again.stored()!, 30, 10), again.stored()!.data]).toEqual([name === 'b.psd' ? [0, 0, 0, 0] : [255, 255, 255, 255], again.draw().data]);
  }
  // A photo with its ground and a selection: four channels, none of them for clear places.
  const photo = photoshopFile([block('Ground', 1, 0, 0, 40, 30, '#336699'), block('Dot', 2, 25, 5, 10, 10, '#ff0000')], { selections: ['Edges'] }), flat = boxOf({ 'a.psd': photo }), whole = await flat.open('a.psd');
  whole.one('Dot').move({ left: 2 });
  expect(whole.saveCopy('d.psd').notes).toEqual([]);
  const moved = splitPsd(flat.saved('d.psd')), again = await flat.again('d.psd');
  expect([moved.channels, moved.mergedAlpha, planeOf(moved, 3), at(again.stored()!, 4, 8)]).toEqual([4, false, planeOf(splitPsd(photo), 3), [255, 0, 0, 255]]);
  whole.one('Ground').hidden = true;
  expect(whole.saveCopy('e.psd').notes.join(' ')).toContain(`${OLD}, because the file holds saved selections, which have no place behind this new one`);
  expect([mark(flat.saved('e.psd')), planeOf(splitPsd(flat.saved('e.psd')), 3)]).toEqual([0, planeOf(splitPsd(photo), 3)]);
});

it('gives a file back to the byte through a line that changes nothing, and after one that does, its picture is the new one', async () => {
  const given = photoshopFile([block('Left', 1, 0, 0, 20, 30, '#336699'), block('Dot', 2, 25, 5, 10, 10, '#ff0000')], { selections: ['Edges'] }), box = boxOf({ 'a.psd': given });
  await box.layers('a.psd').save('copy.psd');
  expect(box.saved('copy.psd')).toEqual(given);
  await box.layers('a.psd').set({ Dot: null }).save('b.psd');
  const next = boxOf({ 'b.psd': box.saved('b.psd') });
  await next.layers('b.psd').save('b.png');
  expect([...next.saved('b.png').subarray((10 * 40 + 30) * 4, (10 * 40 + 30) * 4 + 4)]).toEqual([0, 0, 0, 0]);
  await expect(box.layers('a.psd').sizes('4:5')).rejects.toThrow('Crop it in Photoshop. Leave this size out');
});

it('says so when slices that somebody drew go with the old canvas, and nothing of the one Photoshop lays itself', async () => {
  const wider = { left: 0, top: 0, right: 60, bottom: 30 }, opened = (slices: number) => boxOf({ 'a.psd': photoshopFile([block('Ground', 1, 0, 0, 40, 30, '#336699')], { slices }) }).open('a.psd');
  const drawn = (await opened(2)).crop(wider), plain = (await opened(0)).crop(wider);
  expect(drawn.noted).toEqual(['The slices of this file (2 that somebody drew) are gone with the old size of its canvas: draw them anew in Photoshop.']);
  expect([plain.noted, plain.file.resources.some(({ id }) => id === 1050)]).toEqual([[], false]);
});
