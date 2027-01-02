import { expect, it } from 'vitest';
import { readPsd, writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import type { Doc } from './kit';
import { fill } from './pictures';
import { takeInto } from './takeOut';

const corner = (x: number, y: number) => ({ linked: false, points: [x, y, x, y, x, y] });
const rectPath = (x0: number, y0: number, x1: number, y1: number) => ({
  open: false,
  fillRule: 'non-zero' as const,
  operation: 'combine' as const,
  knots: [corner(x0, y0), corner(x1, y0), corner(x1, y1), corner(x0, y1)],
});
const rectImg = (w: number, h: number, color: string) => {
  const p = fill(w, h, color);
  return { width: p.width, height: p.height, data: p.data };
};
const grayMask = (w: number, h: number, valueAt: (x: number, y: number) => number) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const v = valueAt(x, y), at = (y * w + x) * 4;
    data[at] = data[at + 1] = data[at + 2] = v; data[at + 3] = 255;
  }
  return { width: w, height: h, data };
};

interface KitNames { openFile(path: string): Promise<Doc>; newFile(size: { width: number; height: number }): Doc }
function makeEnv(files: Record<string, Uint8Array>): { folder: KitFolder; kit: KitNames } {
  const folder: KitFolder = {
    names: Object.keys(files), open: null, results: [], print: () => undefined, letters: () => null,
    read: (name) => Promise.resolve(files[name]?.slice() ?? null),
    readLayer: () => Promise.reject(new Error('No picture is open.')),
  };
  return { folder, kit: makeCommands(folder).names as unknown as KitNames };
}

function sampleKitPsd(): Uint8Array {
  const children: PsdLayer[] = [
    { name: 'Back', left: 0, top: 0, imageData: rectImg(300, 200, '#eeeeee') },
    {
      name: 'Card',
      opened: true,
      blendMode: 'pass through',
      children: [
        {
          name: 'Plate',
          left: 100, top: 50, right: 200, bottom: 110,
          imageData: rectImg(100, 60, '#224466'),
          vectorFill: { type: 'color', color: { r: 34, g: 68, b: 102 } },
          vectorMask: { paths: [rectPath(100, 50, 200, 110)] },
          mask: { left: 100, top: 50, right: 200, bottom: 110, defaultColor: 0, fromVectorData: true, imageData: grayMask(100, 60, () => 255) },
          effects: { dropShadow: [{ enabled: true, present: true, showInDialog: true, color: { r: 0, g: 0, b: 0 }, opacity: 0.4, angle: 90, distance: { units: 'Pixels', value: 4 }, size: { units: 'Pixels', value: 6 }, blendMode: 'multiply' }] },
        },
        {
          name: 'Stripe',
          left: 100, top: 50, right: 140, bottom: 110,
          clipping: true,
          opacity: 0.5,
          blendMode: 'multiply',
          imageData: rectImg(40, 60, '#cc3333'),
        },
        {
          name: 'Masked',
          left: 110, top: 60, right: 150, bottom: 90,
          imageData: rectImg(40, 30, '#33aa55'),
          mask: { left: 110, top: 60, right: 150, bottom: 90, defaultColor: 0, imageData: grayMask(40, 30, (x) => (x < 20 ? 255 : 0)) },
        },
        {
          name: 'Price',
          left: 115, top: 65, right: 185, bottom: 95,
          imageData: rectImg(70, 30, '#ffffff'),
          text: {
            text: '$99',
            transform: [1, 0, 0, 1, 150, 88],
            style: { font: { name: 'Helvetica-Bold' }, fontSize: 24, fillColor: { r: 255, g: 255, b: 255 } },
            styleRuns: [{ length: 3, style: { font: { name: 'Helvetica-Bold' }, fontSize: 24, fillColor: { r: 255, g: 255, b: 255 } } }],
            paragraphStyle: { justification: 'center' },
          },
        },
      ],
    },
  ];
  return new Uint8Array(writePsdUint8Array({ width: 300, height: 200, children, imageData: rectImg(300, 200, '#eeeeee') }, { noBackground: true }));
}

