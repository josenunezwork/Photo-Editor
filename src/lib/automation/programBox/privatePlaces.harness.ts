/** Made-up files with made-up words in every place beside the picture that a camera, a program or a person can write into, for the tests of what may not go out. */
import { writePsdUint8Array } from 'ag-psd';
import jpeg from 'jpeg-js';

import { PNG_HEADER_BYTES, pngChunk } from '@/lib/export/fileTags';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

import { joinPsd, splitPsd, type Block, type Resource } from './kit/container';

export const SECRETS = ['Hollow Lane', '52.5163', 'Mara Quill', 'mquill', 'slice.example', 'remark of Mara', 'plug-in by Mara', 'set of Mara', 'Lightroom by Mara', 'path of Mara', 'block of Mara', 'layer of Mara'];
const XMP = '<x:xmpmeta>at Hollow Lane, 52.5163, by Mara Quill</x:xmpmeta>';
export const bytesOf = (...parts: (string | readonly number[] | Uint8Array)[]): Uint8Array<ArrayBuffer> => {
  const all = parts.map((part) => (typeof part === 'string' ? Uint8Array.from(part, (letter) => letter.charCodeAt(0)) : Uint8Array.from(part))), out = new Uint8Array(all.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
};
const segment = (marker: number, text: string): Uint8Array => bytesOf([0xff, marker, (text.length + 2) >> 8, (text.length + 2) & 255], text);

export const pixels = new Uint8Array(16 * 12 * 4).map((_, at) => (at % 4 === 3 ? 255 : at * 7 % 256)), plainJpeg = new Uint8Array(jpeg.encode({ width: 16, height: 12, data: pixels }, 90).data);
export const heic = bytesOf([0, 0, 0, 24], 'ftypheic', [0, 0, 0, 0], 'mif1heic', XMP), gif = bytesOf('GIF89a', [1, 1, 1, 1, 0x80, 1, 1], '!', [0xff, 11], 'XMP DataXMP', XMP, ';');
export const photo = bytesOf(plainJpeg.subarray(0, 2), segment(0xe1, `Exif\0\0${XMP}`), segment(0xe1, `http://ns.adobe.com/xap/1.0/\0${XMP}`), segment(0xfe, 'by Mara Quill'), plainJpeg.subarray(2), 'behind the end: Mara Quill');
export const wide = (text: string): Uint8Array => bytesOf([0xff, 0xfe], ...[...text].map((letter) => [letter.charCodeAt(0) & 255, letter.charCodeAt(0) >> 8]));
const png = ((plain: Uint8Array) => bytesOf(plain.subarray(0, PNG_HEADER_BYTES), pngChunk('tEXt', bytesOf('Author\0Mara Quill')), plain.subarray(PNG_HEADER_BYTES)))(encodeRgba8Png({ width: 16, height: 12, data: pixels }));

export const secretsIn = (bytes: Uint8Array): string[] => { const plain = new TextDecoder('latin1').decode(bytes), wide = plain.replaceAll('\0', ''); return SECRETS.filter((one) => plain.includes(one) || wide.includes(one)); };

const ID = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
export function layeredFile(): Uint8Array<ArrayBuffer> {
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
