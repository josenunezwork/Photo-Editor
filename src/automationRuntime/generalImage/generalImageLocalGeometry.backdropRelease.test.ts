import { describe, expect, it, vi } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import * as runner from '@/lib/automation/generalImage/localFrameRunner';
import { planLocalGeometry } from './generalImageLocalGeometry';

vi.mock('@/lib/automation/generalImage/localFrameRunner', async (original) => {
  const actual = await original<typeof runner>();
  return { ...actual, executeLocalPhotoFrame: vi.fn(actual.executeLocalPhotoFrame) };
});
// The people check, stubbed: true is a person, null is a check that could not run.
const person = vi.hoisted(() => ({ found: false as boolean | null, asked: 0 }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  photoShowsPeople: async () => { person.asked++; return person.found; },
}));

const SIZE = 480;
type Shape = (x: number, y: number) => boolean;
const box = (l: number, t: number, r: number, b: number): Shape => (x, y) => x >= l && x < r && y >= t && y < b;
const oval = (cx: number, cy: number, rx: number, ry: number): Shape => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const body = box(154, 169, 316, 376);
const handleOuter: Shape = (x, y) => oval(336, 270, 48, 70)(x, y) && x > 300;
const handleGap: Shape = (x, y) => oval(336, 270, 23, 41)(x, y) && x > 323;

/** A terracotta mug with a handle on a light, slightly uneven studio backdrop. */
function mugSource() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const px = x + 0.5, py = y + 0.5;
      const product = body(px, py) || (handleOuter(px, py) && !handleGap(px, py));
      const mottle = ((Math.imul(x * 73856093 ^ y * 19349663, 2654435761) >>> 0) % 7) - 3;
      const light = 236 - Math.round(8 * y / SIZE) + mottle;
      data.set(product ? [188, 96, 64, 255] : [light, light - 1, light - 3, 255], (y * SIZE + x) * 4);
    }
  }
  return { id: 'source', role: 'source' as const, name: 'Mug', ...encodeGeneralImagePixels(SIZE, SIZE, data)! };
}

async function plan(goal: string, personFound: boolean | null = false) {
  person.found = personFound; person.asked = 0;
  const source = mugSource();
  vi.mocked(runner.executeLocalPhotoFrame).mockClear();
  const result = await planLocalGeometry({ goal, assets: [source], sourceKey: null, binding: null,
    nativeSourceSize: { width: SIZE, height: SIZE }, sharePreviews: false, maxModelCostMicros: 0, maxImageCostMicros: 0 },
  source, new AbortController().signal);
  const calls = vi.mocked(runner.executeLocalPhotoFrame).mock.calls;
  return { result, options: calls.map(call => call[4]), asked: person.asked };
}

const pixelsOf = (result: Awaited<ReturnType<typeof planLocalGeometry>>) => {
  const rgba = result && 'draft' in result ? decodeGeneralImagePixels(result.draft.pixels) : null;
  expect(rgba).toBeTruthy();
  return rgba!;
};

/** The draft of a run whose cut-out never gives anything back. */
async function withoutRelease(goal: string) {
  const { executeLocalPhotoFrame: real } = await vi.importActual<typeof runner>('@/lib/automation/generalImage/localFrameRunner');
  vi.mocked(runner.executeLocalPhotoFrame).mockImplementation((a, b, c, d, options) => real(a, b, c, d, { ...options, releaseBackdrop: undefined }));
  try { return pixelsOf((await plan(goal)).result); } finally { vi.mocked(runner.executeLocalPhotoFrame).mockImplementation(real); }
}

describe('a person’s new single-photo cut-out', () => {
  it('releases the backdrop its matte holds: less of it shows in the draft', async () => {
    const { result, asked } = await plan('Remove the background');
    expect(asked).toBe(1);
    expect(result).toMatchObject({ kind: 'frame' });
    const released = pixelsOf(result), today = await withoutRelease('Remove the background');
    let lowered = 0, raised = 0;
    for (let i = 3; i < today.length; i += 4) { if (released[i]! < today[i]!) lowered++; if (released[i]! > today[i]!) raised++; }
    expect(lowered).toBeGreaterThan(100);
    expect(raised).toBe(0);
  });

  it.each([['a photo of a person', true], ['a photo that could not be checked for people', null]] as const)(
    'keeps today’s cut-out for %s', async (_name, found) => {
      const { result, options, asked } = await plan('Remove the background', found);
      expect(asked).toBe(1);
      expect(options.at(-1)?.releaseBackdrop).toBeUndefined();
      expect(pixelsOf(result)).toEqual(await withoutRelease('Remove the background'));
    });

  it('neither releases nor checks for people when it only frames the photo', async () => {
    const { options, asked } = await plan('Make it a 4:5 portrait. Center the product.');
    expect(asked).toBe(0);
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) expect(option?.releaseBackdrop).toBeUndefined();
  });
});
