import { pixelRectToNormRect, type RankCropsHotspot } from './criticCoverageKernel';
import type { NormRect, PixelRect } from './layerProgramTypes';
import type { ProductReviewFact } from './productReviewMeasurements';
import type { RemovalDraftDefectWitness, RemovalDraftHotspot } from './sources/removalFloorTrigger';

/**
 * Verification dossier: the deterministic evidence the engine already measured on a draft (the removal witness and its
 * local hotspots, the product-protection record), condensed into a few review measurement lines and the hotspot boxes
 * that seed the critic's native crops. It is evidence for the critic only: it never adds a doubt, changes a verdict or
 * decides a paid call. Advisory hotspots (seam-local, blur-local, small-object, cast-shadow-far) are labelled as such.
 */

/** The dossier text never exceeds this many characters: 250 tokens even at a digit-heavy 3 characters a token. */
export const VERIFICATION_DOSSIER_MAX_CHARS = 750;
/** Hotspots named in the text; every hotspot still seeds crops (the ranker keeps what fits). */
export const VERIFICATION_DOSSIER_MAX_LISTED_HOTSPOTS = 3;
/** Product-protection concerns named in the text. */
export const VERIFICATION_DOSSIER_MAX_PRODUCT_LINES = 2;

const GRID = 10_000;

export interface DossierRemovalWitness {
  readonly layerId: string;
  /** Measured on the working grid of the reviewed draft (`width` x `height`). */
  readonly witness: RemovalDraftDefectWitness;
}

export interface VerificationDossierInput {
  /** Working grid of the reviewed draft; hotspot and fact boxes are read on it. */
  readonly width: number;
  readonly height: number;
  readonly witnesses: readonly DossierRemovalWitness[];
  readonly productFacts?: readonly ProductReviewFact[];
}

/** A crop seed on the working grid; `layerId` is the layer it was measured for. */
export type DossierHotspot = RankCropsHotspot & Readonly<{ layerId: string; source: RemovalDraftHotspot['kind'] | 'product' }>;

export interface VerificationDossier {
  /** Measurement lines for the review overview, prefixed `[layerId]`; empty when nothing was flagged. */
  readonly lines: readonly string[];
  readonly hotspots: readonly DossierHotspot[];
}

const EMPTY: VerificationDossier = Object.freeze({ lines: Object.freeze([]), hotspots: Object.freeze([]) });

const HEADER = 'Verification dossier (device evidence, not a verdict: confirm each item at 1:1 before reporting it; an advisory hotspot alone is not a defect):';
/** The first line of every non-empty dossier. */
export const VERIFICATION_DOSSIER_HEADER = HEADER;

/** A layer line this dossier writes: a removal witness, a witness hotspot or a product-protection concern. */
const DOSSIER_LAYER_LINE = /^\[([^\]]+)\] (?:Removal witness |Witness hotspot |Product )/u;
/** True for a layer line the dossier writes (removal witness, witness hotspot, product protection); false for the header. */
export const isVerificationDossierLine = (line: string): boolean => DOSSIER_LAYER_LINE.test(line);
/** The layer a dossier layer line names; null for the header and for any line the dossier did not write. */
export const verificationDossierLineLayerId = (line: string): string | null => DOSSIER_LAYER_LINE.exec(line)?.[1] ?? null;

const fixed = (value: number, digits: number) => Number(value.toFixed(digits)).toString();
const pct = (fraction: number) => `${Math.round(fraction * 100)}%`;
const gridBox = (box: NormRect) => `${box.left},${box.top},${box.right},${box.bottom}`;

