import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import { CHAIN_CASES, chainMask, decodeGoldens, PARITY_CASES, parityDifference, parityImage } from './adjustmentParity.testFixture';
import goldens from './adjustmentParity.goldens.json';
import chainGoldens from './adjustmentChainParity.goldens.json';

/** A blur past 24 px runs on the editor's block grid, which the CPU matches to a last bit that Clarity then multiplies. */
const WIDE_BLUR = /^clarity: wide \(long\)/;
/**
 * Pixels that may differ by more, per chain. Both cases multiply the last bit of the step before, which each graphics
 * chip rounds its own way: Shadows-Highlights near full lightness, and the hue of a white that is a half float off grey.
 */
const LAST_BIT: Readonly<Record<string, number>> = {
  'color-balance, hue-saturation (swatches)': 1,
  'shadows-highlights, hue-saturation (swatches)': 1,
  'vignette, shadows-highlights (swatches)': 1,
  'temperature, exposure, shadows-highlights (scene)': 4,
};

it('draws what the editor shaders drew, for every operation and parameter', () => {
  const editor = decodeGoldens(goldens);
  const rows = PARITY_CASES.map(({ name, image, node }) => {
    const source = parityImage(image);
    const { width, height } = source;
    const drawn = applyAdjustmentNodeToRaster(source, { x: 0, y: 0, width, height }, null, node);
    return { name, ...parityDifference(drawn.data, editor.get(name)!) };
  });
  // PARITY_OUT=<file> writes the whole table: largest and mean difference per case, in 8-bit levels.
  if (process.env.PARITY_OUT) writeFileSync(process.env.PARITY_OUT, JSON.stringify(rows));
  expect(rows.filter(({ name, max }) => max > (WIDE_BLUR.test(name) ? 2 : 1))).toEqual([]);
});

it('draws several adjustments in a row as the editor exports them', () => {
  const editor = decodeGoldens(chainGoldens, CHAIN_CASES);
  const rows = CHAIN_CASES.map(({ name, image, steps }) => {
    let drawn = parityImage(image);
    const { width, height } = drawn;
    for (const { node, masked } of steps) {
      drawn = applyAdjustmentNodeToRaster(drawn, { x: 0, y: 0, width, height }, masked ? chainMask(width, height) : null, node);
    }
    const exported = editor.get(name)!;
    const limit = /wide/.test(name) ? 2 : 1;
    const over = new Set<number>();
    drawn.data.forEach((value, i) => {
      if (exported[i - (i % 4) + 3] !== 0 && Math.abs(value - exported[i]!) > limit) over.add(i >> 2);
    });
    return { name, ...parityDifference(drawn.data, exported), over: over.size };
  });
  if (process.env.PARITY_OUT) writeFileSync(`${process.env.PARITY_OUT}.chains.json`, JSON.stringify(rows));
  expect(rows.filter(({ name, over }) => over > (LAST_BIT[name] ?? 0))).toEqual([]);
});
