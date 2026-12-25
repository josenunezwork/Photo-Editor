import { expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { cutoutEdge, cutoutEdgeTiles, type CutoutEdgeJob } from '@/lib/selection/cutoutEdgeColor';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';

import { findCutOutPhoto, mendInFrame } from './photoMask';

vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({ runCutoutEdgeWorker: async (job: CutoutEdgeJob) => cutoutEdge(job) }));

const SIDE = 40, EDGE = 15, size = { width: SIDE, height: SIDE };
const picture = (valueAt: (x: number) => number) => ({ ...size, data: Uint8Array.from({ length: SIDE * SIDE * 4 }, (_, at) => (at % 4 === 3 ? 255 : valueAt((at >> 2) % SIDE))) });
/** A dark thing from `EDGE` on, whose first column is partly the pale wall's. */
const PHOTO = picture((x) => (x < EDGE ? 220 : x === EDGE ? 160 : 40));
const GROUND = createRasterLayer({ name: 'Ground', ...size });

/** The columns each mask shows as it is stored: inverting, moving and weakening it are settings, which its pixels know nothing of. */
const stored = new Map<string, (x: number) => boolean>();
const masked = (shows: (x: number) => boolean, also: Partial<Layer> = {}): Layer => {
  const layer = { ...createRasterLayer({ name: 'Photo', ...size }), hasMask: true, ...also };
  stored.set(layer.id, shows);
  return layer;
};
const workingMask = ({ id, maskProperties: { density = 1, inverted = false, offset } = {} }: Layer) =>
  picture((x) => (stored.get(id)!(x - (offset?.x ?? 0)) !== inverted ? 255 : 255 * (1 - density)));

/** What a new color cleans under a photo that has its mask already: once worked out on the page alone, once in the worker. */
async function cleaned(layers: readonly Layer[]) {
  const document = { ...createDocument({ name: 'Open', ...size }), layers: [GROUND, ...layers], activeLayerId: GROUND.id };
  const edgesBy = async (reads: object) => {
    const readLayerSampleSrgb = (layer: Layer) => ({ pixels: layer === GROUND ? picture(() => 255) : PHOTO });
    const target = findCutOutPhoto(document, { readLayerSampleSrgb, ...reads } as unknown as Compositor, vi.fn());
    await target!.readyEdges!();
    return target!.edges!();
  };
  return [
    await edgesBy({ readLayerPixelsSrgb: () => PHOTO, captureEffectiveMaskSample: workingMask }),
    await edgesBy({ readLayerPixelsSrgbAsync: async () => PHOTO, readEffectiveMaskPixelsSrgbAsync: async (layer: Layer) => workingMask(layer) }),
  ];
}

it('cleans the edge a person sees, however the mask came to lie there', async () => {
  const tiles = cutoutEdgeTiles({ ...size, rgba: PHOTO.data, kept: Uint8Array.from({ length: SIDE * SIDE }, (_, at) => (at % SIDE < EDGE ? 0 : 255)) });
  expect(tiles).toHaveLength(1);
  for (const photo of [
    masked((x) => x >= EDGE),
    masked((x) => x < EDGE, { maskProperties: { inverted: true } }),
    masked((x) => x >= EDGE - 9, { maskProperties: { offset: { x: 9, y: 0 } } }),
    masked((x) => x >= EDGE, { maskProperties: { density: 0.5 } }),
  ]) {
    const edges = [{ layerId: photo.id, size: { w: SIDE, h: SIDE }, tiles }];
    expect(await cleaned([photo])).toEqual([edges, edges]);
  }
});

it('leaves the pixels of a locked layer, a Smart Object and a copy over its own photo in a group', async () => {
  const group = { ...createGroupLayer({ name: 'Pair', ...size }), hasMask: true };
  const inGroup = (x: number, also: Partial<Layer> = {}) => masked((column) => column >= EDGE, { parentId: group.id, offset: { x, y: 0 }, ...also });
  const smartObject = { sourceWidth: SIDE, sourceHeight: SIDE } as unknown as Layer['smartObject'];
  const photo = inGroup(1), layers = [group, photo, inGroup(1), inGroup(2, { locked: true }), inGroup(3, { smartObject })];
  for (const edges of await cleaned(layers)) expect(edges.map(({ layerId }) => layerId)).toEqual([photo.id]);
});

it('shows the new color only in the frame of a photo on another picture while its cut-out is mended', () => {
  const placed = createRasterLayer({ name: 'Placed', width: 20, height: 20, offset: { x: 10, y: 10 } });
  const alone = { ...createDocument({ name: 'Open', ...size }), layers: [placed], activeLayerId: placed.id };
  const stroke = { x: 0, y: 12, w: SIDE, h: 1 }, takeDirty = vi.fn(() => stroke), mask = { ...size, data: new Float32Array(SIDE * SIDE), takeDirty };
  const view = { mask, backdrop: [1, 1, 1] as const };
  expect(mendInFrame(view, alone, null)).toBe(view);

  const shown = mendInFrame(view, { ...alone, layers: [GROUND, placed] }, null).mask;
  // As the screen's bytes: 255 is the picture as it is, 0 the color.
  const byte = (x: number, y: number) => Math.round(shown.data[y * SIDE + x]! * 255);
  expect([byte(5, 12), byte(15, 12), byte(15, 13)]).toEqual([255, 0, 0]);
  mask.data.fill(0.2, stroke.y * SIDE, (stroke.y + 1) * SIDE);
  expect(shown.takeDirty()).toBe(stroke);
  expect([byte(5, 12), byte(15, 12), byte(15, 13)]).toEqual([255, 51, 0]);
});
