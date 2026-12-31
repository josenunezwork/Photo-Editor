/** For tests of `cards`: a small layered file with a photo, a title, a price and a badge on a plate, and a list for the photos of the stand-in (askHands.harness.ts). */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { writePsdUint8Array, type Layer } from 'ag-psd';

import { cut, fill } from '@/lib/automation/programBox/kit/pictures';

import { letters } from './askKit.harness';

const block = (name: string, id: number, left: number, top: number, width: number, height: number, color: string): Layer => ({ name, id, left, top, imageData: { width, height, data: fill(width, height, color).data } });
function word(name: string, id: number, left: number, top: number, text: string, size: number): Layer {
  const { data, height, width } = cut(letters(text, { size, color: '#202020', font: 'Bar', bold: false })!);
  return { name, id, left, top, imageData: { width, height, data }, text: { text, transform: [1, 0, 0, 1, left, top + size * 0.7], style: { font: { name: 'Bar' }, fontSize: size, fillColor: { r: 32, g: 32, b: 32 } } } };
}
export const LIST = 'sku,title,price,photo,note\nM1,Mug,$24,mug.jpg,first\nJ2,Tall jar,$18,jar.jpg,second\n';
/** `card.psd` and `rows.csv` beside the photos of a stand-in. */
export function layCard(here: string, list = LIST, /** The ground of the card: that of its own photo is #3366aa. */ paper = '#e9e2d6'): void {
  writeFileSync(join(here, 'card.psd'), writePsdUint8Array({ width: 480, height: 600, children: [block('Paper', 1, 0, 0, 480, 600, paper), block('Photo', 2, 90, 60, 300, 300, '#3366aa'), word('Title', 3, 40, 420, 'A name', 32), word('Price', 4, 40, 500, '$10', 24)] }));
  writeFileSync(join(here, 'rows.csv'), list);
}
