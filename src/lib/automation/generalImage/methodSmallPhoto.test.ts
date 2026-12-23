import { describe, expect, it, vi } from 'vitest';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { runLocalMethod, type LocalMethodResult } from './methodLocalRunner';
import type { SmallPhotosAnswer } from './methodRunAnswers';
import { answerSmallPhoto, type LocalLook } from './methodSmallPhoto';

// The product is 100 px wide in a 200x160 photo and the Look gives it 80% of the frame, enlarged 1.25 times at most.
const photo = localMethodPixels();
async function lookFor(edge: number, artifact: Partial<LocalLook['artifact']> = {}): Promise<LocalLook> {
  const look = await localMethodFixture();
  return { ...look, artifact: { ...look.artifact, ...artifact, targetProfile: { ...look.artifact.targetProfile, width: edge, height: edge } } };
}
const realRun = () => vi.fn((method: LocalLook) => runLocalMethod(method, { ...photo, identity: 'photo', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' }));
async function answered(answer: SmallPhotosAnswer, look: LocalLook) {
  const run = realRun();
  const held = await run(look);
  run.mockClear();
  return { held, run, result: await answerSmallPhoto(answer, look, held, { source: photo, run }) };
}

describe('one answer for the small photos of a run', () => {
  it.each([
    { answer: 'finish', edge: 160, kind: 'limited-enlargement', scale: 1.25, share: 0.78 },
    { answer: 'finish', edge: 300, kind: 'limited-enlargement', scale: 1.25, share: 0.42 },
    { answer: 'larger', edge: 160, kind: 'more-enlargement', scale: 1.28, share: 0.8 },
    { answer: 'keep-size', edge: 160, kind: 'keep-size', scale: 1, share: 0.625 },
  ] as const)('$answer makes a $edge px picture at the size asked for', async ({ answer, edge, kind, scale, share }) => {
    const { held, result } = await answered(answer, await lookFor(edge));
    expect(held).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'] } });
    if (result.status !== 'checks-passed') throw new Error(`Still held: ${result.receipt.failures.join()}`);
    const { candidate: { width, height, transform }, framingFallback } = result;
    expect(framingFallback).toMatchObject({ kind, method: { artifact: { targetProfile: { width: edge, height: edge } } } });
    expect({ width, height }).toEqual({ width: edge, height: edge });
    expect(transform.scale).toBeGreaterThan(scale - 0.01);
    expect(transform.scale).toBeLessThanOrEqual(scale + 1e-6);
    expect((transform.placedBox.right - transform.placedBox.left) / edge).toBeCloseTo(share, 2);
  });

  it('holds a product that needs more than the larger limit, with that limit on the record', async () => {
    const { result } = await answered('larger', await lookFor(300));
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'], requiredEnlargement: 2.4, enlargementLimit: 1.5 } });
  });

  it('finishes a photo that a keep-size Look holds as too small for its own size', async () => {
    const { result } = await answered('finish', await lookFor(300, { whenTooSmall: 'keep-size', keepSizeMinFill: 0.9 }));
    expect(result).toMatchObject({ status: 'checks-passed', framingFallback: { kind: 'limited-enlargement' }, candidate: { width: 300 } });
  });

  it('touches no other photo: not one the Look finishes, not one held for something else, none without an answer', async () => {
    const finished = await answered('finish', await lookFor(120));
    expect(finished.held.status).toBe('checks-passed');
    expect(finished.result).toBe(finished.held);
    const small = await lookFor(300), run = realRun(), held = await run(small);
    run.mockClear();
    const other = { ...held, receipt: { ...held.receipt, failures: ['source-enlargement-required', 'margin-text'] } } as LocalMethodResult;
    expect(await answerSmallPhoto('finish', small, other, { source: photo, run })).toBe(other);
    expect(await answerSmallPhoto('ask', small, held, { source: photo, run })).toBe(held);
    expect(run).not.toHaveBeenCalled();
    expect(finished.run).not.toHaveBeenCalled();
  });

  it('gives the reason a later check found once the product fits, with the Look that made its draft', async () => {
    const look = await lookFor(300), run = realRun(), held = await run(look);
    run.mockImplementation(async method => {
      const made = await realRun()(method);
      return { status: 'needs-check', receipt: { ...made.receipt, failures: ['margin-text'] } };
    });
    const result = await answerSmallPhoto('finish', look, held, { source: photo, run });
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['margin-text'] }, framingFallback: { kind: 'limited-enlargement' } });
  });
});
