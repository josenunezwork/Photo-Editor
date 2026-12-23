import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import { decodeGoldens, PARITY_CASES, parityDifference, parityImage } from './adjustmentParity.testFixture';
import goldens from './adjustmentParity.goldens.json';

/** Blurs wider than the direct kernel: both sides approximate them, each on its own coarser grid. */
const WIDE_BLUR = /^(unsharp-mask: wide|clarity: (older rule|default)) \(/;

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
