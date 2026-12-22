/**
 * The main thread's view of the 22 whole-layer photo actions: what to call them and what to say.
 *
 * The kernels themselves live in `wholeLayerFilterRegistry.ts`, which GR1 Lane H moved **inside
 * the Worker bundle**. Vite builds Workers in a separate Rollup pass sharing no chunk with the
 * main graph, so a main-thread import of the registry would ship a second copy of ~13 kB gzip of
 * pixel math rather than relocating it. The main thread needs exactly three strings per filter —
 * the History label, the success toast, and the "nothing to operate on" refusal — so those three
 * strings are what it keeps.
 *
 * The key set is the contract between the two halves. `wholeLayerFilterCatalog.test.ts` asserts
 * that this record's keys are exactly the registry's, in both directions, so a 23rd filter added
 * on one side and not the other fails there rather than at runtime with an undefined label.
 */
export interface WholeLayerFilterCatalogEntry {
  /** History-row label in the words the menu row shows (`plainMenuLabels.ts`), before `photoActionHistoryLabel` appends any non-default parameters. */
  readonly label: string;
  readonly successMsg: string;
  readonly noLayerMsg: string;
}

export const WHOLE_LAYER_FILTER_CATALOG = {
  adaptiveEqualize: {
    label: 'Local contrast',
    successMsg: 'Local contrast applied',
    noLayerMsg: 'Select an unlocked raster layer to equalize.',
  },
  dehazeImage: {
    label: 'Dehaze',
    successMsg: 'Dehaze applied',
    noLayerMsg: 'Select an unlocked raster layer to dehaze.',
  },
  surfaceBlur: {
    label: 'Surface blur',
    successMsg: 'Surface blur applied',
    noLayerMsg: 'Select an unlocked raster layer to blur.',
  },
  pixelSortImage: {
    label: 'Pixel sort',
    successMsg: 'Pixel sort applied',
    noLayerMsg: 'Select an unlocked raster layer to sort.',
  },
  quantizeColors: {
    label: 'Reduce colors',
    successMsg: 'Colors reduced',
    noLayerMsg: 'Select an unlocked raster layer to reduce its colors.',
  },
  ditherImage: {
    label: 'Floyd–Steinberg dither',
    successMsg: 'Floyd–Steinberg dither applied',
    noLayerMsg: 'Select an unlocked raster layer to dither.',
  },
  superpixelMosaic: {
    label: 'Cell mosaic',
    successMsg: 'Cell mosaic applied',
    noLayerMsg: 'Select an unlocked raster layer to abstract.',
  },
  lowPolyImage: {
    label: 'Low poly',
    successMsg: 'Low poly applied',
    noLayerMsg: 'Select an unlocked raster layer for low poly.',
  },
  inkSketch: {
    label: 'Ink sketch',
    successMsg: 'Ink sketch applied',
    noLayerMsg: 'Select an unlocked raster layer to ink.',
  },
  denoiseImage: {
    label: 'Denoise',
    successMsg: 'Denoise applied',
    noLayerMsg: 'Select an unlocked raster layer to denoise.',
  },
  retinexImage: {
    label: 'Even out lighting',
    successMsg: 'Lighting evened out',
    noLayerMsg: 'Select an unlocked raster layer to even out its lighting.',
  },
  anisotropicSmooth: {
    label: 'Edge-preserving smooth',
    successMsg: 'Edge-preserving smooth applied',
    noLayerMsg: 'Select an unlocked raster layer to smooth.',
  },
  stippleImage: {
    label: 'Stipple',
    successMsg: 'Stipple applied',
    noLayerMsg: 'Select an unlocked raster layer to stipple.',
  },
  oilPaintImage: {
    label: 'Painterly',
    successMsg: 'Painterly applied',
    noLayerMsg: 'Select an unlocked raster layer to paint.',
  },
  halftoneImage: {
    /**
     * THE NAME IS THE HAZARD — see the matching note on `halftoneImage` in
     * `wholeLayerFilterRegistry.ts`. This is a print *look* rendered in RGB, not a colour
     * separation, and the app has no CMYK output path at all. The success toast is the only place
     * a user is told so. `wholeLayerFilterCatalog.test.ts` pins this exact wording — do not
     * shorten it back to "CMYK halftone applied" in a copy pass.
     */
    label: 'CMYK halftone',
    successMsg: 'CMYK halftone applied — a print look, not a color separation',
    noLayerMsg: 'Select an unlocked raster layer to halftone.',
  },
  cannyEdges: {
    label: 'Canny edges',
    successMsg: 'Canny edge detection applied',
    noLayerMsg: 'Select an unlocked raster layer for edge detection.',
  },
  generateNormalMap: {
    label: 'Normal map',
    successMsg: 'Normal map generated',
    noLayerMsg: 'Select an unlocked raster layer for the normal map.',
  },
  tvDenoise: {
    label: 'Flatten noise',
    successMsg: 'Noise flattened',
    noLayerMsg: 'Select an unlocked raster layer to denoise.',
  },
  crosshatchImage: {
    label: 'Crosshatch',
    successMsg: 'Crosshatch sketch applied',
    noLayerMsg: 'Select an unlocked raster layer to sketch.',
  },
  medianDenoise: {
    label: 'Remove specks',
    successMsg: 'Specks removed',
    noLayerMsg: 'Select an unlocked raster layer to filter.',
  },
  pixelArtImage: {
    label: 'Pixel art',
    successMsg: 'Pixel art applied',
    noLayerMsg: 'Select an unlocked raster layer for pixel art.',
  },
  equalizeImage: {
    label: 'Equalize',
    successMsg: 'Histogram equalization applied',
    noLayerMsg: 'Select an unlocked raster layer to equalize.',
  },
} satisfies Record<string, WholeLayerFilterCatalogEntry>;

export type WholeLayerFilterMethod = keyof typeof WHOLE_LAYER_FILTER_CATALOG;
