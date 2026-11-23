import { expect, it } from 'vitest';
import { renderLocalMaskedTone } from './operationDeviceSkill';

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
