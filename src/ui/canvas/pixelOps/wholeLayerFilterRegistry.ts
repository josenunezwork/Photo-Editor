import type { CarveImage } from '@/lib/seamCarving';
import { clahe } from '@/lib/pixelOps/clahe';
import { dehaze } from '@/lib/pixelOps/dehaze';
import { photoDehaze } from '@/lib/pixelOps/photoDehaze';
import { bilateral } from '@/lib/pixelOps/bilateral';
import { pixelSort } from '@/lib/pixelOps/pixelSort';
import { medianCut } from '@/lib/medianCut';
import { floydSteinbergDither } from '@/lib/pixelOps/floydSteinberg';
import { slicMosaic } from '@/lib/pixelOps/slic';
import { lowPoly } from '@/lib/pixelOps/lowPoly';
import { lowPolyDetail } from '@/lib/pixelOps/lowPolyDetail';
import { xdog } from '@/lib/pixelOps/xdog';
import { nonLocalMeans } from '@/lib/pixelOps/nlm';
import { photoDenoise } from '@/lib/pixelOps/photoDenoise';
import { evenLighting } from '@/lib/pixelOps/evenLighting';
import { multiScaleRetinex } from '@/lib/pixelOps/retinex';
import { anisotropicDiffusion } from '@/lib/pixelOps/anisotropic';
import { stipple } from '@/lib/pixelOps/stipple';
import { stippleDots } from '@/lib/pixelOps/stippleDots';
import { anisotropicKuwahara } from '@/lib/pixelOps/kuwahara';
import { halftoneCmyk } from '@/lib/pixelOps/halftoneCmyk';
import { canny } from '@/lib/pixelOps/canny';
import { normalMap } from '@/lib/pixelOps/normalMap';
import { totalVariationDenoise } from '@/lib/pixelOps/totalVariation';
import { crosshatch } from '@/lib/pixelOps/crosshatch';
import { medianFilter } from '@/lib/pixelOps/median';
import { pixelArt } from '@/lib/pixelOps/pixelArt';
import { equalize } from '@/lib/pixelOps/equalize';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { booleanParam, enumParam, numberParam } from './wholeLayerFilterParamReaders';
import { NEWER_KERNELS } from './wholeLayerFilterWorkerProtocol';

/**
 * The pure pixel kernels for the 22 whole-layer photo actions. **This module runs inside the
 * Worker and nowhere else.**
 *
 * GR1 Lane H moved whole-layer CPU processing off the main thread. The main thread keeps GPU
 * readback, the identity/race fences and the checked history transaction; everything below runs
 * in `wholeLayerFilter.worker.ts`. Three consequences follow, and all three are load-bearing:
 *
 * 1. **Nothing on the main thread may import this module's value.** Vite builds Workers in a
 *    separate Rollup pass that shares no chunk with the main graph, so a main-thread importer
 *    would not *move* these bytes, it would ship a second copy of them. The main thread's view of
 *    the catalogue is `wholeLayerFilterCatalog.ts` (labels and toasts only). The entry- and
 *    boot-forbidden source pins in `scripts/check-bundle-budget.ts` already ban this path from
 *    those chunks; the bytes are charged to `dist/worker-lazy/`.
 * 2. **The user-facing strings are not here any more.** `label` / `successMsg` / `noLayerMsg` live
 *    in `wholeLayerFilterCatalog.ts`, because the worker never renders a toast and 22 sentences of
 *    prose in the worker bundle is a duplicated ~0.6 kB gzip. `wholeLayerFilterCatalog.test.ts`
 *    asserts the two tables carry exactly the same method keys.
 * 3. **Parameters arrive already resolved.** The readers below carry no descriptor table at all:
 *    the main thread applies `resolveWholeLayerFilterParams` before posting, so every declared
 *    parameter is present and correctly typed by the time a kernel reads it. Importing
 *    `@/lib/wholeLayerFilterParams` here would duplicate its ranges, enum option lists, command
 *    ids and History-label formatter into the worker bundle for a three-field need.
 *
 * Each entry supplies the pure pixel processor and an optional working-resolution bound.
 */
