import { describe, expect, it } from 'vitest';

import { convolveStroke } from './convolve';

/** A 3x3 drawable from nine RGBA texels, row-major. */
function image(texels: ReadonlyArray<readonly [number, number, number, number]>): Uint8Array {
  return Uint8Array.from(texels.flat());
}

const RED = [255, 0, 0, 255] as const;
const CLEAR_BLACK = [0, 0, 0, 0] as const;
const CLEAR_WHITE = [255, 255, 255, 0] as const;
const GREY = [128, 128, 128, 255] as const;
const centre = (pixels: Uint8Array) => [...pixels.slice(16, 20)];
const whole = { x: 0, y: 0, w: 3, h: 3 };
const full = new Float32Array(9).fill(1);

describe('Blur/Sharpen next to transparency', () => {
  it('does not blur the hidden colour of fully transparent neighbours into a visible edge', () => {
    // A red cut-out edge: the left column is erased (alpha 0) and still stores black.
    const source = image([
      CLEAR_BLACK, RED, RED,
      CLEAR_BLACK, RED, RED,
      CLEAR_BLACK, RED, RED,
    ]);
    const blurred = convolveStroke(source, 3, 3, full, whole, 'blur', 100);
    expect(centre(blurred)).toEqual([255, 0, 0, 255]);
  });

  it('does not sharpen a visible edge against hidden colour under alpha 0', () => {
    const source = image([
      CLEAR_WHITE, GREY, GREY,
      CLEAR_WHITE, GREY, GREY,
      CLEAR_WHITE, GREY, GREY,
    ]);
    const sharpened = convolveStroke(source, 3, 3, full, whole, 'sharpen', 100);
    expect(centre(sharpened)).toEqual([128, 128, 128, 255]);
  });

  it('weights a half-transparent neighbour by its alpha', () => {
    const half = [0, 0, 0, 128] as const;
    const opaque = image([RED, RED, RED, [0, 0, 0, 255], RED, RED, RED, RED, RED]);
    const partial = image([RED, RED, RED, half, RED, RED, RED, RED, RED]);
    const opaqueRed = centre(convolveStroke(opaque, 3, 3, full, whole, 'blur', 100))[0]!;
    const partialRed = centre(convolveStroke(partial, 3, 3, full, whole, 'blur', 100))[0]!;
    expect(opaqueRed).toBeLessThan(255);
    expect(partialRed).toBeGreaterThan(opaqueRed);
    expect(partialRed).toBeLessThan(255);
  });

  it('leaves the stored colour of a fully transparent pixel alone', () => {
    const source = image([RED, RED, RED, RED, CLEAR_BLACK, RED, RED, RED, RED]);
    const blurred = convolveStroke(source, 3, 3, full, whole, 'blur', 100);
    expect(centre(blurred)).toEqual([0, 0, 0, 0]);
  });
});
