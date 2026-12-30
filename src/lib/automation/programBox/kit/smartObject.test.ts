import { writePsdUint8Array, type Layer as PsdLayer, type PlacedLayer } from 'ag-psd';
import { expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';

import { makeCommands } from './commands';
import { splitPsd } from './container';
import type { KitFolder } from './folder';
import type { Doc } from './kit';
import { colorText, fill, type Picture } from './pictures';
import { shownIn } from './smartObject';

const ID = '20953ddb-9391-11ec-b4f1-c15674f50bc4', TILTED = [30, 20, 150, 40, 140, 150, 20, 110], STRAIGHT = [40, 50, 120, 50, 120, 110, 40, 110];
/** Left half one color, right half another: a turn or a mirror would show. */
const halves = (left: string, right: string, width = 120, height = 90): Picture => { const one = fill(width, height, left), other = fill(width, height, right); for (let at = 0; at < one.data.length; at += 4) if (at / 4 % width >= width / 2) one.data.set(other.data.subarray(at, at + 4), at); return one; };
const placedAt = (transform: number[], bent?: PlacedLayer['warp']): PlacedLayer => ({ id: ID, placed: '30953ddb-9391-11ec-b4f1-c15674f50bc4', type: 'raster', transform, width: 120, height: 90, ...(bent ? { warp: bent } : {}) });
const layerAs = (name: string, id: number, placedLayer: PlacedLayer, old: Picture): PsdLayer => { const { data, height, left, top, width } = shownIn(old, placedLayer); return { name, id, left, top, imageData: { width, height, data }, placedLayer, effects: { dropShadow: [{ enabled: true, present: true, showInDialog: true, color: { r: 0, g: 0, b: 0 }, opacity: 0.5, size: { units: 'Pixels', value: 4 }, distance: { units: 'Pixels', value: 3 }, angle: 90, blendMode: 'multiply' }] } }; };

async function opened(children: PsdLayer[], old: Picture): Promise<{ doc: Doc; folder: KitFolder; open: (name: string) => Promise<Doc> }> {
  const bytes = writePsdUint8Array({ width: 200, height: 160, children: [{ name: 'Paper', id: 1, left: 0, top: 0, imageData: { width: 200, height: 160, data: fill(200, 160, '#ffffff').data } }, ...children], linkedFiles: [{ id: ID, name: 'old.png', type: 'png ', data: encodeRgba8Png({ width: old.width, height: old.height, data: new Uint8Array(old.data) }) }] }, { noBackground: true });
  const folder: KitFolder = { names: ['shop.psd'], open: null, results: [], print: () => undefined, letters: () => null, read: () => Promise.resolve(new Uint8Array(bytes)), readLayer: () => Promise.reject(new Error('none')) };
  const { openFile } = makeCommands(folder).names as unknown as { openFile(name: string): Promise<Doc> };
  return { doc: await openFile('shop.psd'), folder, open: openFile };
}
const at = ({ data, left, top, width }: Picture, x: number, y: number): string => colorText([...data.subarray(((y - top) * width + x - left) * 4, ((y - top) * width + x - left) * 4 + 3)]);

it('puts another picture into a tilted smart object: it stays one, in its place, with its effect', async () => {
  const old = halves('#aa0000', '#00aa00'), { doc, open } = await opened([layerAs('Photo', 2, placedAt(TILTED), old)], old), before = doc.one('Photo');
  const effect = before.record.blocks.find(({ key }) => key === 'lfx2')!.data;
  await before.replaceContents(halves('#0000cc', '#cccc00'));
  doc.saveCopy('made.psd');
  const now = (await open('made.psd')).one('Photo');
  expect([now.kind, now.placed!.transform, now.embedded!.name]).toEqual(['smart object', TILTED, 'Photo.png']);
  expect(now.placed!.id).not.toBe(ID);
  expect([at(now.picture(), 50, 70), at(now.picture(), 125, 90)]).toEqual(['#0000cc', '#cccc00']);
  expect(now.record.blocks.find(({ key }) => key === 'lfx2')!.data).toEqual(effect);
  expect(now.doc.linkedFiles()).toHaveLength(1);
});

it('leaves a twin with the same contents as it is, and the paper to the byte', async () => {
  const old = halves('#aa0000', '#00aa00'), { doc, folder } = await opened([layerAs('One', 2, placedAt(STRAIGHT), old), layerAs('Two', 3, placedAt(TILTED), old)], old), paper = doc.one('Paper').record, two = doc.one('Two').record;
  await doc.one('One').replaceContents(halves('#0000cc', '#cccc00'));
  doc.saveCopy('made.psd');
  const parts = splitPsd(folder.results[0]!.bytes);
  expect(parts.records.find(({ name }) => name[1] === 80)!.channels).toEqual(paper.channels);
  expect(parts.records.at(-1)).toEqual(two);
  expect(doc.linkedFiles().map(({ name }) => name)).toEqual(['old.png', 'One.png']);
});

it('follows a sheet that is bent, and refuses what it cannot follow without touching it', async () => {
  const units = (value: number) => ({ units: 'Pixels' as const, value }), old = halves('#aa0000', '#00aa00'), meshPoints = Array.from({ length: 16 }, (_, n) => ({ x: n % 4 * 40, y: Math.floor(n / 4) * 30 + (n % 4 === 1 || n % 4 === 2 ? 24 : 0) }));
  const bent = placedAt([20, 20, 140, 20, 140, 110, 20, 110], { style: 'custom', value: 0, perspective: 0, perspectiveOther: 0, rotate: 'horizontal', bounds: { top: units(0), left: units(0), bottom: units(90), right: units(120) }, uOrder: 4, vOrder: 4, customEnvelopeWarp: { meshPoints } });
  const { doc } = await opened([layerAs('Bent', 2, bent, old)], old);
  await doc.one('Bent').replaceContents(halves('#0000cc', '#cccc00'));
  const made = doc.one('Bent').picture();
  // Its middle hangs 18 pixels lower than its corners.
  expect([made.top + made.height > 124, at(made, 50, 80), at(made, 110, 80)]).toEqual([true, '#0000cc', '#cccc00']);

  const arc = placedAt([20, 20, 140, 20, 140, 110, 20, 110], { style: 'arc', value: 40, perspective: 0, perspectiveOther: 0, rotate: 'horizontal', bounds: { top: units(0), left: units(0), bottom: units(90), right: units(120) }, uOrder: 4, vOrder: 4 });
  const other = await opened([{ ...layerAs('Arc', 2, placedAt([20, 20, 140, 20, 140, 110, 20, 110]), old), placedLayer: arc }], old), was = other.doc.one('Arc').record;
  await expect(other.doc.one('Arc').replaceContents(halves('#0000cc', '#cccc00'))).rejects.toThrow('it is bent in a way this kit cannot follow');
  expect(other.doc.one('Arc').record).toBe(was);
  // The file says one place, and its picture lies in another: then nothing is sure.
  const moved = await opened([{ ...layerAs('Off', 2, placedAt(STRAIGHT), old), placedLayer: placedAt(TILTED) }], old);
  await expect(moved.doc.one('Off').replaceContents(halves('#0000cc', '#cccc00'))).rejects.toThrow('look unlike what the file shows');
});