export interface WholeLayerFilterSpec {
  /**
   * The pure pixel operation.
   *
   * `params` is the operator's values (IMP32), **already resolved** by
   * `resolveWholeLayerFilterParams` on the main thread: every parameter the descriptor declares is
   * present and correctly typed, and nothing else is. Running a filter with no parameters is still
   * running it at its shipped defaults — the substitution simply happens once at the boundary
   * instead of on every read, and `wholeLayerFilterResolvedParams.test.ts` asserts that for all 22,
   * together with the stronger property that no kernel reads a name the descriptor does not
   * declare.
   */
  process: (img: CarveImage, params: EditorCommandParameters) => CarveImage;
  /**
   * Long-edge cap (px) for the resolution `process` actually runs at. Above it,
   * `applyWholeLayerFilter` downsamples the layer, runs the filter, and resamples
   * the result back to the layer's exact dimensions — the same bound the
   * content-aware-scale path (CARVE_WORKING_CAP), `stipple`, and `RegionFillConfig.cap`
   * already use. Omit it for filters that are O(N) in the pixel count, or that
   * bound themselves internally.
   *
   * Three properties of the bound, all deliberate:
   *
   * - **It is a work budget, not a quality knob.** Each cap below is chosen so the
   *   filter's inner loop lands near ~2e8 iterations on a 3:2 layer at the cap
   *   (roughly a second or two of synchronous CPU), regardless of how large the
   *   document is. The O(N·window) filters are otherwise unbounded: non-local
   *   means at 12 MP is ~4.3e9 iterations over ~672 MB of scratch, i.e. a frozen
   *   tab for minutes, and it is reachable from the Image menu and from batch
   *   recipes.
   * - **Only alpha-preserving filters may declare one.** The runner copies the
   *   source alpha back over the resampled result byte-exact, so a soft-edged
   *   layer is not eroded by the round trip. A filter that means to change alpha
   *   must stay uncapped.
   * - **Radius-style parameters are in working pixels.** Above the cap the effect
   *   therefore gets coarser relative to the output (a 6 px Kuwahara radius at a
   *   1200 px working edge covers more of a 6000 px layer than 6 px would). This
   *   is inherent to the pattern — `stipple` behaves the same way — and is the
   *   price of a bounded runtime.
   */
  workingEdge?: number;
}

