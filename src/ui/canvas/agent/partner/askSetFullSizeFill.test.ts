import { expect, it } from 'vitest';
import { executeAskPreparationRequest } from './askPreparationWorkerProtocol';
import { fillAskSetFullSize, type AskSetFullSizeFillJob } from './askSetFullSizeFill';

const SIZE = 64;

/** A dark product on a gray wall, with its shadow at half size. */
function job(): AskSetFullSizeFillJob {
  const rgba = new Uint8Array(SIZE * SIZE * 4), subjectAlpha = new Uint8Array(SIZE * SIZE), half = SIZE / 2;
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const i = y * SIZE + x, inside = x >= 18 && x < 46 && y >= 14 && y < 50;
    rgba.set(inside ? [70 + x, 40, 30 + y, 255] : [186, 184, 180, 255], i * 4);
    subjectAlpha[i] = inside ? 255 : 0;
  }
  const shadow = new Uint8Array(half * half);
  for (let x = 10; x < 24; x += 1) shadow[25 * half + x] = 90;
  return {
    openings: 'decide', shadow: { width: half, height: half, alpha: shadow },
    render: { width: SIZE, height: SIZE, rgba, subjectAlpha, fill: { rgb: [255, 255, 255], hex: '#FFFFFF', label: 'White', transparent: false, frameSubject: true, margin: 0.1, frameShape: 'square', shadow: 'none' },
      hasFace: false, sourceBorderContact: 0, matteConfidence: 'high', sweep: null },
  };
}

it('draws in the worker exactly what the page would draw, and hands the pixels over without a copy', async () => {
  const here = await fillAskSetFullSize(job());
  const { response, transfer } = await executeAskPreparationRequest({ id: 3, kind: 'set-full-size', job: job() });
  if (!response.ok || response.kind !== 'set-full-size') throw new Error('no picture');
  expect([response.fill.width, response.fill.height]).toEqual([here.width, here.height]);
  expect(Buffer.compare(response.fill.rgba, here.rgba)).toBe(0);
  expect(new Set(here.rgba).size).toBeGreaterThan(20);
  expect(transfer).toContain(response.fill.rgba.buffer);
});