function normToPixel(box: NormRect, width: number, height: number): PixelRect | null {
  const x0 = Math.max(0, Math.floor(box.left / GRID * width)), y0 = Math.max(0, Math.floor(box.top / GRID * height));
  const x1 = Math.min(width, Math.ceil(box.right / GRID * width)), y1 = Math.min(height, Math.ceil(box.bottom / GRID * height));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/** One line per flagged removal layer: kinds, then seam/halo, then colour/detail fidelity. */
function witnessLine(layerId: string, witness: RemovalDraftDefectWitness): string {
  const s = witness.scores;
  const seam = [`seam step ${fixed(s.seamStep, 1)} vs surround ${fixed(s.surroundStep, 1)}`,
    ...(s.haloFraction > 0 ? [`halo ${pct(s.haloFraction)}`] : []),
    ...(s.chromaHaloFraction > 0 ? [`chroma halo ${pct(s.chromaHaloFraction)}`] : []),
    ...(s.tonalRingFraction > 0 ? [`tonal ring ${pct(s.tonalRingFraction)}`] : [])];
  const detail = [...(s.textureRatio === null ? [] : [`texture ${fixed(s.textureRatio, 2)}x surround`]),
    ...(s.interiorDeparture === null ? [] : [`interior shift ${fixed(s.interiorDeparture, 1)} L*`]),
    ...(s.castShadowFraction > 0 ? [`cast shadow ${pct(s.castShadowFraction)}`] : [])];
  const verdict = witness.defect ? `flagged (${witness.kinds.join(', ')})` : 'not flagged';
  return `[${layerId}] Removal witness ${verdict}; seam/halo: ${seam.join(', ')}${detail.length ? `; colour/detail: ${detail.join(', ')}` : ''}.`;
}

function hotspotLine(layerId: string, spot: RemovalDraftHotspot, width: number, height: number): string {
  return `[${layerId}] Witness hotspot ${spot.kind} at ${gridBox(pixelRectToNormRect(spot.box, width, height))}`
    + ` (score ${fixed(spot.score, 2)} vs ${fixed(spot.threshold, 2)}${spot.advisory ? ', advisory' : ''}).`;
}

/**
 * Builds the dossier for one reviewed draft. Empty (no lines, no hotspots) when no removal witness is flagged or
 * carries a hotspot and no product-protection fact is a concern, so such reviews are unchanged.
 */
export function buildVerificationDossier(input: VerificationDossierInput): VerificationDossier {
  const { width, height } = input;
  if (width < 1 || height < 1) return EMPTY;
  const flagged = input.witnesses.filter(({ witness }) => witness.defect || (witness.localHotspots?.length ?? 0) > 0);
  const concerns = (input.productFacts ?? []).filter(fact => fact.concern);
  if (!flagged.length && !concerns.length) return EMPTY;

  // Deciding hotspots first, then advisory; within each, the witness's own order.
  const spots = flagged.flatMap(({ layerId, witness }) => (witness.localHotspots ?? []).map(spot => ({ layerId, spot })))
    .map((entry, order) => ({ ...entry, order }))
    .sort((a, b) => Number(a.spot.advisory) - Number(b.spot.advisory) || a.order - b.order);
  const hotspots: DossierHotspot[] = spots.map(({ layerId, spot }, order) => Object.freeze({
    box: spot.box, layerId, reason: 'peak-change' as const, score: (spot.advisory ? 1 : 2) - order / 1000, source: spot.kind,
  }));
  for (const fact of concerns) {
    const box = fact.box ? normToPixel(fact.box, width, height) : null;
    if (box) hotspots.push(Object.freeze({ box, layerId: fact.layerId, reason: 'protected-detail' as const, score: 0, source: 'product' as const }));
  }

  // Priority order; lines that would pass the budget are dropped whole, never cut.
  const candidates = [
    ...flagged.map(({ layerId, witness }) => witnessLine(layerId, witness)),
    ...spots.slice(0, VERIFICATION_DOSSIER_MAX_LISTED_HOTSPOTS).map(({ layerId, spot }) => hotspotLine(layerId, spot, width, height)),
    ...concerns.slice(0, VERIFICATION_DOSSIER_MAX_PRODUCT_LINES).map(fact =>
      `[${fact.layerId}] Product ${fact.measurement}: ${fact.note}${fact.box ? ` at ${gridBox(fact.box)}` : ''}`),
  ];
  const lines = [HEADER];
  let used = HEADER.length;
  for (const line of candidates) {
    if (used + 1 + line.length > VERIFICATION_DOSSIER_MAX_CHARS) continue;
    lines.push(line);
    used += 1 + line.length;
  }
  return Object.freeze({ lines: Object.freeze(lines.length > 1 ? lines : []), hotspots: Object.freeze(hotspots) });
}

/** Characters the dossier adds to the review text (lines joined by newlines). */
export const verificationDossierChars = (dossier: VerificationDossier) =>
  dossier.lines.reduce((total, line, index) => total + line.length + (index ? 1 : 0), 0);
