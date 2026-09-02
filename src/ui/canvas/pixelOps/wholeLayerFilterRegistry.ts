import type { CarveImage } from '@/lib/seamCarving';
import { clahe } from '@/lib/pixelOps/clahe';
import { dehaze } from '@/lib/pixelOps/dehaze';
import { bilateral } from '@/lib/pixelOps/bilateral';
import { pixelSort } from '@/lib/pixelOps/pixelSort';
import { medianCut } from '@/lib/medianCut';
import { floydSteinbergDither } from '@/lib/pixelOps/floydSteinberg';
import { slicMosaic } from '@/lib/pixelOps/slic';
import { lowPoly } from '@/lib/pixelOps/lowPoly';
import { xdog } from '@/lib/pixelOps/xdog';
import { nonLocalMeans } from '@/lib/pixelOps/nlm';
import { multiScaleRetinex } from '@/lib/pixelOps/retinex';
import { anisotropicDiffusion } from '@/lib/pixelOps/anisotropic';
import { stipple } from '@/lib/pixelOps/stipple';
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
import { booleanParam, enumParam, numberParam } from '@/lib/wholeLayerFilterParams';

/**
 * Declarative table for the whole-layer pixel-op filter actions in CanvasView.
 * Each entry supplies what the shared `runWholeLayerPixelOp` helper needs: the
 * pure pixel processor, the three user-facing strings, and an optional working
 * resolution bound.
 */