export const WHOLE_LAYER_FILTERS = {
  adaptiveEqualize: {
    process: (img, p) => {
      const tiles = numberParam(p, 'tiles');
      return clahe(img, { tilesX: tiles, tilesY: tiles, clipLimit: numberParam(p, 'clipLimit') });
    },
  },
  dehazeImage: {
    process: (img, p) => dehaze(img, {
      patchRadius: numberParam(p, 'patchRadius'),
      omega: numberParam(p, 'omega'),
      smoothRadius: numberParam(p, 'smoothRadius'),
    }),
  },
  surfaceBlur: {
    // O(N·(2·4+1)²) = 81 samples/px; ~1.4e8 inner iterations at the cap.
    workingEdge: 1600,
    process: (img, p) => bilateral(img, {
      radius: numberParam(p, 'radius'),
      rangeSigma: numberParam(p, 'rangeSigma'),
    }),
  },
  pixelSortImage: {
    process: (img, p) => pixelSort(img, {
      direction: enumParam(p, 'direction') === 'vertical' ? 'vertical' : 'horizontal',
      low: numberParam(p, 'low'),
      high: numberParam(p, 'high'),
      ascending: booleanParam(p, 'ascending'),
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
  denoiseImage: {
    // Saved recipes only; the menu and Ask reach `PHOTO_NOISE_FILTER` below (the host decides, see
    // `wholeLayerFilterWorkerHost.ts`). Changing this changes what a recipe saved earlier produces. Low Poly, Even Out
    // Lighting and Stipple have such a pair too: here is what recipes and commands get, in `NEWER` what the window does.
    // The worst offender in the set: 120 search displacements × 3 full-image
    // passes = 360 units/px, over image-proportional scratch. ~2.5e8 at the cap.
    workingEdge: 1024,
    process: (img, p) => nonLocalMeans(img, {
      patchRadius: numberParam(p, 'patchRadius'),
      searchRadius: numberParam(p, 'searchRadius'),
      h: numberParam(p, 'h'),
    }),
  },
  retinexImage: {
    process: (img, p) => multiScaleRetinex(img, {
      scales: [15, 80, 250],
      alpha: numberParam(p, 'alpha'),
      beta: numberParam(p, 'beta'),
      clip: numberParam(p, 'clip'),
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
     * separation, and the layer it writes is as RGB afterwards as it was before. The app has no
     * CMYK output path at all (see the "Deliver For Print" section of docs/CAPABILITY_MATRIX.md), so
     * a user who reads "CMYK" here and infers a separation would send an RGB file to a press.
     * The success toast says so — it now lives in `wholeLayerFilterCatalog.ts`, where
     * `wholeLayerFilterCatalog.test.ts` pins that wording. Do not shorten it back to
     * "CMYK halftone applied" in a copy pass.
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
    process: (img, p) => pixelArt(img, {
      targetSize: numberParam(p, 'targetSize'),
      colors: numberParam(p, 'colors'),
    }),
  },
  equalizeImage: {
    process: (img) => equalize(img),
  },
} satisfies Record<string, WholeLayerFilterSpec>;

/**
 * Noise reduction on the photo's own pixels, for the menu and Ask. No `workingEdge`: cleaning a reduced copy and
 * enlarging it is what made large photos blurry. The kernel is SIMD and runs in row bands, so full size is affordable.
 */
export const PHOTO_NOISE_FILTER: WholeLayerFilterSpec = {
  process: (img, p) => photoDenoise(img, {
    patchRadius: numberParam(p, 'patchRadius'),
    searchRadius: numberParam(p, 'searchRadius'),
    // The dialog's default, 32, means "as much as the noise measured in this photo".
    strength: numberParam(p, 'h') / 32,
    noise: typeof p.noise === 'string' ? p.noise : undefined,
  }),
};

/** The kernels under the names of `NEWER_KERNELS`. */
const NEWER: Readonly<Record<string, WholeLayerFilterSpec>> = {
  [NEWER_KERNELS.dehazeImage!]: {
    process: (img, p) => photoDehaze(img, {
      patchRadius: numberParam(p, 'patchRadius'),
      omega: numberParam(p, 'omega'),
      smoothRadius: numberParam(p, 'smoothRadius'),
    }),
  },
  [NEWER_KERNELS.denoiseImage!]: PHOTO_NOISE_FILTER,
  [NEWER_KERNELS.lowPolyImage!]: {
    process: (img, p) => lowPolyDetail(img, {
      cellSize: numberParam(p, 'cellSize'),
      jitter: numberParam(p, 'jitter'),
      edgePoints: numberParam(p, 'edgePoints'),
      seed: numberParam(p, 'seed'),
    }),
  },
  [NEWER_KERNELS.retinexImage!]: {
    // The names and ranges are those of the retinex. Its defaults, 125, 46 and 1, keep the photo's color, even the
    // light out gently without casting shades, and give back a fifth of the contrast that takes away.
    process: (img, p) => evenLighting(img, {
      strength: 1 - 0.35 ** (numberParam(p, 'beta') / 46),
      saturation: 0.5 + numberParam(p, 'alpha') / 250,
      contrast: numberParam(p, 'clip') / 5,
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

/** The kernel behind a worker request, or undefined for a name this worker does not know. */
export function workerFilterSpec(method: string): WholeLayerFilterSpec | undefined {
  return NEWER[method] ?? (WHOLE_LAYER_FILTERS as Record<string, WholeLayerFilterSpec | undefined>)[method];
}
