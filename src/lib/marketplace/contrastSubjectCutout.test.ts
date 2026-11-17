import { describe, expect, it } from 'vitest';
import { contrastSubjectCutout } from './contrastSubjectCutout';
import { plainBackgroundCutout } from './plainBackgroundCutout';

function photo(width = 240, height = 180) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const box = (x0: number, y0: number, x1: number, y1: number, rgb: readonly number[]) => {
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) data.set([...rgb, 255], (y * width + x) * 4);
  };
  return { width, height, data, box };
}

describe('contrast subject recovery', () => {
  it('recovers a dark centred object when a mixed border defeats the uniform-border path', () => {
    const source = photo();
    source.box(90, 35, 180, 145, [44, 39, 32]);
    source.box(239, 70, 240, 130, [130, 120, 110]);
    expect(plainBackgroundCutout(source)).toBeNull();
    const cutout = contrastSubjectCutout(source)!;
    expect(cutout).not.toBeNull();
    expect(cutout.alpha[90 * source.width + 130]).toBe(255);
    expect(cutout.alpha[20 * source.width + 20]).toBe(0);
    expect(cutout.coverage).toBeGreaterThan(0.1);
    expect(cutout.paletteShare).toBeGreaterThan(0.8);
  });
  it('uses chromatic support to separate a coloured object from neutral printing on a dark surface', () => {
    const source = photo();
    source.box(20, 120, 220, 155, [155, 155, 155]);
    source.box(80, 40, 155, 110, [165, 25, 20]);
    source.box(95, 60, 135, 90, [220, 220, 220]);
    source.box(110, 65, 115, 85, [0, 0, 0]);
    const cutout = contrastSubjectCutout(source)!;
    expect(cutout.alpha[75 * source.width + 112]).toBe(255);
    expect(cutout.alpha[140 * source.width + 30]).toBe(0);
    expect(cutout.alpha[70 * source.width + 100]).toBe(255);
  });
  it('keeps separate substantial objects in a set rather than requiring one 90% component', () => {
    const source = photo();
    source.box(45, 45, 105, 140, [160, 30, 20]);
    source.box(130, 45, 190, 140, [150, 35, 22]);
    const cutout = contrastSubjectCutout(source)!;
    expect(cutout.alpha[80 * source.width + 75]).toBe(255);
    expect(cutout.alpha[80 * source.width + 155]).toBe(255);
    expect(cutout.alpha[80 * source.width + 118]).toBe(0);
  });
  it('does not erase source-frame contact during morphological closing', () => {
    const source = photo();
    source.box(90, 40, 240, 130, [70, 70, 70]);
    const cutout = contrastSubjectCutout(source)!;
    expect(cutout).not.toBeNull();
    expect(cutout.alpha[80 * source.width + 239]).toBe(255);
    expect(cutout.borderContact).toBeGreaterThan(0.1);
  });
  it('bounds its image grid above the selfie resolution and retains aspect ratio', () => {
    const source = photo(1200, 800);
    source.box(400, 200, 800, 650, [80, 75, 70]);
    const cutout = contrastSubjectCutout(source)!;
    expect(cutout.width).toBe(768);
    expect(cutout.height).toBe(512);
    expect(cutout.alpha).toHaveLength(768 * 512);
  });
  it('cannot manufacture a subject from the prior on an otherwise featureless photograph', () => {
    const source = photo();
    const prior = new Uint8Array(source.width * source.height);
    for (let y = 30; y < 150; y += 1) prior.fill(255, y * source.width + 60, y * source.width + 180);
    expect(contrastSubjectCutout(source, prior)).toBeNull();
  });
  it('rejects tiny scatter and a near-whole-frame foreground', () => {
    const source = photo();
    for (let y = 5; y < 175; y += 8) for (let x = 5; x < 235; x += 8) source.box(x, y, x + 1, y + 1, [255, 255, 255]);
    expect(contrastSubjectCutout(source)).toBeNull();
    const full = photo(); full.box(3, 3, 237, 177, [255, 255, 255]);
    expect(contrastSubjectCutout(full)).toBeNull();
  });
  it('rejects inconsistent grids, transparency and a mismatched prior without altering the input', () => {
    const source = photo(), original = source.data.slice();
    expect(contrastSubjectCutout({ ...source, width: 0 })).toBeNull();
    expect(contrastSubjectCutout(source, new Uint8Array(1))).toBeNull();
    source.data[3] = 0;
    expect(contrastSubjectCutout(source)).toBeNull();
    source.data[3] = 255;
    expect(source.data).toEqual(original);
  });
});


it('drops a disconnected frame-cropped region while retaining the primary product', () => {
  const source = photo();
  source.box(90, 20, 240, 105, [80, 75, 65]);
  source.box(90, 130, 240, 180, [50, 48, 42]);
  const cutout = contrastSubjectCutout(source)!;
  expect(cutout.alpha[70 * source.width + 130]).toBe(255);
  expect(cutout.alpha[150 * source.width + 130]).toBe(0);
  expect(cutout.borderContact).toBeGreaterThan(0);
});

it('retains a shallow backdrop gap in a metal loop while keeping deep label lettering opaque', () => {
  const source = photo();
  source.box(70, 60, 170, 150, [70, 65, 60]);
  source.box(100, 35, 140, 65, [180, 160, 110]);
  source.box(103, 38, 137, 57, [0, 0, 0]);
  source.box(110, 95, 113, 118, [0, 0, 0]);
  const cutout = contrastSubjectCutout(source)!;
  expect(cutout.alpha[45 * source.width + 120]).toBe(0);
  expect(cutout.alpha[105 * source.width + 111]).toBe(255);
});


it('supports neutral tags between coloured parts instead of cropping them to a fixed dilation radius', () => {
  const source = photo(300, 240);
  source.box(65, 35, 110, 180, [170, 20, 20]);
  source.box(200, 35, 245, 180, [170, 20, 20]);
  source.box(110, 100, 200, 175, [210, 210, 210]);
  source.box(135, 115, 150, 155, [0, 0, 0]);
  const cutout = contrastSubjectCutout(source)!;
  expect(cutout.alpha[120 * source.width + 160]).toBe(255);
  expect(cutout.alpha[130 * source.width + 140]).toBe(255);
  expect(cutout.alpha[220 * source.width + 160]).toBe(0);
});


it('does not let isolated colour flecks pull neutral printed cloth into the subject outline', () => {
  const source = photo(300, 240);
  source.box(80, 35, 200, 125, [170, 20, 20]);
  source.box(20, 170, 280, 220, [180, 160, 175]);
  for (let x = 30; x < 280; x += 13) source.box(x, 200, x + 2, 202, [160, 40, 90]);
  const cutout = contrastSubjectCutout(source)!;
  expect(cutout.alpha[80 * source.width + 130]).toBe(255);
  expect(cutout.alpha[190 * source.width + 130]).toBe(0);
});
