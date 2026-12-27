import { expect, it, vi } from 'vitest';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { localMethodFixture } from '@/test/localMethodFixture';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { liesOnLargerPanel } from './methodLocalPrintedPanel';
import { LOCAL_OBJECT_ROUTE } from './methodLocalSubject';
import { resolveMethodSubject } from './methodLocalSam';

const W = 320, H = 320;
const inCover = (x: number, y: number) => x >= 80 && x < 240 && y >= 50 && y < 270;
const inPicture = (x: number, y: number) => (x - 150) ** 2 / 40 ** 2 + (y - 175) ** 2 / 60 ** 2 <= 1;
type Face = 'printed' | 'plain' | 'wood' | 'none';

/** Seven letters, five columns by seven rows each, drawn two pixels to a cell. */
const LETTERS = [
  '11110100011000111110100001000010000', '11110100011000111110101001001010001',
  '11111001000010000100001000010011111', '10001110011010110101100111000110001',
  '11111001000010000100001000010000100', '11111100001000011110100001000011111',
  '11110100011000110001100011000111110',
];
const inWord = (x: number, y: number) => {
  const col = Math.floor(x / 2), row = Math.floor(y / 2), at = Math.floor(col / 6);
  return x >= 0 && y >= 0 && row < 7 && at < LETTERS.length && col % 6 < 5 && LETTERS[at]![row * 5 + col % 6] === '1';
};
/** Dark marks on the face: one line of lettering, or the grain of a board. */
const marked = (face: Face, x: number, y: number) => face === 'printed' ? inWord(x - 110, y - 74)
  : face === 'wood' && Math.sin(y * 0.9 + 3 * Math.sin(x / 47)) + Math.sin(y * 0.37 + x / 90) > 1.1;

/**
 * A pale backdrop falling off to one side, with a dark object on a warm rectangular face, or on no face. The
 * face pales toward one corner, as a glossy cover does, so the classical routes cannot separate it from the backdrop.
 */
function photo(face: Face) {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const pale = Math.round(238 - 60 * x / W - 30 * y / H), grain = (x >> 1) + (y >> 1) & 1 ? 3 : 0;
    const glare = Math.max(0, 1 - Math.hypot(x - 240, y - 270) / 120) ** 0.5;
    const cover = marked(face, x, y) && glare < 0.3 ? [60, 25, 10] : [205 + (pale - 30 - 205) * glare, 140 + (pale - 34 - 140) * glare, 40 + (pale - 38 - 40) * glare];
    rgba.set(inPicture(x, y) ? [25 + 4 * grain, 22 + 4 * grain, 30 + 4 * grain, 255]
      : face !== 'none' && inCover(x, y) ? [...cover.map(v => v + grain), 255] : [pale, pale - 2, pale - 5, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, rgba };
}
const mask = (inside: (x: number, y: number) => boolean) => Uint8Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 255 : 0));
const objectAlpha = (size: number) => Uint8Array.from({ length: size * size }, (_, i) =>
  inPicture(((i % size) + 0.5) * W / size, (Math.floor(i / size) + 0.5) * H / size) ? 255 : 0);
const read = (face: Face, classical: Uint8Array | null = null) => {
  const { width, height, rgba } = photo(face);
  return liesOnLargerPanel({ width, height, data: rgba }, mask(inPicture), classical);
};

it.each([['printed', true], ['plain', true], ['wood', true], ['none', false]] as const)(
  'finds the larger four-sided object whatever its face shows: %s', (face, larger) => { expect(read(face)).toBe(larger); });

it('still speaks when only the classical matte still shows the sides of the larger object, and needs those sides in the photo', () => {
  // Noise over the whole frame leaves the smooth-backdrop reader without an outline.
  const noisy = (face: Face) => {
    const source = photo(face);
    for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) source.rgba[i * 4 + c] = Math.max(0, Math.min(255, source.rgba[i * 4 + c]! + ((i * 7919 + c * 31) % 5) - 2));
    for (let x = 0; x < W; x += 6) for (let y = 0; y < 24; y += 6) source.rgba[(y * W + x) * 4] = 90;
    return { width: W, height: H, data: source.rgba };
  };
  const leaked = mask((x, y) => inCover(x, y) && !(x > 160 && y > 90 && y < 230));
  expect(liesOnLargerPanel(noisy('printed'), mask(inPicture), leaked)).toBe(true);
  const bare = photo('none');
  expect(liesOnLargerPanel({ width: W, height: H, data: bare.rgba }, mask(inPicture), leaked)).toBe(false);
});

it.each(['printed', 'plain', 'wood'] as const)('holds the photo, releasing neither the print nor a larger object that may be a board or a lettered cloth: %s', async face => {
  const size = SALIENT_OBJECT_MODEL.size;
  const model: LocalObjectModelPorts = {
    segmentObject: vi.fn(async () => ({ width: size, height: size, alpha: objectAlpha(size) })),
    segmentPeople: vi.fn(async () => null),
  };
  const method = parseStoredGeneralImageMethodDefinition(await localMethodFixture())!;
  const { evidence, record } = await resolveMethodSubject((method as { artifact: Parameters<typeof resolveMethodSubject>[0] }).artifact, photo(face), { getObjectModel: () => model });
  // The plain ground is read as paper: the model looks at the whole photo and once more close up, and no route asks for a third look.
  expect(model.segmentObject).toHaveBeenCalledTimes(2);
  expect(record.attempts[0]).toMatchObject({ route: LOCAL_OBJECT_ROUTE, reason: 'contradicts-classical-mask' });
  expect(evidence.alpha ?? null).toBeNull();
  expect(evidence.refusalReason).toContain('contradicts-classical-mask');
});

it('leaves an outline with nothing larger around it alone', async () => {
  const size = SALIENT_OBJECT_MODEL.size;
  const model: LocalObjectModelPorts = {
    segmentObject: vi.fn(async () => ({ width: size, height: size, alpha: objectAlpha(size) })), segmentPeople: vi.fn(async () => null),
  };
  const method = parseStoredGeneralImageMethodDefinition(await localMethodFixture())!;
  const { evidence, record } = await resolveMethodSubject((method as { artifact: Parameters<typeof resolveMethodSubject>[0] }).artifact, photo('none'), { getObjectModel: () => model });
  expect(record.route).toBe(LOCAL_OBJECT_ROUTE);
  expect(evidence.alpha?.some(v => v >= 128)).toBe(true);
});
