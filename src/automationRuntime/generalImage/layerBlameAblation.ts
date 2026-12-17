// Measured layer blame for a repeated finding against an adjust layer in a multi-layer program.
//
// The critic names one layer per finding. When a repair of that layer leaves the finding in place and the critic
// blames the same layer again, the defect may come from another layer (live: "make it pop" turned a beige product
// copper; the critic blamed the vibrance layer three times while another layer made the cast). This module renders
// local previews with each adjust layer switched off ($0, preview size, at most `BLAME_ABLATION_MAX_LAYERS`), measures
// the finding's quantity in its box against the source, and names the layer whose removal cuts it most.
import { srgb8ToLab } from '@/lib/marketplace/color';
import type { Doubt, Layer, LayerProgram, NormRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';

/** Most adjust layers switched off per finding, the blamed one included. */
export const BLAME_ABLATION_MAX_LAYERS = 4;
/** A culprit's removal must cut the quantity by this share of the baseline... */
const MIN_CUT_SHARE = 0.25;
/** ...and by at least this many units (Lab chroma-plane units for colour, luminance levels for seams)... */
const MIN_CUT_UNITS = 1;
/** ...and by this factor over the blamed layer's own cut. */
const CULPRIT_OVER_BLAMED = 1.5;

export type BlameQuantity = 'colour-cast' | 'edge-halo';

const COLOUR_WORDS = /\b(?:colou?r\w*|cast|tint\w*|hue\w*|copper\w*|orange\w*|warm\w*|cool\w*|yellow\w*|red(?:dish)?|green\w*|blue\w*|magenta|saturat\w*|oversaturat\w*|white[- ]balance|beige|brown\w*|discolou?r\w*)\b/iu;
const SEAM_WORDS = /\b(?:halos?|seams?|fring\w*|ringing|edge artefacts?|edge artifacts?|outlines?)\b/iu;

/** Which measured quantity stands for the finding, or null when the finding is neither a colour nor a seam defect. */
export function blameQuantityFor(doubt: Doubt): BlameQuantity | null {
  if (doubt.primitive === 'seam' || SEAM_WORDS.test(doubt.note)) return 'edge-halo';
  if ((doubt.primitive === 'edit-effect' || doubt.primitive === 'surface' || doubt.primitive === 'intent') && COLOUR_WORDS.test(doubt.note)) {
    return 'colour-cast';
  }
  return null;
}

function allLayers(program: LayerProgram): readonly Layer[] {
  return [...program.pre, ...program.post];
}

/**
 * True only for the repeated-finding case this module answers: a review finding with an id that already had a repair
 * attempt and is still open, against an adjust layer of a program made only of adjust layers (two or more, no reframe),
 * that reads as a colour or seam defect. Patch layers, removals, reframes and one-layer programs never enter.
 */
export function blameAblationEligible(program: LayerProgram, doubt: Doubt, triedForFinding: ReadonlySet<string>): boolean {
  if (doubt.from !== 'review' || !doubt.findingId || triedForFinding.size === 0) return false;
  if (program.reframe !== null) return false;
  const layers = allLayers(program);
  if (layers.some(layer => layer.kind !== 'adjust')) return false;
  if (layers.length < 2) return false;
  if (!layers.some(layer => layer.id === doubt.layerId)) return false;
  return blameQuantityFor(doubt) !== null;
}

/** The program with one layer and its intent lines removed. */
export function programWithoutLayer(program: LayerProgram, layerId: string): LayerProgram {
  return Object.freeze({
    ...program,
    pre: Object.freeze(program.pre.filter(layer => layer.id !== layerId)),
    post: Object.freeze(program.post.filter(layer => layer.id !== layerId)),
    intent: Object.freeze(program.intent.filter(entry => entry.layerId !== layerId)),
  });
}

function boxPixels(raster: Raster, box: NormRect | null) {
  if (!box) return { x0: 0, y0: 0, x1: raster.width, y1: raster.height };
  const x0 = Math.max(0, Math.floor(box.left / 10000 * raster.width));
  const y0 = Math.max(0, Math.floor(box.top / 10000 * raster.height));
  const x1 = Math.min(raster.width, Math.ceil(box.right / 10000 * raster.width));
  const y1 = Math.min(raster.height, Math.ceil(box.bottom / 10000 * raster.height));
  return { x0, y0, x1, y1 };
}

const luma = (data: Uint8Array | Uint8ClampedArray, i: number) => 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;

/**
 * Mean of the finding's quantity in its box (inside `matte` when given) between the source and a draft:
 * colour cast = Lab a*b* shift (lightness ignored, so contrast and clarity tone changes do not count as a cast);
 * edge halo = |Laplacian(draft) - Laplacian(source)| of luminance. Null when the box holds no pixels.
 */
export function measureBlameQuantity(
  source: Raster, draft: Raster, box: NormRect | null, matte: Uint8Array | null, quantity: BlameQuantity,
): number | null {
  if (source.width !== draft.width || source.height !== draft.height) return null;
  const { width, height } = source;
  const { x0, y0, x1, y1 } = boxPixels(source, box);
  const useMatte = matte && matte.length === width * height && matte.some(Boolean) ? matte : null;
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const at = y * width + x;
      if (useMatte && !useMatte[at]) continue;
      const i = at * 4;
      if (quantity === 'colour-cast') {
        const a = srgb8ToLab(source.data[i]!, source.data[i + 1]!, source.data[i + 2]!);
        const b = srgb8ToLab(draft.data[i]!, draft.data[i + 1]!, draft.data[i + 2]!);
        sum += Math.hypot(b.a - a.a, b.b - a.b);
      } else {
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) continue;
        const lap = (data: Uint8Array | Uint8ClampedArray) => 4 * luma(data, i)
          - luma(data, i - 4) - luma(data, i + 4) - luma(data, i - width * 4) - luma(data, i + width * 4);
        sum += Math.abs(lap(draft.data) - lap(source.data));
      }
      count++;
    }
  }
  return count ? sum / count : null;
}

