import type { CarveImage } from '@/lib/seamCarving';
import { clahe } from '@/lib/clahe';
import { dehaze } from '@/lib/dehaze';
import { bilateral } from '@/lib/bilateral';
import { pixelSort } from '@/lib/pixelSort';
import { medianCut } from '@/lib/medianCut';
import { floydSteinbergDither } from '@/lib/floydSteinberg';
import { slicMosaic } from '@/lib/slic';
import { lowPoly } from '@/lib/lowPoly';
import { xdog } from '@/lib/xdog';
import { nonLocalMeans } from '@/lib/nlm';
import { multiScaleRetinex } from '@/lib/retinex';
import { anisotropicDiffusion } from '@/lib/anisotropic';
import { stipple } from '@/lib/stipple';
import { anisotropicKuwahara } from '@/lib/kuwahara';
import { halftoneCmyk } from '@/lib/halftoneCmyk';
import { canny } from '@/lib/canny';
import { normalMap } from '@/lib/normalMap';
import { totalVariationDenoise } from '@/lib/totalVariation';
import { crosshatch } from '@/lib/crosshatch';
import { medianFilter } from '@/lib/median';
import { pixelArt } from '@/lib/pixelArt';
import { equalize } from '@/lib/equalize';

/**
 * Declarative table for the whole-layer pixel-op filter actions in CanvasView.
 * Each entry supplies the four arguments the shared `runWholeLayerPixelOp`
 * helper takes: the pure pixel processor plus the three user-facing strings.
 */
export interface WholeLayerFilterSpec {
  process: (img: CarveImage) => CarveImage;
  label: string;
  successMsg: string;
  noLayerMsg: string;
}

