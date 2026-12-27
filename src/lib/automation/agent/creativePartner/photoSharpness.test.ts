import { expect, it, vi } from 'vitest';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1 } from './assignmentTypes';
import { blurToUndo, readPhotoSharpness, withMeasuredSharpening } from './photoSharpness';

/** Upright bars whose sides take `ramp` pixels. */
function bars(ramp: number) {
  const width = 128, height = 64, data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const x = i % width % 32, up = Math.min(1, Math.max(0, (x - 8) / ramp)), down = Math.min(1, Math.max(0, (x - 24) / ramp));
    data.fill(60 + 120 * (up - down), i * 4, i * 4 + 3); data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}
const asked = (...scales: number[]) => {
  const values = scales.map((scalePermille) => ({ kind: 'sharpen', scalePermille, stdDevMilliPixels: 1500 })), scope = { kind: 'whole-photo' };
  return { graph: { operations: values.map((value) => ({ ...value, scope })) }, brief: { clauses: values.map((operation) => ({ operation, scope })) } } as unknown as { graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1 };
};
const amount = (words: string, read: () => number | null, before = asked()) => {
  const { graph, brief } = withMeasuredSharpening(asked(900), before.graph, words, () => ({ sharpness: read(), blur: null }));
  // The draft and what Keep checks it against name one amount.
  expect(brief.clauses[0]!.operation).toMatchObject({ scalePermille: (graph.operations[0] as unknown as { scalePermille: number }).scalePermille });
  return (graph.operations[0] as unknown as { scalePermille: number }).scalePermille;
};

it('sharpens a soft photo as before and a sharp one only a little', () => {
  expect(amount('make it sharp', () => readPhotoSharpness([bars(6)]))).toBe(900);
  expect(amount('make it sharp', () => readPhotoSharpness([bars(1)]))).toBe(200);
  expect(amount('make it sharp', () => readPhotoSharpness([{ ...bars(1), data: new Uint8ClampedArray(128 * 64 * 4) }]))).toBe(900);
});

it('leaves an amount the person named, and a second sharpening, as asked', () => {
  const read = vi.fn(() => 1);
  expect(amount('make it much sharper', read)).toBe(900);
  expect(amount('sharpen it 90%', read)).toBe(900);
  expect(amount('make it sharp', read, asked(300))).toBe(900);
  expect(read).not.toHaveBeenCalled();
});

it('undoes a blur it can read, also when the person says how blurry the photo is', () => {
  for (const [words, scale] of [['make it sharp', 900], ["it's a bit blurry", 300]] as const) {
    const { graph, brief } = withMeasuredSharpening(asked(scale), asked().graph, words, () => ({ sharpness: 0.4, blur: { kind: 'smear', length: 5.5, degrees: 70 } }));
    expect(graph.operations[0]).toMatchObject({ scalePermille: 900, blurMilliPixels: 5500, blurDegrees: 70 });
    expect(brief.clauses[0]!.operation).toMatchObject({ scalePermille: 900, blurMilliPixels: 5500, blurDegrees: 70 });
    expect(blurToUndo(graph.operations[0]!)).toEqual({ amount: 1, blur: { kind: 'smear', length: 5.5, degrees: 70 } });
  }
});
