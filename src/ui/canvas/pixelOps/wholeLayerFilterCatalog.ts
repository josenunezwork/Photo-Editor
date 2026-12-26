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
  /** History-row label in the words the menu row shows (`plainMenuLabels.ts`), before `filterHistoryLabel` appends any non-default parameters. */
  readonly label: string;
  readonly successMsg: string;
  readonly noLayerMsg: string;
}

export const WHOLE_LAYER_FILTER_CATALOG = {
  adaptiveEqualize: {
    label: 'Local contrast',
    successMsg: 'Local contrast applied',
    noLayerMsg: 'Select a pixel layer to equalize.',
  },
  dehazeImage: {
    label: 'Dehaze',
    successMsg: 'Dehaze applied',
    noLayerMsg: 'Select a pixel layer to dehaze.',
  },
  surfaceBlur: {
    label: 'Surface blur',
    successMsg: 'Surface blur applied',
    noLayerMsg: 'Select a pixel layer to blur.',
  },
  pixelSortImage: {
    label: 'Pixel sort',
    successMsg: 'Pixel sort applied',
    noLayerMsg: 'Select a pixel layer to sort.',
  },
  quantizeColors: {
    label: 'Fewer colors',
    successMsg: 'Fewer colors applied',
    noLayerMsg: 'Select a pixel layer to reduce its colors.',
  },
  ditherImage: {
    label: 'Dither colors',
    successMsg: 'Dither colors applied',
    noLayerMsg: 'Select a pixel layer to dither.',
  },
  superpixelMosaic: {
    label: 'Tile mosaic',
    successMsg: 'Tile mosaic applied',
    noLayerMsg: 'Select a pixel layer to mosaic.',
  },
  lowPolyImage: {
    label: 'Low poly',
    successMsg: 'Low poly applied',
    noLayerMsg: 'Select a pixel layer for low poly.',
  },
  inkSketch: {
    label: 'Ink sketch',
    successMsg: 'Ink sketch applied',
    noLayerMsg: 'Select a pixel layer to ink.',
  },
  denoiseImage: {
    label: 'Denoise',
    successMsg: 'Denoise applied',
    noLayerMsg: 'Select a pixel layer to denoise.',
  },
  retinexImage: {
    label: 'Even out light',
    successMsg: 'Light evened out',
    noLayerMsg: 'Select a pixel layer to even out its light.',
  },
  anisotropicSmooth: {
    label: 'Smooth, keep edges',
    successMsg: 'Smoothed, keeping edges',
    noLayerMsg: 'Select a pixel layer to smooth.',
  },
  stippleImage: {
    label: 'Dots by pen',
    successMsg: 'Dots by pen applied',
    noLayerMsg: 'Select a pixel layer to stipple.',
  },
  oilPaintImage: {
    label: 'Brush painting',
    successMsg: 'Brush painting applied',
    noLayerMsg: 'Select a pixel layer to paint.',
  },
  halftoneImage: {
    /**
     * THE NAME IS THE HAZARD — see the matching note on `halftoneImage` in
     * `wholeLayerFilterRegistry.ts`. This is a print *look* rendered in RGB, not a colour
     * separation, and the app has no CMYK output path at all. The success toast is the only place
     * a user is told so. `wholeLayerFilterCatalog.test.ts` pins this exact wording — do not
     * shorten it back to "CMYK halftone applied" in a copy pass.
     */
    label: 'Color halftone',
    successMsg: 'Color halftone applied — a print look, not a color separation',
    noLayerMsg: 'Select a pixel layer to halftone.',
  },
  cannyEdges: {
    label: 'Sharp outlines',
    successMsg: 'Sharp outlines applied',
    noLayerMsg: 'Select a pixel layer for edge detection.',
  },
  generateNormalMap: {
    label: 'Normal map',
    successMsg: 'Normal map generated',
    noLayerMsg: 'Select a pixel layer for the normal map.',
  },
  tvDenoise: {
    label: 'Smooth noise',
    successMsg: 'Noise smoothed',
    noLayerMsg: 'Select a pixel layer to denoise.',
  },
  crosshatchImage: {
    label: 'Crosshatch',
    successMsg: 'Crosshatch applied',
    noLayerMsg: 'Select a pixel layer to sketch.',
  },
  medianDenoise: {
    label: 'Median',
    successMsg: 'Median applied',
    noLayerMsg: 'Select a pixel layer to filter.',
  },
  pixelArtImage: {
    label: 'Pixel art',
    successMsg: 'Pixel art applied',
    noLayerMsg: 'Select a pixel layer for pixel art.',
  },
  equalizeImage: {
    label: 'Equalize',
    successMsg: 'Equalize applied',
    noLayerMsg: 'Select a pixel layer to equalize.',
  },
} satisfies Record<string, WholeLayerFilterCatalogEntry>;

export type WholeLayerFilterMethod = keyof typeof WHOLE_LAYER_FILTER_CATALOG;
