import { isFrameExtensionMatte } from './frameExtensionMatte';
import { colourMatchScore } from './groundingConfirmation';
import { partitionLayerUnconfirmedQueries } from './layerProgramGrounding';
import { collectMatteRefs } from './matteExpr';
import { isRemovalRequest } from './removalRequest';
import { intentRemovesLettering } from './removalProductCover';
import { extractChromaStrokeMask, inferRequestedTextBadgeColour, overlayStrokeFootprint } from './overlayStrokeFootprint';
import type { TextBadgeColour } from './overlayStrokeFootprint';
import type { LayerProgram, MatteExpr, PartAtlas, PartId, PartRef, Raster } from './layerProgramTypes';
import type { SceneModel } from './sceneModelTypes';
import type { PaidMarkEligibilityReason, PaidMarkPixelReason } from './types';

const MARK_NOUN = /\b(?:marks?|texts?|words?|letters?|lettering|overlays?|logos?|stamps?|watermarks?|captions?|badges?|stickers?)\b/iu;
const PERSON_NOUN = /\b(?:persons?|people|faces?|hands?|bod(?:y|ies)|workers?)\b/iu;
export const W1_MAX_HOST_PAINT_FRACTION = 0.03;
export const W1_MIN_FOOTPRINT_PRECISION = 0.90;
export const W1_MIN_CORE_SUPPORT_RATIO = 0.05;
export const W1_MAX_PRODUCT_COVERAGE = 0.45;

export type PaidMarkPeopleProbe = (masks: readonly Uint8Array[], signal: AbortSignal) => Promise<boolean>;
export interface PaidMarkEligibilityInput {
  readonly program: LayerProgram;
  readonly candidateLayerIds: readonly string[];
  readonly unconfirmedQueryIds: readonly PartId[];
  readonly goalForLayer: (id: string) => string | undefined;
  readonly workingSource: Raster;
  readonly atlas: PartAtlas;
  readonly sceneModel?: SceneModel | null;
  readonly clearsPeople?: PaidMarkPeopleProbe | null;
  readonly signal: AbortSignal;
}
export interface PaidMarkEligibilityReport {
  readonly reason: PaidMarkEligibilityReason;
  readonly positiveLeaves: number;
  readonly confirmedLeaves: number;
  readonly witnesses: Readonly<Record<string, Readonly<Record<string, number>>>>;
}
interface ChromaWitness {
  readonly chroma: Uint8Array;
  readonly footprint: Uint8Array;
  readonly core: Uint8Array;
  readonly labels: Int32Array;
  readonly sizes: readonly number[];
}
// Source rasters are immutable during a flow; retries share only the colour witness, never eligibility or people clearance.
const witnesses = new WeakMap<Uint8Array, Map<TextBadgeColour, ChromaWitness | null>>();
function chromaWitness(source: Raster, colour: TextBadgeColour): ChromaWitness | null {
  let cache = witnesses.get(source.data);
  if (!cache) { cache = new Map(); witnesses.set(source.data, cache); }
  if (cache.has(colour)) return cache.get(colour)!;
  const { data, width, height } = source;
  const chroma = extractChromaStrokeMask(data, width, height, colour);
  const footprint = chroma && overlayStrokeFootprint(data, width, height, colour);
  if (!chroma || !footprint) { cache.set(colour, null); return null; }
  const labels = new Int32Array(width * height);
  const queue = new Int32Array(labels.length);
  const sizes = [0];
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] || chroma.alpha[i]! < 128) continue;
    const id = sizes.length;
    let head = 0, tail = 1;
    queue[0] = i; labels[i] = id;
    while (head < tail) {
      const p = queue[head++]!, x = p % width, y = Math.floor(p / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy, next = yy * width + xx;
        if (xx < 0 || yy < 0 || xx >= width || yy >= height || labels[next] || chroma.alpha[next]! < 128) continue;
        labels[next] = id; queue[tail++] = next;
      }
    }
    sizes.push(tail);
  }
  const result = { chroma: chroma.alpha, footprint: footprint.alpha, core: footprint.core, labels, sizes };
  cache.set(colour, result);
  return result;
}
function positiveLeaves(expr: MatteExpr, leaves: PartRef[]): boolean {
  if ('part' in expr || 'pick' in expr) { leaves.push(expr); return true; }
  if ('minus' in expr) return positiveLeaves(expr.minus[0], leaves);
  const children = 'union' in expr ? expr.union : 'intersect' in expr ? expr.intersect : null;
  return !!children?.length && children.every(child => positiveLeaves(child, leaves));
}
function markRemoval(goal: string): boolean {
  return goal.split(/[.!?;]+/u).some(sentence => {
    const clause = sentence.split(/\b(?:keep(?:ing)?|leav(?:e|ing)|preserv(?:e|ing)|protect(?:ing)?|retain(?:ing)?|without|except|but\s+not)\b/iu)[0]!;
    return isRemovalRequest(clause) && MARK_NOUN.test(clause);
  });
}
function confirmChroma(mask: Uint8Array, product: Uint8Array, source: Raster, witness: ChromaWitness, colour: TextBadgeColour, metrics: Record<string, number>): PaidMarkPixelReason | null {
  let productPixels = 0, outside = 0, outsideColour = 0, chromaOnProduct = 0;
  let pixels = 0, onProduct = 0, inFootprint = 0, core = 0, chroma = 0;
  const touched = new Map<number, number>();
  const rgb: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < mask.length; i++) {
    if (product[i]! >= 128) {
      productPixels++;
      if (witness.chroma[i]! >= 128) chromaOnProduct++;
      if (witness.footprint[i] === 0) {
        outside++;
        rgb[0] = source.data[i * 4]!; rgb[1] = source.data[i * 4 + 1]!; rgb[2] = source.data[i * 4 + 2]!;
        if (colourMatchScore(colour, null, rgb) >= 0.6) outsideColour++;
      }
    }
    if (mask[i]! < 128) continue;
    pixels++;
    if (product[i]! >= 128) onProduct++;
    if (witness.footprint[i]! > 0) inFootprint++;
    if (witness.core[i]! >= 128) core++;
    if (witness.chroma[i]! >= 128) chroma++;
    const label = witness.labels[i]!;
    if (label) touched.set(label, (touched.get(label) ?? 0) + 1);
  }
  Object.assign(metrics, { productPixels, pixels, outsideFootprintPixels: outside, outsideMatchingColour: outsideColour,
    chromaOnProduct, footprintPrecision: pixels ? inFootprint / pixels : 0, coreSupport: pixels ? core / pixels : 0,
    chromaHits: chroma, productCoverage: productPixels ? onProduct / productPixels : 0,
    touchedComponents: touched.size, cutComponents: [...touched].filter(([label, count]) => count !== witness.sizes[label]).length });
  if (!productPixels || !pixels) return 'empty-mask';
  if (!outside || outside / productPixels < 0.15 || outsideColour / outside >= W1_MAX_HOST_PAINT_FRACTION
    || chromaOnProduct / productPixels > 0.45) return 'host-paint';
  if (inFootprint / pixels < W1_MIN_FOOTPRINT_PRECISION) return 'footprint-precision';
  if (chroma < (mask.length >= 40_000 ? 12 : 4) || core / pixels < W1_MIN_CORE_SUPPORT_RATIO) return 'core-support';
  if (!touched.size || [...touched].some(([label, count]) => count !== witness.sizes[label])) return 'cut-component';
  if (onProduct / productPixels > W1_MAX_PRODUCT_COVERAGE) return 'product-coverage';
  return null;
}

