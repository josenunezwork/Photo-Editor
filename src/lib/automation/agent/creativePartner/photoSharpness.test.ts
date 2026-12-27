import { expect, it, vi } from 'vitest';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1 } from './assignmentTypes';
import { readPhotoSharpness } from '@/lib/photoBlurReading';
import { blurToUndo, withMeasuredSharpening } from './photoSharpness';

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
  return { graph: { regions: [], protection: null, operations: values.map((value, i) => ({ ...value, scope, instanceId: `step-${String(i)}` })) }, brief: { clauses: values.map((operation, i) => ({ operation, scope, clauseId: `clause-${String(i)}` })) } } as unknown as { graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1 };
};
const amount = async (words: string, read: () => number | null, before = asked()) => {
  const { graph, brief } = await withMeasuredSharpening(asked(900), before.graph, words, () => Promise.resolve({ sharpness: read(), grain: false, blur: 'sharp' }));
  // The draft and what Keep checks it against name one amount.
  expect(brief.clauses[0]!.operation).toMatchObject({ scalePermille: (graph.operations[0] as unknown as { scalePermille: number }).scalePermille });
  return (graph.operations[0] as unknown as { scalePermille: number }).scalePermille;
};

it('sharpens a soft photo as before and a sharp one only a little', async () => {
  expect(await amount('make it sharp', () => readPhotoSharpness([bars(6)]))).toBe(900);
  expect(await amount('make it sharp', () => readPhotoSharpness([bars(1)]))).toBe(150);
  expect(await amount('make it sharp', () => readPhotoSharpness([{ ...bars(1), data: new Uint8ClampedArray(128 * 64 * 4) }]))).toBe(900);
});

it('leaves an amount the person named, and a second sharpening, as asked', async () => {
  const read = vi.fn(() => 1);
  expect(await amount('make it much sharper', read)).toBe(900);
  expect(await amount('sharpen it 90%', read)).toBe(900);
  expect(await amount('make it sharp', read, asked(300))).toBe(900);
  expect(read).not.toHaveBeenCalled();
});

it('takes the small step again when a sharp photo is asked to be sharp twice, and the full one while it is soft', async () => {
  const twice = async (sharpness: number) => (await withMeasuredSharpening(asked(1050), asked(150).graph, 'make it sharp', () => Promise.resolve({ sharpness, grain: true, blur: 'sharp' }))).graph.operations;
  expect(await twice(0.7)).toMatchObject([{ kind: 'sharpen', scalePermille: 300 }]);
  expect(await twice(0.3)).toMatchObject([{ kind: 'sharpen', scalePermille: 1050 }]);
});

it('takes the gentle step where undoing a blur would leave rims, also when the person says the photo is blurry', async () => {
  for (const words of ['make it sharp', 'this photo is blurry']) {
    const { graph } = await withMeasuredSharpening(asked(900), asked().graph, words, () => Promise.resolve({ sharpness: 0.3, grain: false, blur: 'rims' }));
    expect(graph.operations[0]).toMatchObject({ scalePermille: 150 });
    expect(blurToUndo(graph.operations[0]!)).toBeNull();
  }
});

it('undoes a blur it can read, also when the person says how blurry the photo is', async () => {
  for (const [words, scale] of [['make it sharp', 900], ["it's a bit blurry", 300]] as const) {
    const { graph, brief } = await withMeasuredSharpening(asked(scale), asked().graph, words, () => Promise.resolve({ sharpness: 0.4, grain: false, blur: { blur: { kind: 'smear', length: 5.5, degrees: 70 }, amount: 1, heldBack: true } }));
    expect(graph.operations[0]).toMatchObject({ scalePermille: 900, blurMilliPixels: 5500, blurDegrees: 70, blurHeldBack: 1 });
    expect(brief.clauses[0]!.operation).toMatchObject({ scalePermille: 900, blurMilliPixels: 5500, blurDegrees: 70, blurHeldBack: 1 });
    expect(blurToUndo(graph.operations[0]!)).toEqual({ amount: 1, heldBack: true, blur: { kind: 'smear', length: 5.5, degrees: 70 } });
  }
});

it('takes the grain out first, as a step of its own, and leaves it where the person named an amount of it', async () => {
  const read = () => Promise.resolve({ sharpness: 0.4, grain: true, blur: { blur: { kind: 'disk', radius: 1.4 }, amount: 1, heldBack: false } } as const);
  const { graph, brief } = await withMeasuredSharpening(asked(900), asked().graph, 'make it sharp', read);
  expect(graph.operations.map(({ kind }) => kind)).toEqual(['sharpen', 'denoise']);
  expect(graph.operations[0]).toMatchObject({ scalePermille: 900, blurMilliPixels: 1400 });
  expect(new Set([...graph.operations.map(({ instanceId }) => instanceId), ...brief.clauses.map(({ clauseId }) => clauseId)]).size).toBe(4);
  expect(brief.clauses.map(({ operation }) => operation?.kind).sort()).toEqual(['denoise', 'sharpen']);
  // The plan's own check refuses an object that stands in it twice.
  expect(graph.operations[0]!.scope).not.toBe(graph.operations[1]!.scope);
  expect(brief.clauses[0]!.scope).not.toBe(brief.clauses[1]!.scope);
  const both = asked(900), own = { kind: 'denoise', denoisePermille: 200, scope: { kind: 'whole-photo' }, instanceId: 'own' } as const;
  const kept = await withMeasuredSharpening({ ...both, graph: { ...both.graph, operations: [...both.graph.operations, own] } }, asked().graph, 'a little less noise, make it sharp', read);
  expect(kept.graph.operations.filter(({ kind }) => kind === 'denoise')).toEqual([own]);
});
