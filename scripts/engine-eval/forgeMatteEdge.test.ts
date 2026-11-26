import { describe, expect, it } from 'vitest';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { measureOutsideMatteViolation } from '@/lib/automation/generalImage/measuredVerification';
import { runSource } from '@/lib/automation/generalImage/sources';
import { layerSourceVerificationMatte, renderLayerSource } from '@/lib/automation/generalImage/sources/layerSourceComposite';
import { forgeMatteEdge, MATTE_EDGE_CASES } from './forgeMatteEdge';

describe('known-answer mixed photo edges in the LayerProgram compositor', () => {
  it.each(MATTE_EDGE_CASES)('reduces %s error on the contour and inside a hole, with byte-exact Keep', async kind => {
    const width = 112, height = 90;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        data.set([60 + (x >> 2), 105 + (y >> 2), 150 + ((x + y) >> 3), 255], (y * width + x) * 4);
      }
    }
    const sample = forgeMatteEdge({ width, height, data }, 'tests/fixtures/photos/smb/contour.png', kind);
    const old = await sample.execute(true);
    const result = await sample.execute();
    expect(sample.imageBandError(result.raster)).toBeLessThan(sample.imageBandError(old.raster) * 0.65);
    expect(sample.imageBandError(result.raster, sample.interiorBand)).toBeLessThan(sample.imageBandError(old.raster, sample.interiorBand) * 0.85);
    expect(sample.outside(result.raster)).toMatchObject({ violatedPixels: 0, maxDelta: 0 });
    const retained = buildLayerProgramOperationRaster(result);
    const published = renderLayerProgramPublication(sample.source, retained.programSteps!);
    expect(published.after.data).toEqual(result.raster.data);
  });
});

it('grows the repair hole past the mixed pixels and fences a hostile patch at publication', async () => {
  const width = 40, height = 30;
  const mask = new Uint8Array(width * height);
  const data = new Uint8Array(width * height * 4);
  const bg = [44, 88, 122, 255];
  const subject = [223, 24, 39, 255];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const core = x >= 12 && x < 27 && y >= 8 && y < 22;
      mask[i] = core ? 255 : 0;
      data.set(core ? subject : x === 11 && y >= 8 && y < 22 ? [147, 70, 99, 255] : bg, i * 4);
    }
  }
  const source = { width, height, data };
  const roi = { x: 0, y: 0, width, height };
  const mixed = 15 * width + 11;
  const cleanTail = mixed - 1;
  const outside = mixed - 5;
  const repair = { inpaint: 'lama' } as const;
  const partAtlas: PartAtlas = {
    workingSize: source, nativeSize: source, getMask: () => mask, isReliable: () => true, listPicks: () => [], listParts: () => ['mark'],
  };
  const matte = { ...resolveMatte({ part: 'mark' }, undefined, partAtlas, 'working'), roi };
  const result = await renderLayerSource(repair, { ...source, roi }, matte, undefined, (_op, crop, hole) => {
    expect(hole[mixed]).toBe(255);
    expect(hole[cleanTail]).toBe(255);
    const output = new Uint8Array(crop.data.length).fill(255);
    for (let i = 0; i < hole.length; i++) {
      if (hole[i]) output.set(bg, i * 4);
    }
    return { ...crop, data: output };
  }, source, 'none');
  expect(result.raster.data.slice(mixed * 4, mixed * 4 + 4)).toEqual(Uint8Array.from(bg));
  expect(result.raster.data.slice(outside * 4, outside * 4 + 4)).toEqual(data.slice(outside * 4, outside * 4 + 4));

  const verifiedMatte = layerSourceVerificationMatte(repair, matte);
  expect(measureOutsideMatteViolation(source, result.raster, [verifiedMatte]).violatedPixels).toBe(0);
  const leaked = result.raster.data.slice();
  leaked[outside * 4] = 0;
  expect(measureOutsideMatteViolation(source, { ...source, data: leaked }, [verifiedMatte]).violatedPixels).toBe(1);

  const repainted = await renderLayerSource({ fill: 'match-ring' }, { ...source, roi }, matte, undefined, runSource, source, 'none');
  expect(repainted.raster.data.slice(mixed * 4, mixed * 4 + 4)).toEqual(Uint8Array.from(bg));

  const protectedMatte = { ...matte, edge: 'bounded' as const };
  const bounded = await renderLayerSource(repair, { ...source, roi }, protectedMatte, undefined, (_op, crop, hole) => {
    expect(hole[mixed]).toBe(0);
    return { ...crop, data: new Uint8Array(crop.data.length).fill(255) };
  }, source, 'none');
  expect(bounded.raster.data.slice(mixed * 4, mixed * 4 + 4)).toEqual(data.slice(mixed * 4, mixed * 4 + 4));
});

it('treats a narrow protected slot as a contour and preserves its centre byte for byte', async () => {
  const width = 24, height = 24;
  const data = new Uint8Array(width * height * 4);
  const selection = new Uint8Array(width * height).fill(255);
  const slot = new Uint8Array(width * height);
  const oldColour = [48, 87, 142];
  const hardware = [238, 219, 193];
  const target = [85, 132, 78];
  const mixed = (front: number[], back: number[]) => front.map((code, c) =>
    encodeLinear(0.6 * SRGB8_TO_LINEAR[code]! + 0.4 * SRGB8_TO_LINEAR[back[c]!]!));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x === 12) slot[y * width + x] = 255;
      const rgb = x === 12 ? hardware : (x === 11 || x === 13) ? mixed(oldColour, hardware) : oldColour;
      data.set([...rgb, 255], (y * width + x) * 4);
    }
  }
  const source = { width, height, data };
  const roi = { x: 0, y: 0, width, height };
  const atlas: PartAtlas = {
    workingSize: source, nativeSize: source, getMask: ref => 'part' in ref && ref.part === 'slot' ? slot : selection,
    isReliable: () => true, listPicks: () => [], listParts: () => ['surface', 'slot'],
  };
  const matte = resolveMatte({ part: 'surface' }, { part: 'slot' }, atlas, 'working');
  const result = await renderLayerSource({ fill: [85, 132, 78] }, { ...source, roi }, matte, undefined, runSource, source, 'none');
  const pixel = (x: number) => [...result.raster.data.slice((12 * width + x) * 4, (12 * width + x) * 4 + 3)];
  expect(pixel(12)).toEqual(hardware);
  const wanted = mixed(target, hardware);
  for (const x of [11, 13]) {
    expect(Math.max(...pixel(x).map((code, channel) => Math.abs(code - wanted[channel]!)))).toBeLessThanOrEqual(2);
  }
});
