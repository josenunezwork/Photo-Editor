import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readPsd, writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';

import { joinPsd, splitPsd, type LayerRecord } from '../../experiments/codekit/container';
import { fill, measure, openFile } from '../../experiments/codekit/kit';

let folder = '';
const inFolder = (name: string): string => join(folder, name);
const pixels = (color: string) => { const { data, height, width } = fill(20, 10, color); return { width, height, data }; };
const style = (name: string) => ({ font: { name }, fontSize: 12, fillColor: { r: 0, g: 0, b: 0 } });

/** Three layers, each with a block that no reader knows. */
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'codekit-'));
  const children: PsdLayer[] = [
    { name: 'Ground', id: 1, left: 0, top: 0, imageData: pixels('#ffffff') },
    { name: 'Words', id: 2, left: 2, top: 2, imageData: pixels('#000000'), text: { text: 'New SALE 20%', transform: [1, 0, 0, 1, 2, 9], style: style('Helvetica'), styleRuns: [{ length: 4, style: style('Helvetica') }, { length: 8, style: style('Helvetica-Bold') }] } },
    { name: 'Dot', id: 3, left: 5, top: 5, imageData: pixels('#ff0000') },
  ];
  const parts = splitPsd(writePsdUint8Array({ width: 40, height: 30, children, imageData: { width: 40, height: 30, data: fill(40, 30, '#ffffff').data } }, { noBackground: true }));
  parts.records = parts.records.map((record) => ({ ...record, blocks: [...record.blocks, { sig: '8BIM', key: 'zzQq', data: Uint8Array.of(1, 2, 3, 4), pad: 0 }] }));
  writeFileSync(inFolder('a.psd'), joinPsd(parts));
});
afterAll(() => { rmSync(folder, { recursive: true }); });

const recordsOf = (name: string): readonly LayerRecord[] => splitPsd(new Uint8Array(readFileSync(inFolder(name)))).records;

it('writes an unchanged file back byte for byte', () => {
  openFile(inFolder('a.psd')).saveCopy(inFolder('same.psd'));
  expect(readFileSync(inFolder('same.psd')).equals(readFileSync(inFolder('a.psd')))).toBe(true);
});

it('keeps every part of the layers it did not touch, known or not, and draws the finished picture anew', () => {
  const doc = openFile(inFolder('a.psd'));
  doc.one('Dot').move({ left: 15 }).copy().remove();
  expect(doc.saveCopy(inFolder('moved.psd')).notes).toEqual([]);
  const before = recordsOf('a.psd'), after = recordsOf('moved.psd');
  expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
  expect(after[2]).toEqual({ ...before[2], rect: { left: 15, top: 5, right: 35, bottom: 15 } });
  const { data } = readPsd(readFileSync(inFolder('moved.psd')), { useImageData: true }).imageData!;
  expect([...data.slice((6 * 40 + 34) * 4, (6 * 40 + 34) * 4 + 3)]).toEqual([255, 0, 0]);
});

it('keeps the style of each word that stays, and says when one is lost', () => {
  const doc = openFile(inFolder('a.psd'));
  doc.one('Words').setText('Now\nSALE 30% today');
  expect(doc.saveCopy(inFolder('words.psd')).notes).toHaveLength(2);
  const { text } = readPsd(readFileSync(inFolder('words.psd')), { useImageData: true }).children![1]!;
  expect([text!.text, text!.styleRuns!.map(({ length, style: { font } }) => [length, font!.name])]).toEqual(['Now\nSALE 30% today', [[4, 'Helvetica'], [14, 'Helvetica-Bold']]]);
  doc.one('Words').setText('New');
  expect(doc.saveCopy(inFolder('lost.psd')).notes.some((note) => note.includes('style'))).toBe(true);
});

it('gives an empty layer an empty picture, so that nothing painted can be asked of every picture layer', () => {
  const children: PsdLayer[] = [{ name: 'Empty' }, { name: 'Warm', adjustment: { type: 'invert' } }];
  writeFileSync(inFolder('empty.psd'), writePsdUint8Array({ width: 40, height: 30, children }, { noBackground: true }));
  const doc = openFile(inFolder('empty.psd'));
  expect(measure(doc.one('Empty').picture())).toMatchObject({ box: null, filled: 0 });
  expect(() => doc.one('Warm').picture()).toThrow('adjustment layer');
});
