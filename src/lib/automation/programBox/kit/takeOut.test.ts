import { expect, it } from 'vitest';
import { readPsd, writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';

import { makeCommands } from './commands';
import { joinPsd, splitPsd } from './container';
import type { KitFolder } from './folder';
import type { Doc } from './kit';
import { diffLayerTraits, traitsOfRecord } from './layerTraits';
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

it('scales layer effects on groups when resizing', async () => {
  const bytes = new Uint8Array(writePsdUint8Array({
    width: 300, height: 200, imageData: rectImg(300, 200, '#eeeeee'),
    children: [{
      name: 'ShadowGroup',
      opened: true,
      blendMode: 'pass through',
      effects: { dropShadow: [{ enabled: true, present: true, showInDialog: true, color: { r: 0, g: 0, b: 0 }, opacity: 0.4, angle: 90, distance: { units: 'Pixels', value: 4 }, size: { units: 'Pixels', value: 6 }, blendMode: 'multiply' }] },
      children: [{ name: 'Box', left: 50, top: 40, right: 150, bottom: 100, imageData: rectImg(100, 60, '#224466') }],
    }],
  }, { noBackground: true }));
  const { folder, kit } = makeEnv({ 'grp.psd': bytes });
  const doc = await kit.openFile('grp.psd');
  doc.one('ShadowGroup').resize({ width: 200 });
  doc.saveCopy('scaled-group.psd');

  const saved = readPsd(folder.results[0]!.bytes, { useImageData: true });
  const group = saved.children![0]!;
  expect(group.effects?.dropShadow?.[0]?.distance?.value).toBe(8);
  expect(group.effects?.dropShadow?.[0]?.size?.value).toBe(12);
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

it('preserves both raster mask (-2) and vector realMask (-3) when scaling and when crossing .psb to .psd', async () => {
  const dualLayer: PsdLayer = {
    name: 'DualMask', left: 10, top: 10, right: 50, bottom: 50,
    imageData: rectImg(40, 40, '#224466'),
    vectorFill: { type: 'color', color: { r: 34, g: 68, b: 102 } },
    vectorMask: { paths: [rectPath(10, 10, 50, 50)] },
    mask: { left: 10, top: 10, right: 50, bottom: 50, defaultColor: 0, imageData: grayMask(40, 40, (x) => (x < 20 ? 255 : 0)) },
    realMask: { left: 10, top: 10, right: 50, bottom: 50, defaultColor: 0, fromVectorData: true, imageData: grayMask(40, 40, (_x, y) => (y < 20 ? 255 : 0)) },
  };
  for (const psb of [false, true]) {
    const bytes = new Uint8Array(writePsdUint8Array({ width: 100, height: 100, imageData: rectImg(100, 100, '#ffffff'), children: [dualLayer] }, { noBackground: true, psb }));
    const srcName = psb ? 'dual.psb' : 'dual.psd';
    const { folder, kit } = makeEnv({ [srcName]: bytes });
    const src = await kit.openFile(srcName);
    const dst = kit.newFile({ width: 200, height: 200 });
    const { layer, notes } = takeInto(src.one('DualMask'), dst, { shiftToOrigin: true });
    expect(notes).toEqual([]);
    layer.resize({ width: 80 });
    dst.saveCopy('out.psd');
    const outBytes = folder.results[0]!.bytes;
    const afterRec = splitPsd(outBytes).records[0]!;
    const afterAg = readPsd(outBytes, { useImageData: true }).children![0]!;
    expect(afterRec.channels.map((c) => c.id)).toEqual(expect.arrayContaining([-2, -3]));
    expect(afterRec.mask.length).toBeGreaterThanOrEqual(36);
    expect(afterAg.mask?.imageData?.width).toBe(80);
    expect(afterAg.realMask?.imageData?.width).toBe(80);
  }
});

it('preserves blendMode, opacity, mask, and effects when turning smart objects with filterFX into pixels', async () => {
  const inner = writePsdUint8Array({ width: 20, height: 20, children: [{ name: 'in', left: 0, top: 0, imageData: rectImg(20, 20, '#ff0000') }] }, { noBackground: true });
  const id = '33333333-2222-3333-4444-555555555555';
  let soBytes: Uint8Array = new Uint8Array(writePsdUint8Array({
    width: 80, height: 80, imageData: rectImg(80, 80, '#ffffff'),
    linkedFiles: [{ id, name: 'x.psd', type: '8BPS', creator: '8BIM', data: inner }],
    children: [
      {
        name: 'MultF', left: 10, top: 10, right: 40, bottom: 40, opacity: 0.6, blendMode: 'multiply',
        imageData: rectImg(30, 30, '#aa2222'),
        placedLayer: { id, type: 'raster', transform: [10, 10, 40, 10, 40, 40, 10, 40], width: 20, height: 20, resolution: { units: 'Density', value: 72 } },
      },
      {
        name: 'BevelF', left: 10, top: 10, right: 50, bottom: 50, opacity: 0.4, blendMode: 'screen',
        imageData: rectImg(40, 40, '#cc4422'),
        mask: { left: 10, top: 10, right: 50, bottom: 50, defaultColor: 0, imageData: grayMask(40, 40, (x) => (x < 20 ? 255 : 0)) },
        effects: { bevel: { enabled: true, present: true, showInDialog: true, style: 'inner bevel', technique: 'smooth', strength: 1, direction: 'up', size: { units: 'Pixels', value: 5 }, soften: { units: 'Pixels', value: 0 }, angle: 120, altitude: 30, highlightBlendMode: 'screen', highlightColor: { r: 255, g: 255, b: 255 }, highlightOpacity: 0.75, shadowBlendMode: 'multiply', shadowColor: { r: 0, g: 0, b: 0 }, shadowOpacity: 0.75 } },
        placedLayer: { id, type: 'raster', transform: [10, 10, 50, 10, 50, 50, 10, 50], width: 20, height: 20, resolution: { units: 'Density', value: 72 } },
      },
    ],
  }, { noBackground: true }));
  const parts = splitPsd(soBytes);
  const tag = new TextEncoder().encode('filterFX');
  soBytes = joinPsd({
    ...parts,
    records: parts.records.map((rec) => ({
      ...rec,
      blocks: rec.blocks.map((b) => {
        if (b.key !== 'SoLd' && b.key !== 'SoLE') return b;
        const next = new Uint8Array(b.data.length + tag.length);
        next.set(b.data, 0); next.set(tag, b.data.length);
        return { ...b, data: next, pad: next.length % 2 };
      }),
    })),
  });
  const { kit } = makeEnv({ 'so.psd': soBytes });
  const src = await kit.openFile('so.psd');
  const dst = kit.newFile({ width: 80, height: 80 });
  const r1 = takeInto(src.one('MultF'), dst);
  const r2 = takeInto(src.one('BevelF'), dst);
  expect([r1.layer.blendMode, r1.layer.opacity]).toEqual(['multiply', 0.6]);
  expect([r2.layer.blendMode, r2.layer.opacity, r2.layer.hasMask, !!r2.layer.effects?.bevel]).toEqual(['screen', 0.4, true, true]);
  expect(r2.layer.maskPicture()!.data[(20 * 80 + 40) * 4]).toBe(0);
  expect(r2.layer.maskPicture()!.data[(20 * 80 + 15) * 4]).toBe(255);
});

it('converts effect colors on groups and smart objects when crossing color profiles', async () => {
  // Synthetic Adobe RGB ICC profile (same straight-gamma form used in layerFaults.test.ts).
  const xyz = [[0.60974, 0.31111, 0.01947], [0.20528, 0.62567, 0.06087], [0.14919, 0.06322, 0.74457]];
  const tags = ['rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC'];
  const icc = new Uint8Array(132 + 6 * 12 + 6 * 20), view = new DataView(icc.buffer);
  const write = (at: number, text: string) => icc.set([...text].map((c) => c.charCodeAt(0)), at);
  write(16, 'RGB XYZ '); write(36, 'acsp'); view.setUint32(128, 6);
  tags.forEach((t, n) => {
    const at = 204 + n * 20;
    write(132 + n * 12, t); view.setUint32(136 + n * 12, at); view.setUint32(140 + n * 12, n < 3 ? 20 : 14);
    if (n < 3) { write(at, 'XYZ '); xyz[n]!.forEach((v, i) => view.setInt32(at + 8 + i * 4, Math.round(v * 65536))); }
    else { write(at, 'curv'); view.setUint32(at + 8, 1); view.setUint16(at + 12, 563); }
  });
  const inner = writePsdUint8Array({ width: 20, height: 20, children: [{ name: 'in', left: 0, top: 0, imageData: rectImg(20, 20, '#3cb450') }] }, { noBackground: true });
  const id = '44444444-2222-3333-4444-555555555555';
  const base = new Uint8Array(writePsdUint8Array({
    width: 100, height: 100, imageData: rectImg(100, 100, '#ffffff'),
    linkedFiles: [{ id, name: 'x.psd', type: '8BPS', creator: '8BIM', data: inner }],
    children: [
      {
        name: 'GrpFx', opened: true,
        effects: { dropShadow: [{ enabled: true, present: true, showInDialog: true, color: { r: 60, g: 180, b: 80 }, opacity: 1, angle: 90, distance: { units: 'Pixels', value: 4 }, size: { units: 'Pixels', value: 4 }, blendMode: 'normal' }] },
        children: [{ name: 'Child', left: 10, top: 10, imageData: rectImg(20, 20, '#3cb450') }],
      },
      {
        name: 'SmartFx', left: 50, top: 10, right: 70, bottom: 30, imageData: rectImg(20, 20, '#3cb450'),
        effects: { dropShadow: [{ enabled: true, present: true, showInDialog: true, color: { r: 60, g: 180, b: 80 }, opacity: 1, angle: 90, distance: { units: 'Pixels', value: 4 }, size: { units: 'Pixels', value: 4 }, blendMode: 'normal' }] },
        placedLayer: { id, type: 'raster', transform: [50, 10, 70, 10, 70, 30, 50, 30], width: 20, height: 20, resolution: { units: 'Density', value: 72 } },
      },
    ],
  }, { noBackground: true }));
  const parts = splitPsd(base);
  const withIcc = joinPsd({ ...parts, resources: [...parts.resources.filter((r) => r.id !== 1039), { sig: '8BIM', id: 1039, name: new Uint8Array([0, 0]), data: icc }] });
  const { kit } = makeEnv({ 'adobe.psd': withIcc });
  const src = await kit.openFile('adobe.psd');
  const dst = kit.newFile({ width: 100, height: 100 });
  const expectedHex = src.colors.outColor('#3cb450');
  const expected = { r: parseInt(expectedHex.slice(1, 3), 16), g: parseInt(expectedHex.slice(3, 5), 16), b: parseInt(expectedHex.slice(5, 7), 16) };
  expect(expected).not.toEqual({ r: 60, g: 180, b: 80 });
  const rGrp = takeInto(src.one('GrpFx'), dst);
  const rSmart = takeInto(src.one('SmartFx'), dst);
  expect(rGrp.layer.effects?.dropShadow?.[0]?.color).toEqual(expected);
  expect(rSmart.layer.effects?.dropShadow?.[0]?.color).toEqual(expected);
});

it('bounds an unmasked solid fill layer to the source canvas so it neither floods a larger doc nor fails resize', async () => {
  const bytes = new Uint8Array(writePsdUint8Array({
    width: 100, height: 100, imageData: rectImg(100, 100, '#ffffff'),
    children: [{ name: 'SolidFill', vectorFill: { type: 'color', color: { r: 200, g: 50, b: 50 } } }],
  }, { noBackground: true }));
  const { kit } = makeEnv({ 'fill.psd': bytes });
  const src = await kit.openFile('fill.psd');
  const dst = kit.newFile({ width: 400, height: 400 });
  const { layer, notes } = takeInto(src.one('SolidFill'), dst, { shiftToOrigin: true });
  expect(notes.some((n) => n.includes('SolidFill'))).toBe(true);
  const drawn = dst.draw();
  expect([...drawn.data.slice((50 * 400 + 50) * 4, (50 * 400 + 50) * 4 + 4)]).toEqual([200, 50, 50, 255]);
  expect([...drawn.data.slice((350 * 400 + 350) * 4, (350 * 400 + 350) * 4 + 4)]).toEqual([0, 0, 0, 0]);
  layer.resize({ width: 200 });
  expect([layer.width, layer.height]).toEqual([200, 200]);
});

it('reports any dropped blend mode, opacity, mask, effect, or clipping through one shared layer-trait audit', async () => {
  const bytes = sampleKitPsd();
  const { kit } = makeEnv({ 'kit.psd': bytes });
  const src = await kit.openFile('kit.psd');
  const stripe = src.one('Stripe');
  const plate = src.one('Plate');
  const masked = src.one('Masked');
  const bare = kit.newFile({ width: 100, height: 100 }).add(fill(20, 20, '#112233'), { name: 'Bare' });
  const bareTraits = traitsOfRecord(bare.doc.file, bare.record, null);
  const stripeLoss = diffLayerTraits('Stripe', traitsOfRecord(src.file, stripe.record, null), bareTraits);
  expect(stripeLoss.join(' ')).toMatch(/blend mode.*multiply/iu);
  expect(stripeLoss.join(' ')).toMatch(/opacity/iu);
  expect(stripeLoss.join(' ')).toMatch(/clipped/iu);
  const plateLoss = diffLayerTraits('Plate', traitsOfRecord(src.file, plate.record, null), bareTraits);
  expect(plateLoss.join(' ')).toMatch(/dropShadow/iu);
  expect(plateLoss.join(' ')).toMatch(/vector mask/iu);
  const maskedLoss = diffLayerTraits('Masked', traitsOfRecord(src.file, masked.record, null), bareTraits);
  expect(maskedLoss.join(' ')).toMatch(/raster mask/iu);
});
