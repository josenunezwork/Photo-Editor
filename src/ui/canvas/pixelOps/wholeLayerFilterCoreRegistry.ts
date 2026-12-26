import { medianCut } from '@/lib/medianCut';
import { anisotropicDiffusion } from '@/lib/pixelOps/anisotropic';
import { canny } from '@/lib/pixelOps/canny';
import { crosshatch } from '@/lib/pixelOps/crosshatch';
import { equalize } from '@/lib/pixelOps/equalize';
import { floydSteinbergDither } from '@/lib/pixelOps/floydSteinberg';
import { halftoneCmyk } from '@/lib/pixelOps/halftoneCmyk';
import { anisotropicKuwahara } from '@/lib/pixelOps/kuwahara';
import { lowPoly } from '@/lib/pixelOps/lowPoly';
import { lowPolyDetail } from '@/lib/pixelOps/lowPolyDetail';
import { medianFilter } from '@/lib/pixelOps/median';
import { normalMap } from '@/lib/pixelOps/normalMap';
import { pixelArt } from '@/lib/pixelOps/pixelArt';
import { pixelSort } from '@/lib/pixelOps/pixelSort';
import { slicMosaic } from '@/lib/pixelOps/slic';
import { stipple } from '@/lib/pixelOps/stipple';
import { stippleDots } from '@/lib/pixelOps/stippleDots';
import { totalVariationDenoise } from '@/lib/pixelOps/totalVariation';
import { xdog } from '@/lib/pixelOps/xdog';
import { booleanParam, enumParam, numberParam } from './wholeLayerFilterParamReaders';
import type { WholeLayerFilterSpec } from './wholeLayerFilterSpec';
import { NEWER_KERNELS } from './wholeLayerFilterWorkerProtocol';

/**
 * Pure pixel kernels that run inside `wholeLayerFilter.worker.ts` (all whole-layer filters other
 * than the light/noise/surface-blur repair set in `photoLayerFilterRegistry.ts`).
 */
