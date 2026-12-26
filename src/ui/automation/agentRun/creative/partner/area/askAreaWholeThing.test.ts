import { describe, expect, it, vi } from 'vitest';
import type { PromptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';
import { noteAskAreaModelObject } from './askAreaBrushObject';
import { refinePickedObject } from './askAreaSegmentation';
import { askAreaWholeThing } from './askAreaWholeThing';

const closer = vi.hoisted(() => ({ outline: null as Float32Array | null }));
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', async (original) => ({ ...await original<object>(), refineAskObject: async () => closer.outline }));

const width = 600, height = 400;
type Rgb = readonly [number, number, number];
interface Piece { readonly box: readonly [left: number, top: number, right: number, bottom: number]; readonly color: Rgb }
const holds = ({ box: [l, t, r, b] }: Piece, x: number, y: number) => x >= l && x < r && y >= t && y < b;

const WALL: Rgb = [214, 208, 202], SAGE: Rgb = [128, 140, 112];
const left: Piece = { box: [120, 200, 298, 300], color: SAGE }, right: Piece = { box: [301, 200, 480, 300], color: SAGE };
const books: Piece = { box: [482, 270, 506, 300], color: SAGE }, plant: Piece = { box: [482, 120, 560, 268], color: [46, 88, 34] };
const wax: Piece = { box: [260, 60, 320, 110], color: [240, 232, 214] }, jar: Piece = { box: [240, 50, 340, 180], color: [120, 66, 38] };

const maskOf = (...things: readonly Piece[]) => Float32Array.from({ length: width * height }, (_, i) => (things.some((thing) => holds(thing, i % width, Math.floor(i / width))) ? 1 : 0));

/** A room with these things (the first one lies on top), and a finder that answers with what shows of the thing at a point or, on the wall, with nothing. */
function room(things: readonly Piece[]) {
  const at = (x: number, y: number) => things.find((thing) => holds(thing, x, y));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...(at(x, y)?.color ?? WALL).map((v) => v + ((x * 7 + y * 13) % 5) - 2), 255], (y * width + x) * 4);
  const decode = vi.fn<PromptSegmentationClient['decode']>(async ({ points, output }) => {
    const sx = width / output.width, sy = height / output.height, piece = at(points[0]!.x * sx, points[0]!.y * sy);
    if (!piece) return { ok: false, reason: 'no-object' };
    const alpha = Uint8Array.from({ length: output.width * output.height }, (_, i) => {
      const x = (i % output.width + 0.5) * sx, y = (Math.floor(i / output.width) + 0.5) * sy;
      return at(x, y) === piece ? 255 : 0;
    });
    return { ok: true, value: { ...output, alpha, decodes: 1, decodeMs: 1 } };
  });
  return async (mark: Piece, found: Piece = mark) => {
    const whole = await askAreaWholeThing({
      found: maskOf(found), mark: maskOf(mark), docWidth: width, docHeight: height, pixels: { width, height, data }, sampleKey: 'room', signal: new AbortController().signal, client: { decode },
    });
    return whole && ((x: number, y: number) => whole[y * width + x]!);
  };
}

describe('a second click on a marked thing', () => {
  it('takes the other half of the sofa too, without a seam and without what stands beside it', async () => {
    const whole = await room([left, right, books, plant])(left);
    for (const x of [130, 200, 290, 299, 310, 400, 470]) expect(whole!(x, 250), `sofa at ${x}`).toBeGreaterThan(0.95);
    expect(whole!(494, 285), 'books').toBe(0);
    expect(whole!(520, 200), 'plant').toBe(0);
    expect(whole!(300, 100), 'wall').toBe(0);
  });

  it('takes the jar round its wax when nothing beside the mark is of its material', async () => {
    const whole = await room([wax, jar])(wax);
    expect(whole!(290, 85), 'wax').toBeGreaterThan(0.95);
    expect(whole!(290, 150), 'jar').toBeGreaterThan(0.95);
    expect(whole!(400, 150), 'wall').toBe(0);
  });

  it('leaves the click its own answer when the thing is whole already or another thing was found', async () => {
    expect(await room([plant, left])(plant)).toBeNull();
    expect(await room([left, right])(left, right)).toBeNull();
  });
});

describe('the outline read again up close', () => {
  it('keeps every part of a thing that was marked in parts, and only the clicked part of one that was whole', async () => {
    closer.outline = maskOf(left, plant);
    const partsOf = async (...marked: readonly Piece[]) => {
      const mask = await refinePickedObject({
        mask: noteAskAreaModelObject(maskOf(...marked)), docWidth: width, docHeight: height, sampleKey: 'room', mode: 'click', points: [{ x: 200, y: 250 }], signal: new AbortController().signal,
      });
      return [mask![250 * width + 200], mask![200 * width + 520]];
    };
    expect(await partsOf(left, plant)).toEqual([1, 1]);
    expect(await partsOf(left)).toEqual([1, 0]);
  });
});
