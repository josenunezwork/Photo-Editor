import { expect, it } from 'vitest';
import { renderLocalCutout, renderLocalMaskedTone, type CutoutSkill } from './operationDeviceSkill';
import { ROLE_PROGRAM_SCHEMA } from './roleProgramTypes';

it('blends an HDR exposure before clipping, preserving alpha and exterior bytes at the native grid', () => {
  const width = 4, height = 1;
  const source = { width, height, data: Uint8Array.from([
    224, 224, 224, 255, 224, 224, 224, 200,
    224, 224, 224, 255, 224, 224, 224, 200,
  ]) };
  const tone = renderLocalMaskedTone(source, Uint8Array.of(128, 0), { width: 2, height: 1 }, 1000);
  expect(tone.data).toEqual(Uint8Array.from([
    255, 255, 255, 255, 255, 255, 255, 200,
    224, 224, 224, 255, 224, 224, 224, 200,
  ]));
});

it.each([0, 0.5, 1, 2])('retains a half-coverage subject pixel at edge softness %s', edgeSoftness => {
  const width = 32, height = 32;
  const data = new Uint8Array(width * height * 4);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set([40, 80, 160, 255], (y * width + x) * 4);
      if (x >= 8 && x < 24 && y >= 8 && y < 24) mask[y * width + x] = 255;
    }
  }
  const edge = 16 * width + 8;
  mask[edge] = 128;
  mask[edge - 1] = 127;
  const operation: CutoutSkill = {
    kind: 'cutout-background',
    parameters: { left: 2500, top: 2500, right: 7500, bottom: 7500, mode: 'transparent', red: 0, green: 0, blue: 0 },
    variants: [{ edgeSoftness: 1 }],
  };
  const cutout = renderLocalCutout({ width, height, data }, mask, { width, height }, operation, { edgeSoftness }, { sourceGrid: true });
  expect(cutout?.image.data[edge * 4 + 3]).toBe(edgeSoftness === 0 ? 255 : 128);
  expect(cutout?.image.data[(edge - 1) * 4 + 3]).toBe(edgeSoftness === 0 ? 0 : Math.round(128 - 1 / edgeSoftness));
  expect(cutout?.image.data[3]).toBe(0);
  if (edgeSoftness === 0) {
    const legacy = renderLocalCutout({ width, height, data }, mask, { width, height }, operation, { edgeSoftness },
      { sourceGrid: true, catalogueRevision: ROLE_PROGRAM_SCHEMA });
    expect(legacy?.image.data[edge * 4 + 3]).toBe(0);
  }
});