export interface LayerBlameAblation {
  readonly layerId: string;
  /** The quantity with this layer switched off. */
  readonly value: number;
  /** Baseline minus `value`: how much switching the layer off removes. */
  readonly cut: number;
}

export interface LayerBlameResult {
  readonly quantity: BlameQuantity;
  readonly baseline: number;
  readonly blamedLayerId: string;
  readonly ablations: readonly LayerBlameAblation[];
  /** The layer to repair instead of the blamed one, or null when the measurement keeps the blamed layer. */
  readonly culpritLayerId: string | null;
  readonly renders: number;
  readonly msPerAblation: number;
}

export interface LayerBlameInput {
  readonly program: LayerProgram;
  readonly doubt: Doubt;
  readonly source: Raster;
  /** Product matte on the source grid; the box alone is read when absent. */
  readonly matte?: Uint8Array | null;
  /** Local preview render of a program; null when it cannot be rendered. */
  readonly render: (program: LayerProgram) => Promise<Raster | null>;
  readonly now?: () => number;
}

/**
 * Switches off the blamed layer and up to three other adjust layers in turn and names the layer whose removal cuts
 * the finding's quantity most, when that cut is clear (see the constants) and beats the blamed layer's own cut.
 */
export async function ablateLayerBlame(input: LayerBlameInput): Promise<LayerBlameResult | null> {
  const { program, doubt, source, render } = input;
  const now = input.now ?? (() => performance.now());
  const quantity = blameQuantityFor(doubt);
  if (!quantity) return null;
  const matte = input.matte ?? null;
  const baselineRaster = await render(program);
  if (!baselineRaster) return null;
  const baseline = measureBlameQuantity(source, baselineRaster, doubt.box, matte, quantity);
  if (baseline === null) return null;
  const others = allLayers(program).filter(layer => layer.kind === 'adjust' && layer.id !== doubt.layerId).map(layer => layer.id);
  const candidates = [doubt.layerId, ...others].slice(0, BLAME_ABLATION_MAX_LAYERS);
  const ablations: LayerBlameAblation[] = [];
  const started = now();
  for (const layerId of candidates) {
    const raster = await render(programWithoutLayer(program, layerId));
    const value = raster ? measureBlameQuantity(source, raster, doubt.box, matte, quantity) : null;
    if (value === null) continue;
    ablations.push(Object.freeze({ layerId, value, cut: baseline - value }));
  }
  const msPerAblation = candidates.length ? (now() - started) / candidates.length : 0;
  const blamedCut = ablations.find(entry => entry.layerId === doubt.layerId)?.cut ?? 0;
  const best = ablations.filter(entry => entry.layerId !== doubt.layerId)
    .reduce<LayerBlameAblation | null>((top, entry) => !top || entry.cut > top.cut ? entry : top, null);
  const clear = best !== null && best.cut >= MIN_CUT_UNITS && best.cut >= baseline * MIN_CUT_SHARE
    && best.cut >= Math.max(0, blamedCut) * CULPRIT_OVER_BLAMED && best.cut > blamedCut;
  return Object.freeze({
    quantity, baseline, blamedLayerId: doubt.layerId, ablations: Object.freeze(ablations),
    culpritLayerId: clear ? best.layerId : null, renders: 1 + candidates.length, msPerAblation,
  });
}

/** One journal line for a blame measurement. */
export function describeLayerBlame(result: LayerBlameResult): string {
  const unit = result.quantity === 'colour-cast' ? 'a*b* shift' : 'edge halo';
  const parts = result.ablations.map(entry => `without ${entry.layerId} ${entry.value.toFixed(2)}`).join(', ');
  const verdict = result.culpritLayerId
    ? `repair moves from ${result.blamedLayerId} to ${result.culpritLayerId}`
    : `repair stays on ${result.blamedLayerId}`;
  return `Layer blame (${unit} in the finding's box): all layers ${result.baseline.toFixed(2)}; ${parts}; ${verdict} `
    + `(${result.renders} local renders, ${result.msPerAblation.toFixed(0)} ms per ablation).`;
}