export interface WholeLayerFilterSpec {
  /**
   * The pure pixel operation.
   *
   * `params` carries the operator's resolved values (IMP32). Every entry reads through the
   * `numberParam` / `booleanParam` / `enumParam` helpers, which fall back to the descriptor default
   * in `wholeLayerFilterParams.ts`, so `process(img, {})` is byte-identical to this filter's
   * pre-IMP32 behaviour. That property is what makes the change invisible to existing recipes,
   * agent runs, and tests, and `wholeLayerFilterParams.test.ts` asserts it for all 22.
   */
  process: (img: CarveImage, params: EditorCommandParameters) => CarveImage;
  label: string;
  successMsg: string;
  noLayerMsg: string;
  /**
   * Long-edge cap (px) for the resolution `process` actually runs at. Above it,
   * `applyWholeLayerFilter` downsamples the layer, runs the filter, and resamples
   * the result back to the layer's exact dimensions — the same bound the
   * content-aware-scale path (CARVE_CAP), `stipple`, and `RegionFillConfig.cap`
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
      const tiles = numberParam('adaptiveEqualize', p, 'tiles');
      return clahe(img, { tilesX: tiles, tilesY: tiles, clipLimit: numberParam('adaptiveEqualize', p, 'clipLimit') });
    },
    label: 'Adaptive equalize',
    successMsg: 'Adaptive contrast applied',
    noLayerMsg: 'Select an unlocked raster layer to equalize.',
  },
  dehazeImage: {
    process: (img, p) => dehaze(img, {
      patchRadius: numberParam('dehazeImage', p, 'patchRadius'),
      omega: numberParam('dehazeImage', p, 'omega'),
      smoothRadius: numberParam('dehazeImage', p, 'smoothRadius'),
    }),
    label: 'Dehaze',
    successMsg: 'Dehaze applied',
    noLayerMsg: 'Select an unlocked raster layer to dehaze.',
  },
  surfaceBlur: {
    // O(N·(2·4+1)²) = 81 samples/px; ~1.4e8 inner iterations at the cap.
    workingEdge: 1600,
    process: (img, p) => bilateral(img, {
      radius: numberParam('surfaceBlur', p, 'radius'),
      rangeSigma: numberParam('surfaceBlur', p, 'rangeSigma'),
    }),
    label: 'Surface blur',
    successMsg: 'Surface blur applied',
    noLayerMsg: 'Select an unlocked raster layer to blur.',
  },
  pixelSortImage: {
    process: (img, p) => pixelSort(img, {
      direction: enumParam('pixelSortImage', p, 'direction') === 'vertical' ? 'vertical' : 'horizontal',
      low: numberParam('pixelSortImage', p, 'low'),
      high: numberParam('pixelSortImage', p, 'high'),
      ascending: booleanParam('pixelSortImage', p, 'ascending'),
    }),
    label: 'Pixel sort',
    successMsg: 'Pixel sort applied',
    noLayerMsg: 'Select an unlocked raster layer to sort.',
  },
  quantizeColors: {
    process: (img, p) => medianCut(img, { colors: numberParam('quantizeColors', p, 'colors') }).image,
    label: 'Quantize colors',
    successMsg: 'Quantized to a 16-color palette',
    noLayerMsg: 'Select an unlocked raster layer to quantize.',
  },
  ditherImage: {
    process: (img, p) => floydSteinbergDither(img, { colors: numberParam('ditherImage', p, 'colors') }),
    label: 'Floyd–Steinberg dither',
    successMsg: 'Floyd–Steinberg dither applied',
    noLayerMsg: 'Select an unlocked raster layer to dither.',
  },
  superpixelMosaic: {
    // O(N·iterations) with a ~2S×2S assignment window; ~1.4e8 iterations at the cap.
    workingEdge: 2048,
    process: (img, p) => slicMosaic(img, {
      regionSize: numberParam('superpixelMosaic', p, 'regionSize'),
      compactness: numberParam('superpixelMosaic', p, 'compactness'),
      iterations: numberParam('superpixelMosaic', p, 'iterations'),
    }),
    label: 'Superpixel mosaic',
    successMsg: 'Superpixel mosaic applied',
    noLayerMsg: 'Select an unlocked raster layer to abstract.',
  },
  lowPolyImage: {
    process: (img, p) => lowPoly(img, {
      cellSize: numberParam('lowPolyImage', p, 'cellSize'),
      jitter: numberParam('lowPolyImage', p, 'jitter'),
      edgePoints: numberParam('lowPolyImage', p, 'edgePoints'),
      seed: numberParam('lowPolyImage', p, 'seed'),
    }),
    label: 'Low poly',
    successMsg: 'Low poly applied',
    noLayerMsg: 'Select an unlocked raster layer for low poly.',
  },
  inkSketch: {
    process: (img, p) => xdog(img, {
      sigma: numberParam('inkSketch', p, 'sigma'),
      k: numberParam('inkSketch', p, 'k'),
      sharpen: numberParam('inkSketch', p, 'sharpen'),
      epsilon: numberParam('inkSketch', p, 'epsilon'),
      phi: numberParam('inkSketch', p, 'phi'),
    }),
    label: 'Ink sketch',
    successMsg: 'Ink sketch (XDoG) applied',
    noLayerMsg: 'Select an unlocked raster layer to ink.',
  },
  denoiseImage: {
    // The worst offender in the set: 120 search displacements × 3 full-image
    // passes = 360 units/px, over image-proportional scratch. ~2.5e8 at the cap.
    workingEdge: 1024,
    process: (img, p) => nonLocalMeans(img, {
      patchRadius: numberParam('denoiseImage', p, 'patchRadius'),
      searchRadius: numberParam('denoiseImage', p, 'searchRadius'),
      h: numberParam('denoiseImage', p, 'h'),
    }),
    label: 'Non-local means denoise',
    successMsg: 'Denoise applied',
    noLayerMsg: 'Select an unlocked raster layer to denoise.',
  },
  retinexImage: {
    process: (img, p) => multiScaleRetinex(img, {
      scales: [15, 80, 250],
      alpha: numberParam('retinexImage', p, 'alpha'),
      beta: numberParam('retinexImage', p, 'beta'),
      clip: numberParam('retinexImage', p, 'clip'),
    }),
    label: 'Retinex',
    successMsg: 'Retinex (MSRCR) applied',
    noLayerMsg: 'Select an unlocked raster layer for Retinex.',
  },
  anisotropicSmooth: {
    // O(N·3 channels·15 iterations) = 45 units/px; ~1.3e8 iterations at the cap.
    workingEdge: 2048,
    process: (img, p) => anisotropicDiffusion(img, {
      iterations: numberParam('anisotropicSmooth', p, 'iterations'),
      kappa: numberParam('anisotropicSmooth', p, 'kappa'),
      lambda: numberParam('anisotropicSmooth', p, 'lambda'),
    }),
    label: 'Anisotropic diffusion',
    successMsg: 'Edge-preserving smoothing applied',
    noLayerMsg: 'Select an unlocked raster layer to smooth.',
  },
  stippleImage: {
    process: (img, p) => stipple(img, {
      workingEdge: 360,
      density: numberParam('stippleImage', p, 'density'),
      iterations: numberParam('stippleImage', p, 'iterations'),
      dotRadius: numberParam('stippleImage', p, 'dotRadius'),
      seed: numberParam('stippleImage', p, 'seed'),
    }),
    label: 'Stipple',
    successMsg: 'Stipple (weighted Voronoi) applied',
    noLayerMsg: 'Select an unlocked raster layer to stipple.',
  },
  oilPaintImage: {
    // O(N·(2·6+1)²) = 169 elliptical samples/px, each rotated and sector-binned;
    // ~1.6e8 inner iterations at the cap.
    workingEdge: 1200,
    process: (img, p) => anisotropicKuwahara(img, {
      radius: numberParam('oilPaintImage', p, 'radius'),
      tensorRadius: numberParam('oilPaintImage', p, 'tensorRadius'),
      anisotropy: numberParam('oilPaintImage', p, 'anisotropy'),
    }),
    label: 'Anisotropic Kuwahara',
    successMsg: 'Painterly (anisotropic Kuwahara) applied',
    noLayerMsg: 'Select an unlocked raster layer to paint.',
  },
  halftoneImage: {
    /**
     * Four process-ink dot screens at the classic offset angles, composited subtractively on white.
     *
     * THE NAME IS THE HAZARD. This is a print *look* rendered in RGB — it is not a colour
     * separation, and the layer it writes is as RGB afterwards as it was before. The app has no
     * CMYK output path at all (see the "Deliver For Print" section of docs/CAPABILITY_MATRIX.md), so
     * a user who reads "CMYK" here and infers a separation would send an RGB file to a press.
     * The success toast says so, and `wholeLayerFilterRegistry.test.ts` pins that wording — do not
     * shorten it back to "CMYK halftone applied" in a copy pass.
     */
    process: (img, p) => halftoneCmyk(img, { cellSize: numberParam('halftoneImage', p, 'cellSize') }),
    label: 'CMYK halftone',
    successMsg: 'CMYK halftone applied — a print look, not a color separation',
    noLayerMsg: 'Select an unlocked raster layer to halftone.',
  },
  cannyEdges: {
    process: (img, p) => canny(img, {
      sigma: numberParam('cannyEdges', p, 'sigma'),
      highPercentile: numberParam('cannyEdges', p, 'highPercentile'),
      lowRatio: numberParam('cannyEdges', p, 'lowRatio'),
    }),
    label: 'Canny edges',
    successMsg: 'Canny edge detection applied',
    noLayerMsg: 'Select an unlocked raster layer for edge detection.',
  },
  generateNormalMap: {
    process: (img, p) => normalMap(img, { strength: numberParam('generateNormalMap', p, 'strength') }),
    label: 'Normal map',
    successMsg: 'Normal map generated',
    noLayerMsg: 'Select an unlocked raster layer for the normal map.',
  },
  tvDenoise: {
    // O(N·3 channels·40 Chambolle iterations·~3 passes) = 360 units/px, one sqrt
    // per unit; ~2.5e8 inner iterations at the cap.
    workingEdge: 1024,
    process: (img, p) => totalVariationDenoise(img, {
      lambda: numberParam('tvDenoise', p, 'lambda'),
      iterations: numberParam('tvDenoise', p, 'iterations'),
    }),
    label: 'Total variation denoise',
    successMsg: 'Total-variation denoise applied',
    noLayerMsg: 'Select an unlocked raster layer to denoise.',
  },
  crosshatchImage: {
    process: (img, p) => crosshatch(img, {
      spacing: numberParam('crosshatchImage', p, 'spacing'),
      lineWidth: numberParam('crosshatchImage', p, 'lineWidth'),
    }),
    label: 'Crosshatch',
    successMsg: 'Crosshatch sketch applied',
    noLayerMsg: 'Select an unlocked raster layer to sketch.',
  },
  medianDenoise: {
    process: (img, p) => medianFilter(img, { radius: numberParam('medianDenoise', p, 'radius') }),
    label: 'Median filter',
    successMsg: 'Median filter applied',
    noLayerMsg: 'Select an unlocked raster layer to filter.',
  },
  pixelArtImage: {
    process: (img, p) => pixelArt(img, {
      targetSize: numberParam('pixelArtImage', p, 'targetSize'),
      colors: numberParam('pixelArtImage', p, 'colors'),
    }),
    label: 'Pixel art',
    successMsg: 'Pixel art applied',
    noLayerMsg: 'Select an unlocked raster layer for pixel art.',
  },
  equalizeImage: {
    process: (img) => equalize(img),
    label: 'Equalize',
    successMsg: 'Histogram equalization applied',
    noLayerMsg: 'Select an unlocked raster layer to equalize.',
  },
} satisfies Record<string, WholeLayerFilterSpec>;
