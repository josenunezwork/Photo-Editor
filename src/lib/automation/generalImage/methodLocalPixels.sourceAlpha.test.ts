import { expect, it } from 'vitest';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { prepareProjectMethodNativePixels } from '@/lib/automation/project/jobs/projectMethodNativePixels';
import { cutoutDraftPixels, isSourceAlphaMatte } from './methodLocalPixels';
import { runLocalMethod, type LocalMethodCandidate, type LocalMethodSource } from './methodLocalRunner';
import { localMethodWorkingSource } from './methodLocalSubject';
import { sampleTestVersion } from './methodSampleTestFixtures';

const SIZE = 240, PRODUCT = [60, 90, 150] as const;
const HIDDEN = { black: [0, 0, 0], white: [255, 255, 255], colour: [20, 190, 60] } as const;

/** One product with a six-pixel soft alpha edge; the clear pixels hide `hidden`. */
function cutout(hidden: readonly number[], size = SIZE): LocalMethodSource {
  const rgba = new Uint8Array(size * size * 4), at = (share: number) => Math.round(size * share);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const alpha = Math.round(255 * Math.max(0, Math.min(1, Math.min(x - at(0.08), at(0.92) - x, y - at(0.2), at(0.8) - y) / 6)));
    rgba.set(alpha ? [...PRODUCT, alpha] : [...hidden, 0], (y * size + x) * 4);
  }
  return { width: size, height: size, rgba, identity: 'cutout', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}
const alphaOf = (rgba: Uint8Array) => Uint8Array.from({ length: rgba.length / 4 }, (_, i) => rgba[i * 4 + 3]!);

it('draws and keeps a transparent photo in its own edge colours, whatever its clear pixels hide', async () => {
  const { definition } = await sampleTestVersion(SIZE);
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
  const look = { ...definition, artifact: { ...definition.artifact, logos: { policy: 'keep' as const }, maxEnlargement: 1.25 } };
  const pictures: Uint8Array[] = [];
  for (const [name, hidden] of Object.entries(HIDDEN)) {
    const source = cutout(hidden), result = await runLocalMethod(look, source);
    const candidate = (result.status === 'checks-passed' ? result.candidate : result.draft) as LocalMethodCandidate | undefined;
    if (!candidate) throw new Error(`${name}: ${JSON.stringify(result.receipt.failures)}`);
    pictures.push(candidate.preview.rgba);
    // Keep's editable layer: the photo's own colour and coverage on every visible pixel.
    const { foreground, alpha } = prepareProjectMethodNativePixels(candidate);
    let wrong = 0;
    for (let i = 0; i < alpha.length; i++) {
      const own = source.rgba[i * 4 + 3]!;
      if (Math.abs(alpha[i]! * 255 - own) > 0.51) wrong++;
      if (foreground[i * 4 + 3] !== 255) wrong++;
      if (own) PRODUCT.forEach((value, c) => { if (foreground[i * 4 + c] !== value) wrong++; });
    }
    expect(wrong, name).toBe(0);
  }
  expect(pictures[1]).toEqual(pictures[0]);
  expect(pictures[2]).toEqual(pictures[0]);
  // A mix of one product colour and one backdrop lies on their line in linear light; an edge tint does not.
  const share = PRODUCT.map(value => srgbToLinearChannel(value / 255));
  const [red, green, blue] = share as [number, number, number], picture = pictures[0]!, backdrop = [...picture.subarray(0, 3)].map(v => srgbToLinearChannel(v / 255));
  let tinted = 0;
  for (let i = 0; i < picture.length; i += 4) {
    const coverage = (backdrop[0]! - srgbToLinearChannel(picture[i]! / 255)) / (backdrop[0]! - red);
    [green, blue].forEach((value, c) => {
      const expected = 255 * linearToSrgbChannel(coverage * value + (1 - coverage) * backdrop[c + 1]!);
      if (Math.abs(expected - picture[i + c + 1]!) > 3) tinted++;
    });
  }
  expect(tinted).toBe(0);
});

it('averages a reduced draft by coverage, so hidden colours stay out of its edge', () => {
  const source = cutout(HIDDEN.colour, 1000), working = localMethodWorkingSource(source);
  const pixels = cutoutDraftPixels(source, alphaOf(source.rgba), working);
  expect(working.width).toBeLessThan(1000);
  let partly = 0, wrong = 0;
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] !== 0) {
    partly += +(pixels[i + 3] !== 255);
    PRODUCT.forEach((value, c) => { if (pixels[i + c] !== value) wrong++; });
  }
  expect(wrong).toBe(0);
  expect(partly).toBeGreaterThan(100);
});

it('takes only the photo\'s own transparency as such: not an opaque photo, a model\'s matte or a stray clear pixel', () => {
  const { rgba } = cutout(HIDDEN.black), own = alphaOf(rgba);
  expect(isSourceAlphaMatte(rgba, own)).toBe(true);
  expect(isSourceAlphaMatte(rgba, own.map((value, i) => i < own.length / 2 ? 0 : value))).toBe(true);
  expect(isSourceAlphaMatte(rgba, own.map(value => value >> 1))).toBe(false);
  const opaque = rgba.slice();
  for (let i = 3; i < opaque.length; i += 4) opaque[i] = 255;
  opaque[3] = 0;
  expect(isSourceAlphaMatte(opaque, alphaOf(opaque))).toBe(false);
});
