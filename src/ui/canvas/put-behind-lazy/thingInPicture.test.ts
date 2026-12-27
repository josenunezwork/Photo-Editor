import { expect, it, vi } from 'vitest';

import { thingInPicture, type PressedPicture } from './thingInPicture';

const W = 80, H = 60;
const inside = (x: number, y: number) => x >= 20 && x < 50 && y >= 15 && y < 45;

vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({ selectAskObject: async () => ({ ok: false, reason: 'not-allowed' }) }));
// The first look finds no subject, the last one does.
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runSubjectCutoutWorker: async () => null,
  finishSubject: async () => ({ unsure: true, alpha: Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0)) }),
}));

it('finds a pressed thing with the last look of Select Subject before a download is offered, and bare ground not', async () => {
  const sample = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(255) };
  const picture: PressedPicture = { id: 'photo', sampleKey: 'photo:1', width: W, height: H, read: () => sample, readAsync: async () => sample, refine: async () => null };
  const press = async (x: number, y: number) => (await thingInPicture(picture, { x, y }, new AbortController().signal)).thing;

  const thing = await press(30, 30);
  expect(thing?.[30 * W + 30]).toBeGreaterThan(0.5);
  expect(thing?.[5 * W + 5]).toBe(0);
  expect(await press(5, 5)).toBeNull();
});
