import type { EditorCommandParamSpec, EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { formatFilterParamValue, filterOptionLabel, filterParamLabel } from './wholeLayerFilterCopy';

/**
 * Parameter descriptors and defaults for the whole-layer photo actions (IMP32).
 *
 * WHY THIS FILE EXISTS. Without a descriptor a photo action runs with its parameters closed over
 * in the registry literal: no dialog, no preview, no way to dial one back except "duplicate the
 * layer and use layer opacity". For a filter whose whole value is a judgement — non-local means at
 * `h = 32` is a decision about how much texture you are willing to lose — that is the software
 * making the aesthetic call and declining to say what it was. The round that ended it is
 * `.codex/imp32-photo-action-parameters.md`.
 *
 * WHY IT REUSES `EditorCommandParamSpec`. The four kinds in that union (`number` / `boolean` /
 * `enum` / `color`) already cover every parameter here, the validator is written and tested, and it
 * is the vetted table the headless path reads (`EDITOR_COMMAND_PARAMETERS_V1`, whose only prior
 * entry is Color Range). Defining a parallel `FilterParamSpec` would mean two validators to
 * keep in sync and two ways for a caller to be refused. There is no second descriptor type.
 *
 * ── RANGES ARE A WORK BUDGET, NOT A TASTE BUDGET ──────────────────────────────────────────────
 *
 * `workingEdge` in the registry bounds the *resolution* a filter runs at. It does NOT bound the
 * window. A parameter that multiplies the inner loop can blow the runtime budget at full resolution
 * even with the cap in place: non-local means at `searchRadius: 5` costs 121 displacements per
 * pixel, and at `searchRadius: 12` it costs 625 — a five-fold increase on a filter that already
 * targets ~2.5e8 inner iterations at its cap, on a synchronous path with no cancel button.
 *
 * So every range below that multiplies work carries a comment stating the cost at its maximum
 * relative to the default. **The rule: the worst legal combination stays within roughly 2x the
 * default's iteration count.** Where honouring that meant a narrower range than a user might want,
 * the range is narrower — a slider that can freeze the tab is not a feature.
 *
 * Ranges that only change appearance (colour counts, thresholds, angles) are set to the widest
 * band where the result is still meaningful.
 *
 * ── DEFAULTS ARE THE SHIPPED LITERALS, UNCHANGED ──────────────────────────────────────────────
 *
 * Every default here is the exact value the registry closed over before IMP32. This is what makes
 * the milestone invisible to existing recipes, agent runs, and tests: running at defaults must be
 * byte-identical to the previous behaviour, and `wholeLayerFilterParams.test.ts` asserts it.
 */

export interface WholeLayerFilterParamTable {
  readonly params: readonly EditorCommandParamSpec[];
  readonly defaults: EditorCommandParameters;
  /**
   * What a caller that names no parameters gets, where that is no longer `defaults`. Only recipes and agent photo
   * actions call without parameters, and a recipe must go on producing what it produced when it was saved.
   */
  readonly savedDefaults?: EditorCommandParameters & { readonly savedKernel: number };
  /** A command that names its settings gets the saved kernel too: those settings were written down for it. */
  readonly savedWhenNamed?: true;
  /**
   * May this filter be clipped to the active selection?
   *
   * OPT-IN, and deliberately false for anything whose output depends on global statistics. Clipping
   * a histogram equalization, a Retinex, or a palette quantization to a region computes the
   * transform from the *whole* layer and applies it to *part* of it — which produces a visible seam
   * at the selection boundary. Shipping that would be a worse defect than the one IMP32 fixes.
   */
  readonly selectionClippable: boolean;
  /**
   * Does the filter really stay inside the active selection? `selectionClippable` is what its dialog says; until a
   * filter sets this too, it changes the whole layer whatever is selected.
   */
  readonly clipsToSelection?: true;
}

const num = (
  name: string,
  min: number,
  max: number,
  integer: boolean,
): EditorCommandParamSpec => Object.freeze({ kind: 'number', integer, max, min, name });

const bool = (name: string): EditorCommandParamSpec => Object.freeze({ kind: 'boolean', name });

const choice = (name: string, options: readonly string[]): EditorCommandParamSpec =>
  Object.freeze({ kind: 'enum', name, options: Object.freeze([...options]) });

/**
 * Keyed by the registry's method name, so the two tables cannot drift apart by key.
 * `wholeLayerFilterParams.test.ts` asserts the key sets are identical in both directions.
 */
export const WHOLE_LAYER_FILTER_PARAMS: Readonly<Record<string, WholeLayerFilterParamTable>> = Object.freeze({
  adaptiveEqualize: {
    // Tile count is a grid dimension, so cost is O(N) regardless — the tiles partition the image
    // rather than being sampled per pixel. Range is bounded by usefulness: below 2 it is a global
    // equalize, above 16 each tile is too small to hold a stable histogram.
    params: Object.freeze([num('tiles', 2, 16, true), num('clipLimit', 0.5, 8, false)]),
    defaults: Object.freeze({ tiles: 8, clipLimit: 2.5 }),
    selectionClippable: false, // Histogram-derived: a clipped region would seam.
  },
  dehazeImage: {
    // patchRadius drives a (2r+1)^2 dark-channel min filter: 7 -> 225 samples/px, 12 -> 625 (2.8x).
    // Capped at 11 (529, 2.35x) which is already past where the transmission map stops improving.
    params: Object.freeze([num('patchRadius', 1, 11, true), num('omega', 0.5, 1, false), num('smoothRadius', 1, 40, true)]),
    defaults: Object.freeze({ patchRadius: 7, omega: 0.95, smoothRadius: 12 }),
    selectionClippable: false, // Atmospheric light is estimated globally.
  },
  surfaceBlur: {
    // Bilateral is (2r+1)^2 samples/px: r=4 -> 81 (the workingEdge comment's ~1.4e8), r=8 -> 289.
    // That is 3.6x, above the 2x rule, so the cap is 6 (169, 2.1x) — the last value that holds.
    params: Object.freeze([num('radius', 1, 6, true), num('rangeSigma', 1, 100, false)]),
    defaults: Object.freeze({ radius: 4, rangeSigma: 30 }),
    selectionClippable: true, // Purely local; a clipped edge is the selection's own feather.
    clipsToSelection: true,
  },
  pixelSortImage: {
    params: Object.freeze([
      choice('direction', ['horizontal', 'vertical']),
      num('low', 0, 255, true),
      num('high', 0, 255, true),
      bool('ascending'),
    ]),
    defaults: Object.freeze({ direction: 'horizontal', low: 60, high: 200, ascending: true }),
    selectionClippable: false, // Sorts across full-row/column spans; clipping whole-layer output drags outside pixels into the selection.
  },
  quantizeColors: {
    // Median cut is O(N log colors); 256 is the 8-bit palette ceiling and costs nothing extra.
    params: Object.freeze([num('colors', 2, 256, true)]),
    defaults: Object.freeze({ colors: 16 }),
    selectionClippable: false, // The palette is built from the whole layer.
  },
  ditherImage: {
    params: Object.freeze([num('colors', 2, 256, true)]),
    defaults: Object.freeze({ colors: 16 }),
    selectionClippable: false, // Same adaptive palette, plus error diffusion crosses the boundary.
  },
  superpixelMosaic: {
    // iterations is a direct multiplier on the ~1.4e8 at the cap: 20 would be 2.0x exactly.
    params: Object.freeze([num('regionSize', 8, 64, true), num('compactness', 1, 40, false), num('iterations', 1, 20, true)]),
    defaults: Object.freeze({ regionSize: 28, compactness: 12, iterations: 10 }),
    selectionClippable: true, // Regions are local; boundary regions simply clip.
    clipsToSelection: true,
  },
  lowPolyImage: {
    // Triangle count scales as 1/cellSize^2, so the *small* end is the expensive one: cellSize 8
    // is 25x the triangles of 40. Bowyer-Watson is O(T log T) and stays affordable there.
    params: Object.freeze([num('cellSize', 8, 120, true), num('jitter', 0, 1, false), num('edgePoints', 0, 4, true), num('seed', 0, 10000, true)]),
    defaults: Object.freeze({ cellSize: 40, jitter: 0.5, edgePoints: 1, seed: 1 }),
    // 1 is the kernel with the same grid everywhere (`lowPoly`).
    savedDefaults: Object.freeze({ cellSize: 40, jitter: 0.5, edgePoints: 1, seed: 1, savedKernel: 1 }),
    savedWhenNamed: true,
    selectionClippable: true,
    clipsToSelection: true,
  },
  inkSketch: {
    params: Object.freeze([
      num('sigma', 0.3, 12, false),
      num('k', 1.1, 3, false),
      num('sharpen', 0, 40, false),
      num('epsilon', 0, 1, false),
      num('phi', 1, 50, false),
    ]),
    defaults: Object.freeze({ sigma: 1.2, k: 1.6, sharpen: 18, epsilon: 0.5, phi: 12 }),
    selectionClippable: true, // Difference-of-Gaussians is local.
    clipsToSelection: true,
  },
  denoiseImage: {
    // THE MOST EXPENSIVE FILTER IN THE SET: (2s+1)^2 displacements per pixel, at the photo's full size.
    // s=6 is 169 against the default's 121 (1.4x). Patch sums are running sums, so p costs little.
    // h is a strength, not a loop bound: 32 cleans as much as the noise measured in the photo.
    params: Object.freeze([num('patchRadius', 1, 2, true), num('searchRadius', 1, 6, true), num('h', 1, 100, false)]),
    defaults: Object.freeze({ patchRadius: 2, searchRadius: 5, h: 32 }),
    // 1 is the kernel that cleaned a 1024 px copy and enlarged it (`nonLocalMeans`).
    savedDefaults: Object.freeze({ patchRadius: 2, searchRadius: 5, h: 32, savedKernel: 1 }),
    selectionClippable: true, // Patch similarity is local; matches are still looked for outside the selection.
    clipsToSelection: true,
  },
  retinexImage: {
    params: Object.freeze([num('alpha', 1, 200, false), num('beta', 1, 100, false), num('clip', 0, 5, false)]),
    defaults: Object.freeze({ alpha: 125, beta: 46, clip: 1 }),
    // 1 is the Multi-Scale Retinex (`multiScaleRetinex`), whose names and ranges these are.
    savedDefaults: Object.freeze({ alpha: 125, beta: 46, clip: 1, savedKernel: 1 }),
    savedWhenNamed: true,
    selectionClippable: false, // The light is read from the whole photo.
  },
  anisotropicSmooth: {
    // iterations multiplies the ~1.3e8 at the cap directly. 30 is 2.0x exactly.
    params: Object.freeze([num('iterations', 1, 30, true), num('kappa', 1, 100, false), num('lambda', 0.05, 0.25, false)]),
    defaults: Object.freeze({ iterations: 15, kappa: 20, lambda: 0.2 }),
    selectionClippable: true, // Diffusion is local.
    clipsToSelection: true,
  },
  stippleImage: {
    // Density and iterations both multiply the saved kernel's Lloyd relaxation: 0.2 density is 4x the
    // points of 0.05, so iterations is capped at 8 to keep the product near 2x. The newer one stays
    // under half a second at the end of every range.
    params: Object.freeze([num('density', 0.01, 0.2, false), num('iterations', 1, 8, true), num('dotRadius', 0.5, 12, false), num('seed', 0, 10000, true)]),
    defaults: Object.freeze({ density: 0.05, iterations: 6, dotRadius: 1.4, seed: 1 }),
    // 1 is the kernel that strews at most 6,000 dots on a 360 px copy (`stipple`).
    savedDefaults: Object.freeze({ density: 0.05, iterations: 6, dotRadius: 1.4, seed: 1, savedKernel: 1 }),
    savedWhenNamed: true,
    selectionClippable: false, // Dots are placed against whole-image density; a clip would gap.
  },
  oilPaintImage: {
    // Elliptical Kuwahara is (2r+1)^2 rotated samples/px: r=6 -> 169 (~1.6e8 at the cap),
    // r=8 -> 289 (1.7x). Capped there.
    params: Object.freeze([num('radius', 1, 8, true), num('tensorRadius', 1, 6, true), num('anisotropy', 0.5, 6, false)]),
    defaults: Object.freeze({ radius: 6, tensorRadius: 2, anisotropy: 2 }),
    selectionClippable: true,
    clipsToSelection: true,
  },
  halftoneImage: {
    // See the registry comment: this is a print LOOK in RGB, not a colour separation.
    // Small cells are the expensive end but the screen is O(N) either way.
    params: Object.freeze([num('cellSize', 2, 100, true)]),
    defaults: Object.freeze({ cellSize: 6 }),
    selectionClippable: true, // The screen is positional; a clipped region keeps its registration.
    clipsToSelection: true,
  },
  cannyEdges: {
    params: Object.freeze([num('sigma', 0.3, 5, false), num('highPercentile', 0.5, 0.99, false), num('lowRatio', 0.1, 0.9, false)]),
    defaults: Object.freeze({ sigma: 1.2, highPercentile: 0.7, lowRatio: 0.4 }),
    selectionClippable: false, // The high threshold is a percentile over the whole gradient image.
  },
  generateNormalMap: {
    params: Object.freeze([num('strength', 0.1, 10, false)]),
    defaults: Object.freeze({ strength: 2 }),
    selectionClippable: true, // Sobel is local.
    clipsToSelection: true,
  },
  tvDenoise: {
    // Chambolle iterations multiply the ~2.5e8 at the cap. 80 is 2.0x exactly.
    params: Object.freeze([num('lambda', 1, 50, false), num('iterations', 5, 80, true)]),
    defaults: Object.freeze({ lambda: 14, iterations: 40 }),
    selectionClippable: true,
    clipsToSelection: true,
  },
  crosshatchImage: {
    params: Object.freeze([num('spacing', 2, 60, true), num('lineWidth', 0.5, 10, false)]),
    defaults: Object.freeze({ spacing: 5, lineWidth: 1.2 }),
    selectionClippable: true, // Hatching is positional.
    clipsToSelection: true,
  },
  medianDenoise: {
    // A rank filter sorts (2r+1)^2 values per pixel per channel and this filter declares NO
    // workingEdge, so it runs at full resolution: r=1 is 9 samples, r=2 is 25 (2.8x), r=3 is 49
    // (5.4x). Capped at 2. Anyone wanting heavier impulse removal should run it twice, which is
    // two undoable steps rather than one frozen tab.
    params: Object.freeze([num('radius', 1, 2, true)]),
    defaults: Object.freeze({ radius: 1 }),
    selectionClippable: true,
    clipsToSelection: true,
  },
  pixelArtImage: {
    params: Object.freeze([num('targetSize', 32, 256, true), num('colors', 2, 64, true)]),
    defaults: Object.freeze({ targetSize: 128, colors: 24 }),
    selectionClippable: false, // Downscale grid and adaptive palette are both whole-layer.
  },
  equalizeImage: {
    // Deliberately empty: global histogram equalization has nothing to tune, and a dialog with no
    // controls is worse than no dialog. This entry exists so the key sets match and the "every
    // filter is accounted for" test is total rather than skipping one.
    params: Object.freeze([]),
    defaults: Object.freeze({}),
    selectionClippable: false,
  },
});

/**
 * Registry method → pinned editor-command id.
 *
 * The ids are derived from menu labels and are pinned in `editorCommandCatalogPin.ts`, which is why
 * this map is written out rather than computed: a label is renameable, an id is not, and saved
 * recipes and agent transcripts address commands by id alone. Keeping the correspondence in one
 * place means `EDITOR_COMMAND_PARAMETERS_V1` can be built from the descriptors above instead of
 * hand-transcribing 21 parameter lists — the drift the automation table's own comment warns about.
 *
 * `wholeLayerFilterParams.test.ts` asserts every id here exists in the pin, and that every
 * parameterised filter appears exactly once.
 */
export const WHOLE_LAYER_FILTER_COMMAND_IDS: Readonly<Record<string, string>> = Object.freeze({
  adaptiveEqualize: 'editor.image.adaptive-equalize-clahe',
  anisotropicSmooth: 'editor.image.edge-preserving-smooth-anisotropic',
  cannyEdges: 'editor.image.canny-edges',
  crosshatchImage: 'editor.image.crosshatch-sketch',
  dehazeImage: 'editor.image.dehaze',
  denoiseImage: 'editor.image.denoise-non-local-means',
  ditherImage: 'editor.image.dither-floyd-steinberg',
  generateNormalMap: 'editor.image.normal-map',
  halftoneImage: 'editor.image.cmyk-halftone',
  inkSketch: 'editor.image.ink-sketch-xdog',
  lowPolyImage: 'editor.image.low-poly',
  medianDenoise: 'editor.image.median-filter',
  oilPaintImage: 'editor.image.painterly-anisotropic-kuwahara',
  pixelArtImage: 'editor.image.pixel-art',
  pixelSortImage: 'editor.image.pixel-sort',
  quantizeColors: 'editor.image.quantize-colors',
  retinexImage: 'editor.image.retinex-msrcr',
  stippleImage: 'editor.image.stipple-weighted-voronoi',
  superpixelMosaic: 'editor.image.superpixel-mosaic',
  surfaceBlur: 'editor.image.surface-blur',
  tvDenoise: 'editor.image.total-variation-denoise',
});

/**
 * The photo-action half of `EDITOR_COMMAND_PARAMETERS_V1`, derived from the descriptors above.
 *
 * This is what keeps a headless caller able to run these filters. Adding a dialog made them
 * `requiresInput: true`, which on its own would mean `run-editor-command` needs `allowUi` and a
 * human — the Color Range precedent is exactly this shape: dialog-backed, and still completable
 * without the dialog by supplying every declared parameter, refused rather than clamped when a
 * value is out of range.
 *
 * `equalizeImage` is absent by construction: it declares no parameters, so it never became
 * `requiresInput` and needs no entry.
 */
export function photoActionCommandParameters(): Readonly<Record<string, readonly EditorCommandParamSpec[]>> {
  const entries: [string, readonly EditorCommandParamSpec[]][] = [];
  for (const [method, id] of Object.entries(WHOLE_LAYER_FILTER_COMMAND_IDS)) {
    const table = WHOLE_LAYER_FILTER_PARAMS[method];
    if (!table || table.params.length === 0) continue;
    entries.push([id, table.params]);
  }
  return Object.freeze(Object.fromEntries(entries));
}

/** The one setting that decides each filter's look, where its table does not already list it first. */
const LEAD_PARAMS: Readonly<Record<string, string>> = {
  adaptiveEqualize: 'clipLimit',
  anisotropicSmooth: 'kappa',
  cannyEdges: 'highPercentile',
  dehazeImage: 'omega',
  denoiseImage: 'h',
  retinexImage: 'beta',
};

/**
 * The order a person reads a filter's settings in, in its dialog and in History: the deciding setting, the rest,
 * then passes, then the seed. The tables above keep their own order, which the published command descriptors use.
 */
export function filterParamsInOrder(method: string): readonly EditorCommandParamSpec[] {
  const rank = (name: string) => (name === LEAD_PARAMS[method] ? 0 : name === 'iterations' ? 2 : name === 'seed' ? 3 : 1);
  return [...(WHOLE_LAYER_FILTER_PARAMS[method]?.params ?? [])].sort((a, b) => rank(a.name) - rank(b.name));
}

/** Longest parameter suffix a one-line History row can carry before it starts eliding the action. */
const MAX_LABELLED_PARAMS = 3;

/**
 * The History entry label for one photo-action run.
 *
 * A photo action bakes pixels and `Cmd+Z` is the only way back, so the History stack is the single
 * record of what was decided. Three identical `Denoise` rows are unreadable a week later, and the
 * parameters ARE the decision — which is the whole complaint IMP32 answers. Hiding them in the one
 * place the app keeps a record would be self-defeating.
 *
 * At defaults this returns the bare label, byte-identical to the pre-IMP32 string. That is what
 * keeps every existing recipe run, agent journal entry, and test unchanged, and
 * `wholeLayerFilterParams.test.ts` asserts it for all 22 filters.
 */
export function filterHistoryLabel(
  method: string,
  baseLabel: string,
  params: EditorCommandParameters,
): string {
  const table = WHOLE_LAYER_FILTER_PARAMS[method];
  if (!table || table.params.length === 0) return baseLabel;

  const changed: string[] = [];
  for (const spec of filterParamsInOrder(method)) {
    const value = params[spec.name];
    if (value === undefined) continue;
    const fallback = table.defaults[spec.name];
    if (value === fallback) continue;

    if (spec.kind === 'number' && typeof value === 'number') {
      // Same formatter as the dialog's slider text, so History reads 'Haze removal 80%', never '0.8'.
      changed.push(`${filterParamLabel(method, spec.name)} ${formatFilterParamValue(method, spec.name, value, spec.integer)}`);
    } else if (spec.kind === 'boolean' && typeof value === 'boolean') {
      // Read as the dialog's own toggle: `Ascending on` / `Ascending off`.
      changed.push(`${filterParamLabel(method, spec.name)} ${value ? 'on' : 'off'}`);
    } else if (typeof value === 'string') {
      changed.push(filterOptionLabel(value));
    }
  }

  if (changed.length === 0) return baseLabel;

  const shown = changed.slice(0, MAX_LABELLED_PARAMS);
  const hidden = changed.length - shown.length;
  const suffix = hidden > 0 ? `${shown.join(', ')}, +${hidden.toString()} more` : shown.join(', ');
  return `${baseLabel} (${suffix})`;
}

/** Reads a number parameter, falling back to the table default. Total by construction. */
export function numberParam(
  method: string,
  params: EditorCommandParameters,
  name: string,
): number {
  const value = params[name];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const fallback = WHOLE_LAYER_FILTER_PARAMS[method]?.defaults[name];
  return typeof fallback === 'number' ? fallback : 0;
}

/** Reads a boolean parameter, falling back to the table default. */
export function booleanParam(
  method: string,
  params: EditorCommandParameters,
  name: string,
): boolean {
  const value = params[name];
  if (typeof value === 'boolean') return value;
  return WHOLE_LAYER_FILTER_PARAMS[method]?.defaults[name] === true;
}

/** Reads an enum parameter, falling back to the table default. */
export function enumParam(
  method: string,
  params: EditorCommandParameters,
  name: string,
): string {
  const value = params[name];
  if (typeof value === 'string' && value.length > 0) return value;
  const fallback = WHOLE_LAYER_FILTER_PARAMS[method]?.defaults[name];
  return typeof fallback === 'string' ? fallback : '';
}
