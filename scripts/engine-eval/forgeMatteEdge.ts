import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { Layer, LayerProgram, PartAtlas, Raster, ResolveMatteFn, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { measureOutsideMatteViolation } from '@/lib/automation/generalImage/measuredVerification';
import { layerSourceVerificationMatte } from '@/lib/automation/generalImage/sources/layerSourceComposite';
import { runSource } from '@/lib/automation/generalImage/sources';
import { assertDevForgePhotoPath } from './forge';

export const MATTE_EDGE_CASES = ['recolour', 'tone', 'fill', 'composite', 'fallback'] as const;
type EdgeCaseKind = typeof MATTE_EDGE_CASES[number];
type Patch = Extract<Layer, { kind: 'patch' }>;

const RECOLOUR_TARGET = [65, 105, 158] as const;
const TONE_GAIN = 2 ** -0.85;
const BACKDROP = [58, 74, 91] as const;

export function forgeMatteEdge(photo: Raster, photoPath: string, kind: EdgeCaseKind) {
  assertDevForgePhotoPath(photoPath);
  const { width, height } = photo;
  const count = width * height;
  const mask = new Uint8Array(count);
  const band = new Uint8Array(count);
  const interiorBand = new Uint8Array(count);
  const source = { ...photo, data: photo.data.slice() };
  const truth = { ...photo, data: photo.data.slice() };
  const pureForeground = kind === 'recolour' ? { ...photo, data: photo.data.slice() } : null;
  const mixedCoverage = kind === 'recolour' ? new Float32Array(count) : null;
  // The repair is a small overlaid mark, within a local inpaint Source's bounded context.
  const left = Math.floor(width * (kind === 'fill' ? 0.44 : 0.16));
  const right = Math.floor(width * (kind === 'fill' ? 0.55 : 0.84));
  const top = Math.floor(height * (kind === 'fill' ? 0.42 : 0.17));
  const bottom = Math.floor(height * (kind === 'fill' ? 0.55 : 0.83));
  const holeX = Math.floor(width * 0.48);
  const holeY = Math.floor(height * 0.48);
  const holeRadius = Math.max(4, Math.floor(Math.min(width, height) * (kind === 'fill' ? 0.022 : 0.06)));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const holeDistance = Math.hypot(x - holeX, y - holeY) - holeRadius;
      const outerDistance = Math.min(x - left, right - x, y - top, bottom - y);
      const contour = Math.min(outerDistance, holeDistance);
      const coverage = Math.min(1, Math.max(0, (contour + 1.35) / 2.7));
      if (mixedCoverage) mixedCoverage[i] = coverage;
      const isComposite = kind === 'composite';
      mask[i] = (isComposite ? contour < 0 : contour >= 0) ? 255 : 0;
      if (coverage > 0 && coverage < 1) {
        band[i] = 1;
        if (holeDistance < outerDistance) interiorBand[i] = 1;
      }

      for (let channel = 0; channel < 3; channel++) {
        const index = i * 4 + channel;
        const photoLinear = SRGB8_TO_LINEAR[photo.data[index]!]!;
        // Keep the photograph's detail in both layers, with a controlled colour separation.
        const back = kind === 'fill' ? photoLinear : kind === 'fallback' ? 0.31 + photoLinear * 0.02 : 0.64 + photoLinear * 0.28;
        const front = kind === 'fill' ? (channel === 0 ? 0.83 : 0.025)
          : kind === 'fallback' ? back + (x < holeX ? 0 : 0.005) : 0.045 + photoLinear * 0.42;
        if (pureForeground) pureForeground.data[index] = encodeLinear(front);
        const editedFront = kind === 'tone' ? SRGB8_TO_LINEAR[encodeLinear(front * TONE_GAIN)]! : front;
        source.data[index] = encodeLinear(coverage * front + (1 - coverage) * back);
        truth.data[index] = kind === 'fallback'
          ? encodeLinear(SRGB8_TO_LINEAR[source.data[index]!]! * (mask[i] ? TONE_GAIN : 1))
          : kind === 'fill' ? photo.data[index]!
          : encodeLinear(coverage * editedFront + (1 - coverage) * (isComposite ? SRGB8_TO_LINEAR[BACKDROP[channel]!]! : back));
      }
    }
  }

  const operation: Patch['source'] = (kind === 'tone' || kind === 'fallback') ? { op: 'masked-tone', params: { exposureMilliEv: -850 } }
    : kind === 'recolour' ? { op: 'recolor-surface', params: { targetRgb: RECOLOUR_TARGET } }
    : kind === 'fill' ? { inpaint: 'lama' }
    : { op: 'replace-background', params: { mode: 'solid', red: BACKDROP[0], green: BACKDROP[1], blue: BACKDROP[2] } };
  const layer: Patch = { id: kind, kind: 'patch', where: { part: 'region' }, detail: 'none', source: operation };
  const program: LayerProgram = {
    programId: kind, sourceSha256: '0'.repeat(64), steerEpoch: 0, queries: [], intent: [],
    pre: [layer], reframe: null, post: [], attempts: [],
  };
  const atlas: PartAtlas = {
    workingSize: photo, nativeSize: photo,
    getMask(_part, _grid, roi) {
      if (!roi) return mask;
      const cropped = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const row = (roi.y + y) * width + roi.x;
        cropped.set(mask.subarray(row, row + roi.width), y * roi.width);
      }
      return cropped;
    },
    isReliable: () => true, listPicks: () => [], listParts: () => ['region'],
  };
  const legacyResolve: ResolveMatteFn = (...args) => ({ ...resolveMatte(...args), edge: undefined });
  const execute = (legacy = false, sourceRunner: RunSourceFn = runSource) => executeLayerProgram({
    program, atlas, workingSource: source, target: 'preview', cache: createLayerRenderCache(2),
    resolveMatte: adaptResolveMatteForRunner(legacy ? legacyResolve : resolveMatte),
    runSource: sourceRunner,
  });
  const renderUnmixedTruth = async (sourceRunner: RunSourceFn) => {
    if (!pureForeground || !mixedCoverage) return;
    const roi = { x: 0, y: 0, width, height };
    const edit = await sourceRunner(operation, { ...pureForeground, roi }, new Uint8Array(count).fill(255), new Uint8Array(count));
    for (let i = 0; i < count; i++) {
      const coverage = mixedCoverage[i]!;
      for (let c = 0; c < 3; c++) {
        const index = i * 4 + c;
        const back = 0.64 + SRGB8_TO_LINEAR[photo.data[index]!]! * 0.28;
        truth.data[index] = encodeLinear(coverage * SRGB8_TO_LINEAR[edit.data[index]!]! + (1 - coverage) * back);
      }
    }
  };

  const imageBandError = (image: Raster, region = band) => {
    let total = 0, pixels = 0;
    for (let i = 0; i < count; i++) {
      if (!region[i]) continue;
      pixels++;
      const p = i * 4;
      for (let channel = 0; channel < 3; channel++) total += Math.abs(image.data[p + channel]! - truth.data[p + channel]!);
    }
    return total / (pixels * 3);
  };
  const outside = (image: Raster) => measureOutsideMatteViolation(source, image, [
    layerSourceVerificationMatte(operation, resolveMatte(layer.where, undefined, atlas, 'working')),
  ]);
  return { source, truth, band, interiorBand, execute, renderUnmixedTruth, imageBandError, outside, edge: { x: left, y: top, holeX, holeY, holeRadius } };
}
