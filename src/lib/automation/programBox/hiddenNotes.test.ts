/** What a photo or a layered file holds beside its pixels stays out of the box, and the person's own copy keeps it. All files here are made up. */
import { writePsdUint8Array } from 'ag-psd';
import jpeg from 'jpeg-js';
import { expect, it } from 'vitest';

import { PNG_HEADER_BYTES, pngChunk } from '@/lib/export/fileTags';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

import { makeCommands } from './kit/commands';
import { joinPsd, splitPsd, type Block, type Resource } from './kit/container';
import type { KitFolder } from './kit/folder';
import type { Doc } from './kit/kit';
import { packBoxFrame, readBoxFrame, type ProgramBoxResult } from './programBox';
import { runProgramInBox, type Answer } from './programBoxRun';

const SECRETS = ['Hollow Lane', '52.5163', 'Mara Quill', 'mquill', 'slice.example', 'remark of Mara', 'plug-in by Mara', 'set of Mara', 'Lightroom by Mara', 'path of Mara', 'block of Mara', 'layer of Mara'];
const XMP = '<x:xmpmeta>at Hollow Lane, 52.5163, by Mara Quill</x:xmpmeta>';
const bytesOf = (...parts: (string | readonly number[] | Uint8Array)[]): Uint8Array<ArrayBuffer> => {
  const all = parts.map((part) => (typeof part === 'string' ? Uint8Array.from(part, (letter) => letter.charCodeAt(0)) : Uint8Array.from(part))), out = new Uint8Array(all.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
};
const segment = (marker: number, text: string): Uint8Array => bytesOf([0xff, marker, (text.length + 2) >> 8, (text.length + 2) & 255], text);

const pixels = new Uint8Array(16 * 12 * 4).map((_, at) => (at % 4 === 3 ? 255 : at * 7 % 256)), plainJpeg = new Uint8Array(jpeg.encode({ width: 16, height: 12, data: pixels }, 90).data);
const heic = bytesOf([0, 0, 0, 24], 'ftypheic', [0, 0, 0, 0], 'mif1heic', XMP), gif = bytesOf('GIF89a', [1, 1, 1, 1, 0x80, 1, 1], '!', [0xff, 11], 'XMP DataXMP', XMP, ';');
const photo = bytesOf(plainJpeg.subarray(0, 2), segment(0xe1, `Exif\0\0${XMP}`), segment(0xe1, `http://ns.adobe.com/xap/1.0/\0${XMP}`), segment(0xfe, 'by Mara Quill'), plainJpeg.subarray(2), 'behind the end: Mara Quill');
const wide = (text: string): Uint8Array => bytesOf([0xff, 0xfe], ...[...text].map((letter) => [letter.charCodeAt(0) & 255, letter.charCodeAt(0) >> 8]));
const png = ((plain: Uint8Array) => bytesOf(plain.subarray(0, PNG_HEADER_BYTES), pngChunk('tEXt', bytesOf('Author\0Mara Quill')), plain.subarray(PNG_HEADER_BYTES)))(encodeRgba8Png({ width: 16, height: 12, data: pixels }));

/** What the box is handed of a file, and what the app makes of it when a program gives it back as `result`. */
async function through(name: string, bytes: Uint8Array, result?: { readonly head: object; readonly of: (handed: Uint8Array) => Uint8Array }): Promise<{ readonly handed: Uint8Array<ArrayBuffer>; readonly results: readonly ProgramBoxResult[] }> {
  let handed = new Uint8Array();
  const say = (header: object, payload?: Uint8Array): Promise<Answer> => Promise.resolve({ frame: packBoxFrame(header, payload), failed: null });
  let count = 0;
  const { results } = await runProgramInBox({
    start: () => say({ say: 'want', file: name }),
    step: (frame) => {
      count += 1;
      if (count === 1) handed = readBoxFrame(frame).payload.slice();
      if (count > 1 || !result) return say({ say: 'done' });
      const out = result.of(handed);
      return say({ say: 'result', result: result.head, length: out.length, at: 0 }, out);
    },
    end: () => undefined,
  }, { folder: { files: [name], open: null }, program: '', readFile: () => Promise.resolve({ bytes }) });
  return { handed, results };
}
interface Names { readText(name: string): Promise<string>; openFile(name: string): Promise<Doc> }
const kitOver = (name: string, bytes: Uint8Array<ArrayBuffer>): Names => makeCommands({ names: [name], open: null, results: [], print: () => undefined, letters: () => null, read: () => Promise.resolve(bytes), readLayer: () => Promise.reject(new Error('none')) } satisfies KitFolder).names as unknown as Names;
const secretsIn = (bytes: Uint8Array): string[] => { const plain = new TextDecoder('latin1').decode(bytes), wide = plain.replaceAll('\0', ''); return SECRETS.filter((one) => plain.includes(one) || wide.includes(one)); };

it.each([['trip.heic', heic], ['trip.gif', gif], ['trip.txt', photo], ['notes.csv', heic], ['notes.md', gif], ['card.psd', photo]] as const)('reads no words out of a photo: %s', async (name, bytes) => {
  expect(secretsIn(bytes).length).toBeGreaterThan(0);
  const { handed } = await through(name, bytes);
  expect(secretsIn(handed)).toEqual([]);
  // The kit refuses by itself, too, whoever hands it the whole file, and says what to do.
  for (const given of [handed, bytes]) await expect(kitOver(name, given).readText(name)).rejects.toThrow(name === 'card.psd' ? /openFile/u : /Go on without it/u);
});

it('reads lists and notes as before, also old ones with letters of another time', async () => {
  for (const [name, bytes, text] of [['excel.txt', wide('Caf\u00e9\t3\r\n'), 'Caf\u00e9\t3\r\n'], ['prices.csv', bytesOf([0xef, 0xbb, 0xbf], 'name,price\r\nMug,12\r\n'), 'name,price\r\nMug,12\r\n'], ['empty.txt', bytesOf(), ''], ['old.TSV', bytesOf('Caf', [0xe9], '\t3\n', [0x1a]), 'Caf\ufffd\t3\n\u001a'], ['a.json', bytesOf('{"a": 1}'), '{"a": 1}']] as const) {
    const { handed } = await through(name, bytes);
    expect(await kitOver(name, handed).readText(name)).toBe(text);
  }
  const large = new Uint8Array(17 * 1024 * 1024).fill(97);
  await expect(kitOver('large.txt', large).readText('large.txt')).rejects.toThrow(/larger than 16 MB/u);
});

const ID = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
function layeredFile(): Uint8Array<ArrayBuffer> {
  const image = { width: 16, height: 12, data: new Uint8ClampedArray(pixels) }, rect = { left: 0, top: 0, right: 4, bottom: 4 };
  const plain = new Uint8Array(writePsdUint8Array({
    width: 16, height: 12,
    imageResources: {
      xmpMetadata: XMP, layerComps: { list: [{ id: 1, name: 'A', comment: 'remark of Mara', capturedInfo: 1 }] },
      slices: [{ bounds: { left: 0, top: 0, right: 16, bottom: 12 }, groupName: '', slices: [{ id: 1, groupId: 0, origin: 'userGenerated', associatedLayerId: 0, name: '', type: 'image', bounds: { left: 0, top: 0, right: 8, bottom: 8 }, url: 'https://slice.example/a', target: '', message: '', altTag: '', cellTextIsHTML: false, cellText: '', horizontalAlignment: 'default', verticalAlignment: 'default', backgroundColorType: 'none', backgroundColor: { r: 0, g: 0, b: 0, a: 0 } }] }],
    },
    children: [{ name: 'Mug', left: 0, top: 0, imageData: image, placedLayer: { id: ID, placed: ID.replace('2', '3'), type: 'raster', transform: [0, 0, 16, 0, 16, 12, 0, 12], width: 16, height: 12 } }, {
      name: 'Bent', left: 0, top: 0, imageData: image, placedLayer: {
        id: ID.replace('2', '4'), placed: ID.replace('2', '9'), type: 'raster', transform: [0, 0, 16, 0, 16, 12, 0, 12], width: 16, height: 12,
        filter: { enabled: true, validAtPosition: true, maskEnabled: true, maskLinked: true, maskExtendWithWhite: true, list: [{ name: 'Displace', enabled: true, hasOptions: true, opacity: 1, blendMode: 'normal', foregroundColor: { r: 0, g: 0, b: 0 }, backgroundColor: { r: 0, g: 0, b: 0 }, type: 'displace', filter: { horizontalScale: 10, verticalScale: 10, displacementMap: 'tile', undefinedAreas: 'repeat edge pixels', displacementFile: { signature: 'txtu', path: '/Volumes/mquill/maps/waves.psd' } } }] },
      },
    }],
    linkedFiles: [
      { id: ID, name: 'mug.png', type: 'png ', data: png }, { id: ID.replace('2', '4'), name: 'a.jpg', type: 'JPEG', data: photo, childDocumentID: 'x', assetModTime: 1, assetLockedState: 0 }, { id: ID.replace('2', '5'), name: 'a.heic', data: heic },
      { id: ID.replace('2', '6'), name: 'far.jpg', linkedFile: { fileSize: 5, name: 'far.jpg', fullPath: 'file:///Volumes/mquill/far.jpg', originalPath: '/Volumes/mquill/far.jpg', relativePath: '../mquill/far.jpg' } },
    ],
    annotations: [{ type: 'text', open: false, iconLocation: rect, popupLocation: rect, color: { r: 0, g: 0, b: 0 }, author: 'Mara Quill', name: '', date: '', data: 'ask Mara Quill' }],
  }, { noBackground: true })), parts = splitPsd(plain), named = (id: number, text: string): Resource => ({ sig: '8BIM', id, name: new Uint8Array(2), data: bytesOf(text) });
  const block = (key: string, text: string): Block => ({ sig: '8BIM', key, data: bytesOf(text.padEnd(Math.ceil(text.length / 4) * 4)), pad: 0 }), pathName = 'path of Mara', [first, ...others] = parts.records;
  return new Uint8Array(joinPsd({
    ...parts, blocks: [...parts.blocks, block('zzzz', 'block of Mara')], records: [{ ...first!, blocks: [...first!.blocks, block('yyyy', 'layer of Mara')] }, ...others],
    resources: [...parts.resources, named(1028, 'by Mara Quill'), named(1058, `MM\0*${XMP}`), named(4000, 'plug-in by Mara'), named(7001, 'set of Mara'), named(8000, 'Lightroom by Mara'), { sig: '8BIM', id: 2000, name: bytesOf([pathName.length], pathName, [0]), data: new Uint8Array(26) }],
  }));
}

it('hands over a layered file without the notes in it and in the photos inside, as good to work with, and gives the person theirs back', async () => {
  const file = layeredFile(), before = file.slice();
  expect(secretsIn(file)).toEqual(SECRETS);
  const { handed, results } = await through('card.psd', file, { head: { kind: 'photoshop', name: 'card-new.psd', notes: [] }, of: (given) => given });
  expect(file).toEqual(before);
  expect(secretsIn(handed)).toEqual([]);
  const doc = await kitOver('card.psd', handed).openFile('card.psd'), inside = doc.linkedFiles();
  expect(inside.map(({ name }) => name)).toEqual(['mug.png', 'a.jpg', 'a.heic']);
  // Another picture goes into the smart object, for which its old one must be opened.
  await doc.one('Mug').replaceContents({ width: 16, height: 12, left: 0, top: 0, data: new Uint8ClampedArray(pixels).fill(255) });
  expect(jpeg.decode(inside[1]!.data!).data).toEqual(jpeg.decode(plainJpeg).data);
  expect(results[0]!.bytes).toEqual(before);
});

it('gives the notes back to a photo that was taken out of a layered file, and to no words that a program wrote', async () => {
  const file = layeredFile(), jpegOf = async (given: Uint8Array): Promise<Uint8Array> => (await kitOver('card.psd', new Uint8Array(given)).openFile('card.psd')).linkedFiles()[1]!.data!;
  const { handed } = await through('card.psd', file), inside = await jpegOf(handed);
  expect((await through('card.psd', file, { head: { kind: 'file', name: 'a.jpg' }, of: () => inside })).results[0]!.bytes).toEqual(photo);
  // Sixteen letters and a blanked note: once that came back as a file of an unknown kind with the note in it, and went on to the model as words.
  const note = splitPsd(handed).resources.find(({ id }) => id === 1060)!.data;
  for (const name of ['about.txt', 'about.pdf', 'about.jpg']) for (const made of [bytesOf('0123456789abcdef', note), note, bytesOf(inside, 'x')]) expect(secretsIn((await through('card.psd', file, { head: { kind: 'file', name }, of: () => made })).results[0]!.bytes)).toEqual([]);
  // Nor in another kind of place of a layered file, or under the name of a list.
  const elsewhere = new Uint8Array(joinPsd({ ...splitPsd(handed), blocks: [], records: [], resources: [{ sig: '8BIM', id: 4001, name: new Uint8Array(2), data: note }] }));
  expect(secretsIn((await through('card.psd', file, { head: { kind: 'photoshop', name: 'b.psd', notes: [] }, of: () => elsewhere })).results[0]!.bytes)).toEqual([]);
  expect(secretsIn((await through('card.psd', file, { head: { kind: 'file', name: 'a.txt' }, of: () => inside })).results[0]!.bytes)).toEqual([]);
});

it('hands over nothing of a layered file that is broken', async () => {
  const file = layeredFile(), { handed } = await through('card.psd', file.subarray(0, file.length - 2000));
  expect(secretsIn(handed)).toEqual([]);
  await expect(kitOver('card.psd', handed).openFile('card.psd')).rejects.toThrow('damaged or cut off');
});