export const CORE_WHOLE_LAYER_FILTERS = {
  pixelSortImage: {
    process: (img, p, preserveAlpha?: boolean) => pixelSort(img, {
      direction: enumParam(p, 'direction') === 'vertical' ? 'vertical' : 'horizontal',
      low: numberParam(p, 'low'),
      high: numberParam(p, 'high'),
      ascending: booleanParam(p, 'ascending'),
      preserveAlpha,
    }),
  },
  quantizeColors: {
    process: (img, p) => medianCut(img, { colors: numberParam(p, 'colors') }).image,
  },
  ditherImage: {
    process: (img, p) => floydSteinbergDither(img, { colors: numberParam(p, 'colors') }),
  },
  superpixelMosaic: {
    // O(N·iterations) with a ~2S×2S assignment window; ~1.4e8 iterations at the cap.
    workingEdge: 2048,
    process: (img, p) => slicMosaic(img, {
      regionSize: numberParam(p, 'regionSize'),
      compactness: numberParam(p, 'compactness'),
      iterations: numberParam(p, 'iterations'),
    }),
  },
  lowPolyImage: {
    process: (img, p) => lowPoly(img, {
      cellSize: numberParam(p, 'cellSize'),
      jitter: numberParam(p, 'jitter'),
      edgePoints: numberParam(p, 'edgePoints'),
      seed: numberParam(p, 'seed'),
    }),
  },
  inkSketch: {
    process: (img, p) => xdog(img, {
      sigma: numberParam(p, 'sigma'),
      k: numberParam(p, 'k'),
      sharpen: numberParam(p, 'sharpen'),
      epsilon: numberParam(p, 'epsilon'),
      phi: numberParam(p, 'phi'),
    }),
  },
  anisotropicSmooth: {
    // O(N·3 channels·15 iterations) = 45 units/px; ~1.3e8 iterations at the cap.
    workingEdge: 2048,
    process: (img, p) => anisotropicDiffusion(img, {
      iterations: numberParam(p, 'iterations'),
      kappa: numberParam(p, 'kappa'),
      lambda: numberParam(p, 'lambda'),
    }),
  },
  stippleImage: {
    process: (img, p) => stipple(img, {
      workingEdge: 360,
      density: numberParam(p, 'density'),
      iterations: numberParam(p, 'iterations'),
      dotRadius: numberParam(p, 'dotRadius'),
      seed: numberParam(p, 'seed'),
    }),
  },
  oilPaintImage: {
    // O(N·(2·6+1)²) = 169 elliptical samples/px, each rotated and sector-binned;
    // ~1.6e8 inner iterations at the cap.
    workingEdge: 1200,
    process: (img, p) => anisotropicKuwahara(img, {
      radius: numberParam(p, 'radius'),
      tensorRadius: numberParam(p, 'tensorRadius'),
      anisotropy: numberParam(p, 'anisotropy'),
    }),
  },
  halftoneImage: {
    /**
     * Four process-ink dot screens at the classic offset angles, composited subtractively on white.
     *
     * THE NAME IS THE HAZARD. This is a print *look* rendered in RGB — it is not a colour
     * separation, and the layer it writes is as RGB afterwards as it was before. The success toast
     * says so in `wholeLayerFilterCatalog.ts`, where `wholeLayerFilterCatalog.test.ts` pins it.
     */
    process: (img, p) => halftoneCmyk(img, { cellSize: numberParam(p, 'cellSize') }),
  },
  cannyEdges: {
    process: (img, p) => canny(img, {
      sigma: numberParam(p, 'sigma'),
      highPercentile: numberParam(p, 'highPercentile'),
      lowRatio: numberParam(p, 'lowRatio'),
    }),
  },
  generateNormalMap: {
    process: (img, p) => normalMap(img, { strength: numberParam(p, 'strength') }),
  },
  tvDenoise: {
    // O(N·3 channels·40 Chambolle iterations·~3 passes) = 360 units/px, one sqrt
    // per unit; ~2.5e8 inner iterations at the cap.
    workingEdge: 1024,
    process: (img, p) => totalVariationDenoise(img, {
      lambda: numberParam(p, 'lambda'),
      iterations: numberParam(p, 'iterations'),
    }),
  },
  crosshatchImage: {
    process: (img, p) => crosshatch(img, {
      spacing: numberParam(p, 'spacing'),
      lineWidth: numberParam(p, 'lineWidth'),
    }),
  },
  medianDenoise: {
    process: (img, p) => medianFilter(img, { radius: numberParam(p, 'radius') }),
  },
  pixelArtImage: {
    process: (img, p, preserveAlpha?: boolean) => pixelArt(img, {
      targetSize: numberParam(p, 'targetSize'),
      colors: numberParam(p, 'colors'),
      preserveAlpha,
    }),
  },
  equalizeImage: {
    process: (img) => equalize(img),
  },
} satisfies Record<string, WholeLayerFilterSpec>;

export const CORE_NEWER_FILTERS: Readonly<Record<string, WholeLayerFilterSpec>> = {
  [NEWER_KERNELS.lowPolyImage!]: {
    process: (img, p) => lowPolyDetail(img, {
      cellSize: numberParam(p, 'cellSize'),
      jitter: numberParam(p, 'jitter'),
      edgePoints: numberParam(p, 'edgePoints'),
      seed: numberParam(p, 'seed'),
    }),
  },
  [NEWER_KERNELS.stippleImage!]: {
    process: (img, p) => stippleDots(img, {
      density: numberParam(p, 'density'),
      iterations: numberParam(p, 'iterations'),
      dotRadius: numberParam(p, 'dotRadius'),
      seed: numberParam(p, 'seed'),
    }),
  },
};

/** The kernel behind a stylize/general worker request, or undefined if this worker does not own it. */
export function coreWorkerFilterSpec(method: string): WholeLayerFilterSpec | undefined {
  return CORE_NEWER_FILTERS[method]
    ?? (CORE_WHOLE_LAYER_FILTERS as Record<string, WholeLayerFilterSpec | undefined>)[method];
}