export const WHOLE_LAYER_FILTERS = {
  adaptiveEqualize: {
    process: (img) => clahe(img, { tilesX: 8, tilesY: 8, clipLimit: 2.5 }),
    label: 'Adaptive equalize',
    successMsg: 'Adaptive contrast applied',
    noLayerMsg: 'Select an unlocked raster layer to equalize.',
  },
  dehazeImage: {
    process: (img) => dehaze(img, { patchRadius: 7, omega: 0.95, smoothRadius: 12 }),
    label: 'Dehaze',
    successMsg: 'Dehaze applied',
    noLayerMsg: 'Select an unlocked raster layer to dehaze.',
  },
  surfaceBlur: {
    process: (img) => bilateral(img, { radius: 4, rangeSigma: 30 }),
    label: 'Surface blur',
    successMsg: 'Surface blur applied',
    noLayerMsg: 'Select an unlocked raster layer to blur.',
  },
  pixelSortImage: {
    process: (img) => pixelSort(img, { direction: 'horizontal', low: 60, high: 200, ascending: true }),
    label: 'Pixel sort',
    successMsg: 'Pixel sort applied',
    noLayerMsg: 'Select an unlocked raster layer to sort.',
  },
  quantizeColors: {
    process: (img) => medianCut(img, { colors: 16 }).image,
    label: 'Quantize colors',
    successMsg: 'Quantized to a 16-color palette',
    noLayerMsg: 'Select an unlocked raster layer to quantize.',
  },
  ditherImage: {
    process: (img) => floydSteinbergDither(img, { colors: 16 }),
    label: 'Floyd–Steinberg dither',
    successMsg: 'Floyd–Steinberg dither applied',
    noLayerMsg: 'Select an unlocked raster layer to dither.',
  },
  superpixelMosaic: {
    process: (img) => slicMosaic(img, { regionSize: 28, compactness: 12, iterations: 10 }),
    label: 'Superpixel mosaic',
    successMsg: 'Superpixel mosaic applied',
    noLayerMsg: 'Select an unlocked raster layer to abstract.',
  },
  lowPolyImage: {
    process: (img) => lowPoly(img, { cellSize: 40, jitter: 0.5, edgePoints: 1, seed: 1 }),
    label: 'Low poly',
    successMsg: 'Low poly applied',
    noLayerMsg: 'Select an unlocked raster layer for low poly.',
  },
  inkSketch: {
    process: (img) => xdog(img, { sigma: 1.2, k: 1.6, sharpen: 18, epsilon: 0.5, phi: 12 }),
    label: 'Ink sketch',
    successMsg: 'Ink sketch (XDoG) applied',
    noLayerMsg: 'Select an unlocked raster layer to ink.',
  },
  denoiseImage: {
    process: (img) => nonLocalMeans(img, { patchRadius: 2, searchRadius: 5, h: 32 }),
    label: 'Non-local means denoise',
    successMsg: 'Denoise applied',
    noLayerMsg: 'Select an unlocked raster layer to denoise.',
  },
  retinexImage: {
    process: (img) => multiScaleRetinex(img, { scales: [15, 80, 250], alpha: 125, beta: 46, clip: 1 }),
    label: 'Retinex',
    successMsg: 'Retinex (MSRCR) applied',
    noLayerMsg: 'Select an unlocked raster layer for Retinex.',
  },
  anisotropicSmooth: {
    process: (img) => anisotropicDiffusion(img, { iterations: 15, kappa: 20, lambda: 0.2 }),
    label: 'Anisotropic diffusion',
    successMsg: 'Edge-preserving smoothing applied',
    noLayerMsg: 'Select an unlocked raster layer to smooth.',
  },
  stippleImage: {
    process: (img) => stipple(img, { workingEdge: 360, density: 0.05, iterations: 6, dotRadius: 1.4, seed: 1 }),
    label: 'Stipple',
    successMsg: 'Stipple (weighted Voronoi) applied',
    noLayerMsg: 'Select an unlocked raster layer to stipple.',
  },
  oilPaintImage: {
    process: (img) => anisotropicKuwahara(img, { radius: 6, tensorRadius: 2, anisotropy: 2 }),
    label: 'Anisotropic Kuwahara',
    successMsg: 'Painterly (anisotropic Kuwahara) applied',
    noLayerMsg: 'Select an unlocked raster layer to paint.',
  },
  halftoneImage: {
    process: (img) => halftoneCmyk(img, { cellSize: 6 }),
    label: 'CMYK halftone',
    successMsg: 'CMYK halftone applied',
    noLayerMsg: 'Select an unlocked raster layer to halftone.',
  },
  cannyEdges: {
    process: (img) => canny(img, { sigma: 1.2, highPercentile: 0.7, lowRatio: 0.4 }),
    label: 'Canny edges',
    successMsg: 'Canny edge detection applied',
    noLayerMsg: 'Select an unlocked raster layer for edge detection.',
  },
  generateNormalMap: {
    process: (img) => normalMap(img, { strength: 2 }),
    label: 'Normal map',
    successMsg: 'Normal map generated',
    noLayerMsg: 'Select an unlocked raster layer for the normal map.',
  },
  tvDenoise: {
    process: (img) => totalVariationDenoise(img, { lambda: 14, iterations: 40 }),
    label: 'Total variation denoise',
    successMsg: 'Total-variation denoise applied',
    noLayerMsg: 'Select an unlocked raster layer to denoise.',
  },
  crosshatchImage: {
    process: (img) => crosshatch(img, { spacing: 5, lineWidth: 1.2 }),
    label: 'Crosshatch',
    successMsg: 'Crosshatch sketch applied',
    noLayerMsg: 'Select an unlocked raster layer to sketch.',
  },
  medianDenoise: {
    process: (img) => medianFilter(img, { radius: 1 }),
    label: 'Median filter',
    successMsg: 'Median filter applied',
    noLayerMsg: 'Select an unlocked raster layer to filter.',
  },
  pixelArtImage: {
    process: (img) => pixelArt(img, { targetSize: 128, colors: 24 }),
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
