import { expect, it, vi } from 'vitest';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { localMethodFixture } from '@/test/localMethodFixture';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { readPrintedPanel } from './methodLocalPrintedPanel';
import { SMOOTH_BACKDROP_ROUTE } from './methodLocalSmoothBackdrop';
import { LOCAL_OBJECT_ROUTE } from './methodLocalSubject';
import { resolveMethodSubject } from './methodLocalSam';

const W = 320, H = 320;
const inCover = (x: number, y: number) => x >= 80 && x < 240 && y >= 50 && y < 270;
const inPicture = (x: number, y: number) => (x - 150) ** 2 / 40 ** 2 + (y - 175) ** 2 / 60 ** 2 <= 1;
type Face = 'printed' | 'plain' | 'none';

/**
 * A pale backdrop falling off to one side, with a dark object on a warm rectangular face: printed, plain, or no face. The
 * face pales toward one corner, as a glossy cover does, so the classical routes cannot separate it from the backdrop.
 */
function photo(face: Face) {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const pale = Math.round(238 - 60 * x / W - 30 * y / H), grain = (x >> 1) + (y >> 1) & 1 ? 3 : 0;
    const line = face === 'printed' && y >= 70 && y < 105 && (y - 70) % 10 < 5 && x >= 100 && x < 220;
    const glare = Math.max(0, 1 - Math.hypot(x - 240, y - 270) / 120) ** 0.5;
    const cover = line ? [60, 25, 10] : [205 + (pale - 30 - 205) * glare, 140 + (pale - 34 - 140) * glare, 40 + (pale - 38 - 40) * glare];
    rgba.set(inPicture(x, y) ? [25 + 4 * grain, 22 + 4 * grain, 30 + 4 * grain, 255]
      : face !== 'none' && inCover(x, y) ? [...cover.map(v => v + grain), 255] : [pale, pale - 2, pale - 5, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, rgba };
}
const mask = (inside: (x: number, y: number) => boolean) => Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0));
const read = (face: Face, classical: Uint8Array | null = null) => {
  const { width, height, rgba } = photo(face);
  return readPrintedPanel({ width, height, data: rgba }, mask(inPicture), classical);
};

it('tells a printed face from a plain mat and from a product standing alone', () => {
  expect(read('printed').kind).toBe('panel');
  expect(read('plain').kind).toBe('unsure');
  expect(read('none').kind).toBe('none');
});

it('is unsure when only the classical matte still shows the sides of the larger object, and needs those sides in the photo', () => {
  // Noise over the whole frame leaves the smooth-backdrop reader without an outline.
  const noisy = (face: Face) => {
    const source = photo(face);
    for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) source.rgba[i * 4 + c] = Math.max(0, Math.min(255, source.rgba[i * 4 + c]! + ((i * 7919 + c * 31) % 5) - 2));
    for (let x = 0; x < W; x += 6) for (let y = 0; y < 24; y += 6) source.rgba[(y * W + x) * 4] = 90;
    return { width: W, height: H, data: source.rgba };
  };
  const leaked = mask((x, y) => inCover(x, y) && !(x > 160 && y > 90 && y < 230));
  expect(readPrintedPanel(noisy('printed'), mask(inPicture), leaked).kind).toBe('unsure');
  const bare = photo('none');
  expect(readPrintedPanel({ width: W, height: H, data: bare.rgba }, mask(inPicture), leaked).kind).toBe('none');
});

it.each(['printed', 'plain'] as const)('never delivers only the picture on a %s face', async face => {
  const size = SALIENT_OBJECT_MODEL.size;
  const model: LocalObjectModelPorts = {
    segmentObject: vi.fn(async () => ({ width: size, height: size, alpha: Uint8Array.from({ length: size * size }, (_, i) =>
      inPicture(((i % size) + 0.5) * W / size, (Math.floor(i / size) + 0.5) * H / size) ? 255 : 0) })),
    segmentPeople: vi.fn(async () => null),
  };
  const method = parseStoredGeneralImageMethodDefinition(await localMethodFixture())!;
  const { evidence, record } = await resolveMethodSubject((method as { artifact: Parameters<typeof resolveMethodSubject>[0] }).artifact, photo(face), { getObjectModel: () => model });
  expect(model.segmentObject).toHaveBeenCalledOnce();
  expect(record.attempts[0]).toMatchObject({ route: LOCAL_OBJECT_ROUTE, reason: 'contradicts-classical-mask' });
  if (face === 'plain') {
    expect(evidence.alpha ?? null).toBeNull();
    expect(evidence.refusalReason).toContain('contradicts-classical-mask');
    return;
  }
  expect(record.route).toBe(SMOOTH_BACKDROP_ROUTE);
  const cover = mask(inCover);
  let missed = 0;
  for (let i = 0; i < cover.length; i++) if ((cover[i]! >= 128) !== (evidence.alpha![i]! >= 128)) missed++;
  expect(missed).toBeLessThan(0.03 * cover.filter(v => v).length);
});
