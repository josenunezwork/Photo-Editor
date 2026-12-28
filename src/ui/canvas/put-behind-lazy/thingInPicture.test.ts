import { expect, it, vi } from 'vitest';

import { thingInPicture, type PressedPicture } from './thingInPicture';

const W = 80, H = 60;
const inside = (x: number, y: number) => x >= 20 && x < 50 && y >= 15 && y < 45;

vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({ selectAskObject: async () => ({ ok: false, reason: 'not-allowed' }) }));
const finishSpy = vi.fn(async (subject: { alpha: Uint8Array } | null) => ({
  unsure: true,
  alpha: subject?.alpha ?? Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0)),
}));
const quickSpy = vi.fn(async () => null as { alpha: Uint8Array | null } | null);
// The first look finds no subject, the last one does.
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runSubjectCutoutWorker: quickSpy,
  finishSubject: finishSpy,
  runPointObjectWorker: async () => null,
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

it('runs finishSubject for a bounded clicked secondary object, but skips it for a wall-touching click', async () => {
  const sample = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(255) };
  const picture: PressedPicture = { id: 'photo', sampleKey: 'photo:2', width: W, height: H, read: () => sample, readAsync: async () => sample, refine: async () => null };
  const bounded = Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0));
  const wall = new Uint8Array(W * H).fill(255);

  // First call (`whole`) finds nothing; second call (`near` with `pressed`) finds a bounded object and runs `finishSubject`.
  finishSpy.mockClear();
  quickSpy.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce({ alpha: bounded });
  finishSpy.mockResolvedValueOnce({ unsure: true, alpha: new Uint8Array(W * H) }).mockResolvedValueOnce({ unsure: false, alpha: bounded });
  const got = (await thingInPicture(picture, { x: 30, y: 30 }, new AbortController().signal, { guess: true })).thing;
  expect(got?.[30 * W + 30]).toBeGreaterThan(0.5);
  expect(finishSpy).toHaveBeenCalledTimes(2);

  // A wall-touching candidate (`reachesSides >= 2`) must skip `finishSubject` and return null.
  finishSpy.mockClear();
  quickSpy.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce({ alpha: wall });
  finishSpy.mockResolvedValueOnce({ unsure: true, alpha: new Uint8Array(W * H) });
  expect((await thingInPicture(picture, { x: 30, y: 30 }, new AbortController().signal, { guess: true })).thing).toBeNull();
  expect(finishSpy).toHaveBeenCalledTimes(1);

  // If `finishSubject` replaces a clicked secondary object with another mask that drops the press, keep the clicked candidate.
  const other = Uint8Array.from({ length: W * H }, (_, i) => (i % W >= 55 && i % W < 70 && Math.floor(i / W) >= 15 && Math.floor(i / W) < 35 ? 255 : 0));
  finishSpy.mockClear();
  quickSpy.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce({ alpha: bounded });
  finishSpy.mockResolvedValueOnce({ unsure: true, alpha: new Uint8Array(W * H) }).mockResolvedValueOnce({ unsure: false, alpha: other });
  const kept = (await thingInPicture(picture, { x: 30, y: 30 }, new AbortController().signal, { guess: true })).thing;
  expect(kept?.[30 * W + 30]).toBeGreaterThan(0.5);
  expect(kept?.[20 * W + 60]).toBe(0);
});