it('copies a group into another doc preserving live text, vector shape, clipping, mask, blend, opacity, and effects', async () => {
  const { folder, kit } = makeEnv({ 'kit.psd': sampleKitPsd() });
  const source = await kit.openFile('kit.psd'), card = source.one('Card');
  const dest = kit.newFile({ width: 400, height: 300 });
  const { layer, notes } = takeInto(card, dest, { shiftToOrigin: true });
  expect(notes).toEqual([]);
  layer.move({ left: 20, top: 30 });
  dest.saveCopy('out.psd');

  const saved = readPsd(folder.results[0]!.bytes, { useImageData: true });
  const group = saved.children![0]!;
  expect(group.name).toBe('Card');
  const [plate, stripe, masked, price] = group.children!;
  expect([plate!.name, plate!.left, plate!.top, plate!.right, plate!.bottom]).toEqual(['Plate', 20, 30, 120, 90]);
  expect(plate!.vectorFill?.type).toBe('color');
  expect(plate!.vectorMask?.paths?.length).toBe(1);
  expect(plate!.effects?.dropShadow?.length).toBe(1);
  expect([stripe!.clipping, stripe!.blendMode, Math.round((stripe!.opacity ?? 1) * 100)]).toEqual([true, 'multiply', 50]);
  expect(masked!.mask?.imageData?.width).toBe(40);
  expect(price!.text?.text).toBe('$99');
  expect(price!.text?.style?.font?.name).toBe('Helvetica-Bold');
  expect(price!.text?.paragraphStyle?.justification).toBe('center');
});

it('scales shapes (with fromVectorData mask), real masks, text, and effects cleanly without throwing', async () => {
  const { folder, kit } = makeEnv({ 'kit.psd': sampleKitPsd() });
  const source = await kit.openFile('kit.psd'), card = source.one('Card');
  const dest = kit.newFile({ width: 400, height: 300 });
  const { layer } = takeInto(card, dest, { shiftToOrigin: true });
  layer.resize({ width: 200 });
  layer.move({ left: 10, top: 15 });
  dest.saveCopy('scaled.psd');

  const saved = readPsd(folder.results[0]!.bytes, { useImageData: true });
  const [plate, , masked, price] = saved.children![0]!.children!;
  // Shape stays live vector shape and doubled in size (100x60 -> 200x120) with sharp pixels.
  expect([plate!.left, plate!.top, plate!.right, plate!.bottom]).toEqual([10, 15, 210, 135]);
  expect(plate!.vectorMask?.paths?.length).toBe(1);
  expect(plate!.vectorFill?.type).toBe('color');
  // Real mask scaled 2x (40x30 -> 80x60).
  expect([masked!.mask!.imageData!.width, masked!.mask!.imageData!.height]).toEqual([80, 60]);
  // Live text font size doubled (24 -> 48).
  const t = price!.text!.transform!;
  expect(Math.round((price!.text!.style!.fontSize ?? 0) * Math.hypot(t[2]!, t[3]!))).toBe(48);
  // Drop shadow distance scaled 2x (4 -> 8).
  expect(plate!.effects!.dropShadow![0]!.distance!.value).toBe(8);
});

it('turns smart objects into pixels and names them explicitly while keeping siblings live', async () => {
  const inner = writePsdUint8Array({ width: 20, height: 20, children: [{ name: 'in', left: 0, top: 0, imageData: rectImg(20, 20, '#ff0000') }] }, { noBackground: true });
  const id = '11111111-2222-3333-4444-555555555555';
  const bytes = new Uint8Array(writePsdUint8Array({
    width: 200, height: 100, imageData: rectImg(200, 100, '#ffffff'),
    linkedFiles: [{ id, name: 'logo.psd', type: '8BPS', creator: '8BIM', data: inner }],
    children: [{
      name: 'Header', opened: true, children: [
        { name: 'Logo', left: 10, top: 10, imageData: rectImg(30, 30, '#aa2222'), placedLayer: { id, type: 'raster', transform: [10, 10, 40, 10, 40, 40, 10, 40], width: 20, height: 20, resolution: { units: 'Density', value: 72 } } },
        { name: 'Brand', left: 50, top: 15, imageData: rectImg(60, 20, '#000000'), text: { text: 'Shop', transform: [1, 0, 0, 1, 50, 30], style: { font: { name: 'Helvetica' }, fontSize: 18, fillColor: { r: 0, g: 0, b: 0 } } } },
      ],
    }],
  }, { noBackground: true }));
  const { folder, kit } = makeEnv({ 'smart.psd': bytes });
  const source = await kit.openFile('smart.psd'), dest = kit.newFile({ width: 200, height: 100 });
  const { notes } = takeInto(source.one('Header'), dest, { shiftToOrigin: true });
  dest.saveCopy('out.psd');
  expect(notes.some((n) => n.includes('Logo') && n.includes('pixels'))).toBe(true);
  const [logo, brand] = readPsd(folder.results[0]!.bytes, { useImageData: true }).children![0]!.children!;
  expect(logo!.placedLayer).toBeUndefined();
  expect(logo!.imageData?.width).toBe(30);
  expect(brand!.text?.text).toBe('Shop');
});
