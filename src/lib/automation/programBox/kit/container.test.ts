import { initializeCanvas, readPsd, writePsdUint8Array, type PixelData } from 'ag-psd';
import { expect, it } from 'vitest';

import { joinPsd, splitPsd, withWholePicture } from './container';

initializeCanvas(() => { throw new Error('There is no canvas here.'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' }) as ImageData);

it.each([[1, 1], [1, 40], [2, 3], [3, 2], [4, 1], [5, 2], [300, 2]])('has the whole finished picture of a file %i wide and %i high, which ag-psd alone cuts off', (width, height) => {
  for (const isClear of [false, true]) for (const psb of [false, true]) {
    const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => (at % 4 < 3 ? 20 + (at * 37) % 200 : isClear && at % 8 > 3 ? 0 : 255)), imageData: PixelData = { width, height, data };
    const file = withWholePicture(splitPsd(writePsdUint8Array({ width, height, imageData }, { noBackground: true, psb })), data), rows = new DataView(file.picture.slice().buffer), wide = psb ? 4 : 2, many = file.channels * height;
    const table = Array.from({ length: many }, (_, row) => (psb ? rows.getUint32(2 + row * 4) : rows.getUint16(2 + row * 2)));
    expect([width, isClear, psb, file.picture.length]).toEqual([width, isClear, psb, 2 + many * wide + table.reduce((sum, one) => sum + one, 0)]);
    expect([...readPsd(joinPsd(file), { useImageData: true, skipLayerImageData: true }).imageData!.data]).toEqual([...data]);
  }
});

it('mixes white into what is half clear, as ag-psd does in a wide file', () => {
  const of = (width: number) => { const data = Uint8ClampedArray.from({ length: width * 4 }, (_, at) => [200, 90, 10, 100][at % 4]!); return withWholePicture(splitPsd(writePsdUint8Array({ width, height: 1, imageData: { width, height: 1, data } }, { noBackground: true })), data).picture; };
  const narrow = of(2), wide = of(9);
  // Behind the table of four rows: each row of the narrow one is a number and two bytes, each of the wide one a number and the byte that comes nine times.
  expect([0, 1, 2, 3].map((channel) => narrow[10 + channel * 3 + 1])).toEqual([0, 1, 2, 3].map((channel) => wide[10 + channel * 2 + 1]));
});
