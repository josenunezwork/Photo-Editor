import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { analyzePartSurface, buildScenePartBounds, buildTier0SceneModel, createScenePartMaskHandle } from '@/lib/automation/generalImage/sceneModel';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import type { Size } from '@/lib/marketplace/types';

// Hand-marked scene for the development photo lockers-1000/46-CustomCellPhoneLockers.jpg.
// Coordinates are in the original 1,000 × 1,000 grid. Registration order captures a long session.
const fittings = [
  [282, 207, 313, 758], [304, 191, 782, 220], [760, 202, 781, 694], [289, 688, 778, 771],
  [188, 220, 284, 733], [316, 229, 411, 329], [413, 225, 500, 320], [500, 221, 589, 317],
  [590, 213, 762, 307], [314, 321, 496, 430], [499, 314, 591, 412], [589, 308, 673, 416],
  [672, 306, 765, 402], [315, 430, 407, 536], [407, 418, 498, 528], [499, 412, 590, 513],
  [590, 401, 762, 504], [316, 540, 404, 633], [407, 526, 493, 620], [494, 516, 588, 611],
  [592, 504, 746, 621], [313, 632, 407, 747], [407, 620, 589, 732], [590, 610, 762, 707],
  [324, 479, 377, 514], [421, 469, 473, 504], [511, 455, 565, 493], [600, 448, 653, 485],
  [690, 558, 740, 595], [598, 649, 652, 686], [333, 332, 480, 354], [505, 232, 535, 311],
] as const;
export const sceneOverflowTags = [[340, 269, 383, 287], [434, 264, 476, 283]] as const;
export const sceneOverflowSource = '46-CustomCellPhoneLockers.jpg';

export function buildScenePickFixture(
  pixels: GeneralImagePixels,
  nativeSize: Size,
  mode: 'ordinary' | 'overflow' | 'point',
) {
  const sceneModel = buildTier0SceneModel({ pixels, nativeSize, documentRevision: 'locker-photo' })!;
  const register = (id: string, label: string, [x0, y0, x1, y1]: readonly number[], box?: typeof sceneOverflowTags[number]) => {
    const working = { width: pixels.width, height: pixels.height };
    const left = Math.round(x0! * working.width / 1000);
    const top = Math.round(y0! * working.height / 1000);
    const right = Math.round(x1! * working.width / 1000);
    const bottom = Math.round(y1! * working.height / 1000);
    const alpha = new Uint8Array(working.width * working.height);
    for (let y = top; y < bottom; y++) alpha.fill(255, y * working.width + left, y * working.width + right);
    const bounds = buildScenePartBounds({ x: left, y: top, width: right - left, height: bottom - top }, working, nativeSize);
    return sceneModel.registerPart(Object.freeze({
      name: id, label, kind: 'product-subpart', tier: 1, provenance: 'derived', scoreKind: 'derived',
      confidence: 1, coverage: bounds.working.width * bounds.working.height / (working.width * working.height),
      bounds: box ? { ...bounds, normalized: { left: box[0] * 10, top: box[1] * 10, right: box[2] * 10, bottom: box[3] * 10 } } : bounds,
      surface: analyzePartSurface(sceneModel.source, alpha, bounds.working),
      mask: createScenePartMaskHandle({ workingAlpha: alpha, working, native: nativeSize }),
    }));
  };
  if (mode !== 'ordinary') fittings.forEach((box, index) => register(`fitting-${index + 1}`, 'Locker fitting', box));
  const parts = sceneOverflowTags.map((box, index) =>
    register(`number-tag-${index + 1}`, 'Number tag', box, mode === 'point' ? sceneOverflowTags[0] : undefined));
  const atlas = sceneModel.toPartAtlas();
  const scene: LayerProgramWireScene = {
    native: nativeSize, working: atlas.workingSize, backdrop: sceneModel.toOperationScene().backdrop,
    subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
    parts: sceneModel.listNumberedParts().slice(0, 32).map(({ pick, part }) => ({
      pick, id: part.name, kind: part.kind, label: part.label, box: part.bounds.normalized, reliable: !part.unreliable,
    })),
  };
  return { scene, atlas, sceneModel, parts };
}