/** Reports the same pixel witness used for eligibility, independently of request and people admission. */
export function evaluateMarkPixelWitness(mask: Uint8Array, product: Uint8Array, source: Raster, colour: TextBadgeColour): { reason: PaidMarkPixelReason | null; metrics: Record<string, number> } {
  const metrics: Record<string, number> = {};
  const total = source.width * source.height;
  if (mask.length !== total || product.length !== total) return { reason: 'missing-mask', metrics };
  const witness = chromaWitness(source, colour);
  return { reason: witness ? confirmChroma(mask, product, source, witness, colour, metrics) : 'no-chroma-witness', metrics };
}

/** Adds paid eligibility without promoting the grounding evidence used by the critic or saved recipes. */
export async function evaluatePaidEligibleMarks(input: PaidMarkEligibilityInput) {
  const { program, atlas, workingSource, sceneModel, signal } = input;
  const eligibleLayerIds = new Set<string>();
  /** Layers whose every find leaf is lettering by the pixel witness but covers too much of the product to be eligible. */
  const letteringOverProductLayerIds = new Set<string>();
  const reports = new Map<string, PaidMarkEligibilityReport>();
  const total = workingSource.width * workingSource.height;
  const productPart = sceneModel?.getPart('product');
  const productId = productPart && !productPart.unreliable ? productPart.name
    : atlas.listPartMeta?.().find(part => part.kind === 'product' && part.reliable)?.id;
  const product = productId && atlas.isReliable({ part: productId }) ? atlas.getMask({ part: productId }, 'working') : null;
  for (const id of new Set(input.candidateLayerIds)) {
    signal.throwIfAborted();
    const layer = [...program.pre, ...program.post].find(item => item.id === id);
    const leaves: PartRef[] = [];
    let confirmedLeaves = 0;
    const witnesses: Record<string, Readonly<Record<string, number>>> = {};
    const record = (reason: PaidMarkEligibilityReason) => reports.set(id, { reason, positiveLeaves: leaves.length, confirmedLeaves, witnesses });
    if (!layer || layer.kind !== 'patch' || isFrameExtensionMatte(layer.where)) { record('unsupported-layer'); continue; }
    const goal = input.goalForLayer(id) ?? '';
    const intents = program.intent.filter(item => item.layerId === id).map(item => item.say);
    const referenced = new Set([...collectMatteRefs(layer.where), ...(layer.protect ? collectMatteRefs(layer.protect) : [])]
      .flatMap(ref => 'part' in ref ? [ref.part] : []));
    const nouns = program.queries.filter(q => referenced.has(q.id)).flatMap(q => q.query.kind === 'find' ? [q.query.noun] : []);
    if ([goal, ...intents, ...nouns].some(text => PERSON_NOUN.test(text))) { record('person-request'); continue; }
    if (!markRemoval(goal)) { record('not-mark-removal'); continue; }
    const partition = partitionLayerUnconfirmedQueries(layer, input.unconfirmedQueryIds);
    if (partition.protectOnlyQueryIds.some(queryId => {
      const query = program.queries.find(q => q.id === queryId)?.query;
      return !query || query.kind === 'auto-people' || query.kind === 'find' && PERSON_NOUN.test(query.noun);
    })) { record('person-protection'); continue; }
    if (!positiveLeaves(layer.where, leaves) || partition.whereQueryIds.some(queryId => !leaves.some(ref => 'part' in ref && ref.part === queryId))) {
      record('unsupported-where'); continue;
    }
    if (!product || product.length !== total) { record('missing-product'); continue; }
    const masks: Uint8Array[] = [];
    let reason: PaidMarkEligibilityReason | null = null;
    // A find leaf that passes every pixel-witness check but product coverage (the last check) is lettering grounded on
    // the product. It stays ineligible here; the remaining leaves are still checked so the layer can be reported in
    // `letteringOverProductLayerIds`, and the report keeps the first failing reason, as before.
    let overProduct = false;
    for (const leaf of leaves) {
      const mask = atlas.getMask(leaf, 'working');
      if (!atlas.isReliable(leaf) || !mask || mask.length !== total || !mask.some(value => value >= 128)) { reason = 'missing-mask'; break; }
      if ('pick' in leaf) {
        const part = sceneModel?.getPartByPick(leaf.pick);
        if (!part || part.unreliable || part.provenance !== 'tier0-margin-mark' || !productPart || productPart.unreliable) {
          reason = 'not-margin-mark'; break;
        }
        const a = part.bounds.working, b = productPart.bounds.working;
        if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
          reason = 'margin-on-product'; break;
        }
      } else {
        const query = program.queries.find(q => q.id === leaf.part)?.query;
        if (query?.kind !== 'find') { reason = 'not-find'; break; }
        const text = { isText: true, isBadge: true };
        const nounColour = inferRequestedTextBadgeColour([query.noun], text);
        const goalColour = inferRequestedTextBadgeColour([goal], text);
        const colour = nounColour ?? inferRequestedTextBadgeColour([...intents, goal], text);
        if (!colour || nounColour && goalColour && nounColour !== goalColour) { reason = 'no-requested-colour'; break; }
        const result = evaluateMarkPixelWitness(mask, product, workingSource, colour);
        if (!overProduct) witnesses[leaf.part] = result.metrics;
        if (result.reason === 'product-coverage') {
          overProduct = true;
          masks.push(mask);
          continue;
        }
        reason = result.reason;
        if (reason) break;
      }
      if (!overProduct) confirmedLeaves++;
      masks.push(mask);
    }
    if (reason) { record(overProduct ? 'product-coverage' : reason); continue; }
    if (overProduct) {
      record('product-coverage');
      // The people probe runs only for a request that removes lettering: the only layers the product-cover edit reads.
      const lettering = [goal, ...intents].some(intentRemovesLettering);
      if (lettering && input.clearsPeople && await input.clearsPeople(masks, signal)) letteringOverProductLayerIds.add(id);
      signal.throwIfAborted();
      continue;
    }
    if (!input.clearsPeople || !await input.clearsPeople(masks, signal)) { record('people-unconfirmed'); continue; }
    signal.throwIfAborted();
    eligibleLayerIds.add(id);
    record('eligible');
  }
  return { eligibleLayerIds, reports, letteringOverProductLayerIds };
}

export async function findPaidEligibleConfirmedLayerIds(input: PaidMarkEligibilityInput): Promise<ReadonlySet<string>> {
  return (await evaluatePaidEligibleMarks(input)).eligibleLayerIds;
}
