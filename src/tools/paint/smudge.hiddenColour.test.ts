import { describe, expect, it } from 'vitest';

import { applySmudgeDab, beginSmudgeStroke, extendSmudgeStroke } from './smudge';

const row = (w: number, h = 1) => ({ offset: { x: 0, y: 0 }, rotation: 0, size: { w, h }, sourceSize: { w, h } });

describe('Smudge next to transparency', () => {
  it('drags colour into a transparent area without mixing in the hidden colour stored there', () => {
    // Opaque red, then an erased texel (alpha 0) that still stores black.
    const pixels = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
    const options = { size: 1, hardness: 100, spacing: 100, rate: 50 };
    const stroke = beginSmudgeStroke(pixels, 3, 1, row(3), { x: 0.5, y: 0.5, pressure: 1 }, options, null);
    applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
    // Half the red arrives: still pure red, at half alpha. It was dark red (128, 0, 0).
    expect([...stroke.pixels.slice(4, 8)]).toEqual([255, 0, 0, 128]);
  });

  it('drags transparency over colour without painting the hidden colour it started on', () => {
    // An erased texel that still stores green, then opaque red.
    const pixels = new Uint8Array([0, 255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255]);
    const options = { size: 1, hardness: 100, spacing: 100, rate: 50 };
    const stroke = beginSmudgeStroke(pixels, 3, 1, row(3), { x: 0.5, y: 0.5, pressure: 1 }, options, null);
    applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
    // The red thins to half alpha and stays red. It was olive (128, 128, 0).
    expect([...stroke.pixels.slice(4, 8)]).toEqual([255, 0, 0, 128]);
  });

  it('keeps the stored colour when a texel ends fully transparent', () => {
    const pixels = new Uint8Array([9, 8, 7, 0, 40, 50, 60, 0, 0, 0, 0, 0]);
    const options = { size: 1, hardness: 100, spacing: 100, rate: 100 };
    const stroke = beginSmudgeStroke(pixels, 3, 1, row(3), { x: 0.5, y: 0.5, pressure: 1 }, options, null);
    applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
    expect([...stroke.pixels.slice(4, 8)]).toEqual([40, 50, 60, 0]);
  });
});

describe('Smudge spacing under pen pressure', () => {
  it('leaves no untouched gaps along a light-pressure stroke', () => {
    const width = 100;
    const height = 5;
    const pixels = new Uint8Array(width * height * 4);
    for (let index = 0; index < width * height; index += 1) {
      pixels[index * 4] = index % width < 10 ? 255 : 0;
      pixels[index * 4 + 3] = 255;
    }
    // Size 20 at pressure 0.1 is a 2 px dab; spacing is a share of the dab, not of the nominal size.
    const options = { size: 20, hardness: 100, spacing: 100, rate: 100 };
    const stroke = beginSmudgeStroke(pixels, width, height, row(width, height), { x: 5, y: 2.5, pressure: 0.1 }, options, null);
    extendSmudgeStroke(stroke, { x: 90, y: 2.5, pressure: 0.1 }, options);
    const untouched: number[] = [];
    for (let x = 12; x <= 88; x += 1) {
      if (stroke.pixels[(2 * width + x) * 4] !== 255) untouched.push(x);
    }
    expect(untouched).toEqual([]);
  });
});
