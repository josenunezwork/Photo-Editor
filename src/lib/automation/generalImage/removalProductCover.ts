import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { isMarkOrOverlayNoun, isOverlayNoun } from './markSegmentGrounding';
import { isRemovalRequest } from './removalRequest';
import { isStructuralRemovalFill } from './structuralRemovalFill';
import type { Layer, LayerProgram, MatteExpr, MatteGrid, PartAtlas, PartAtlasPartMeta, PartRef, PixelRect, ResolvedMatte, Source } from './layerProgramTypes';
import type { Size } from '@/lib/marketplace/types';
import { dilateDamageMask } from './damageDetectors';
import { projectWriteScope } from './matteExpr';
import { removedObjectRefs } from './matteWriteScope';
import { outlineReach } from './sceneModelAnalysis';

/**
 * Highest share of a reliable product a local removal may cover solidly when the layer does not name that product as
 * the thing to remove. A local fill rebuilds the matte from what surrounds it, so a solid matte spanning the product
 * paints the backdrop over it: lettering printed across a white product on a white sweep took the lettering's extent
 * as its matte and the whole product came back white.
 *
 * Solid is local density, not area: a product pixel counts when at least `LOCAL_REMOVAL_SOLID_DENSITY` of the square
 * window around it (half-side `LOCAL_REMOVAL_SOLID_RADIUS_SHARE` of the product's shorter side, at least 8 px) is
 * written. Glyph strokes plus a shadow margin stay under that density however dense the lettering (they cover 25-46%
 * of the failed product by area); an extent box, or several line boxes with thin gaps between them, do not. The
 * writes of every checked layer in a section are measured together, so a caption split into per-line layers is
 * refused as a whole.
 */
export const LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE = 0.5;
export const LOCAL_REMOVAL_SOLID_RADIUS_SHARE = 0.05;
export const LOCAL_REMOVAL_SOLID_DENSITY = 0.9;
const MIN_SOLID_RADIUS_PX = 8;
/** A named part lies on a product when at least this share of its pixels is inside the product. */
const NAMED_PART_ON_PRODUCT_SHARE = 0.5;

/**
 * Sources the product-cover check applies to: every local removal (the same set the person check refuses), and a flat
 * colour fill whose layer intent is a removal, since painting the backdrop colour over a caption is a removal too. A
 * flat fill with any other intent (painting a door) may cover most of a product.
 */
export function isProductCoverCheckedSource(source: Source, intent: string | undefined): boolean {
  if ('inpaint' in source) return true;
  if ('op' in source) return source.op === 'remove-mark' || source.op === 'remove-corner-mark';
  if (!('fill' in source)) return false;
  if (source.fill === 'match-ring' || isStructuralRemovalFill(source.fill)) return true;
  return Array.isArray(source.fill) && intent !== undefined && isRemovalRequest(intent);
}

export interface ProductRemovalCover {
  readonly partId: string;
  readonly productPixels: number;
  /** Share of the product the writes cover. */
  readonly share: number;
  /** Share of the product inside densely written windows; the refused quantity. */
  readonly solidShare: number;
  /** Half-side of the density window, in pixels. */
  readonly solidRadiusPx: number;
  /** The checked write that covers most of the product (its index in the measured list). */
  readonly writeIndex: number;
}

/** One local removal's writes, as the runner would make them: its matte in `roi`, cut by `limit` when given. */
export interface CheckedRemovalWrite {
  readonly roi: PixelRect;
  readonly alpha: Uint8Array;
  readonly limit?: Uint8Array;
  readonly where: MatteExpr;
  /** The layer's own stated intent (not the whole request). */
  readonly intent: string | undefined;
}

const REMOVAL_VERB = /^(?:please\s+)?(?:remove|erase|delete|clean(?:\s+up)?|clear(?:\s+away)?|get\s+rid\s+of|take\s+(?:out|away|off)|hide|wipe(?:\s+(?:off|out|away))?|strip|lose|eliminate|cut\s+out|drop)\s+/;
const DETERMINER = /^(?:the|a|an|all|any|this|that|these|those|its|their|every|each|both)\s+/;
/**
 * Where a removal's first noun phrase ends: a conjunction, preposition or relative word, or a participle that places the
 * noun ("text printed over the unit", "logo stamped on the door"). A participle ends it only before a place word: before
 * the noun it is an adjective ("the red stamped logo", "the big overlaid text") and the phrase runs on to the noun.
 */
const PHRASE_END = new RegExp(String.raw`\s+(?:and|or|but|on|of|from|in|over|near|at|with|across|along|above|below|under|to|that|which|behind|beside|so)\b`
  + String.raw`|\s+(?:printed|written|overlaid|overlayed|superimposed|stamped|placed|shown|sitting)`
  + String.raw`(?=\s+(?:on|onto|upon|over|across|along|in|into|inside|at|near|by|with|from|to|above|below|under|beneath|underneath|behind|beside|alongside|around|against|atop|throughout|here|there)\b)`
  + String.raw`|[,.;:!?]`);

/**
 * The head noun of what a layer's intent removes: the last word of its first noun phrase ("Remove the extra mailbox and
 * its logo" is "mailbox", "Remove the dust bin" is "bin", "Remove the red text printed over the unit" is "text", and so is
 * "Remove the red 'Sale' text overlaid on the unit": a planner's wording seen live 2026-12-19).
 */
export function removalTargetHead(intent: string): string {
  return removalTargetPhrase(intent).split(/\s+/).at(-1) ?? '';
}

function removalTargetPhrase(intent: string): string {
  let phrase = intent.trim().toLowerCase().replace(REMOVAL_VERB, '');
  for (let previous = ''; previous !== phrase;) { previous = phrase; phrase = phrase.replace(DETERMINER, ''); }
  return phrase.split(PHRASE_END, 1)[0]!.trim();
}

/** A logo or brand mark (what a scene's corner mark is); "mark" alone counts only when qualified ("corner mark"). */
const LOGO_NOUN = /\b(?:logos?|brand(?:s|ing)?|watermarks?|badges?|emblems?|trademarks?|(?:corner|brand|company|maker'?s)\s+marks?)\b/i;

/**
 * Whether a layer's own intent removes a logo or brand mark (its first noun phrase ends in one), not dust, a scratch or
 * a label that happens to lie on it.
 */
export function intentRemovesLogo(intent: string | undefined): boolean {
  if (!intent) return false;
  const phrase = removalTargetPhrase(intent);
  const match = [...phrase.matchAll(new RegExp(LOGO_NOUN.source, 'gi'))].at(-1);
  return match !== undefined && match.index + match[0].length === phrase.length;
}

/** Whether the person's request asks to remove a logo or brand mark anywhere in it. */
export function requestRemovesLogo(request: string | undefined): boolean {
  return request !== undefined && isRemovalRequest(request) && LOGO_NOUN.test(request);
}

/** Whether a layer's own intent removes lettering or a mark (its head noun), not an object that has one. */
export function intentRemovesMark(intent: string | undefined): boolean {
  if (!intent) return false;
  const head = removalTargetHead(intent);
  return head.length > 0 && isMarkOrOverlayNoun(head);
}

/**
 * Whether a layer's own intent removes lettering or a logo-style overlay: its head noun is an overlay noun (text,
 * letters, words, a caption, a promo, an overlay, a watermark) or a logo noun (a logo, brand or branding, badge, emblem,
 * trademark, or a corner, brand, company or maker's mark). Narrower than `intentRemovesMark`: dust, a scuff, a stain, a scratch, a dent or a label is not lettering.
 */
export function intentRemovesLettering(intent: string | undefined): boolean {
  if (!intent) return false;
  const head = removalTargetHead(intent);
  return head.length > 0 && (isOverlayNoun(head) || LOGO_NOUN.test(head));
}

/** The refs `where` selects as its subject: alone, in a union, or the first term of a minus. */
function subjectRefs(where: MatteExpr): readonly PartRef[] {
  if ('part' in where || 'pick' in where) return [where];
  if ('union' in where) return where.union.flatMap(subjectRefs);
  if ('minus' in where) return subjectRefs(where.minus[0]);
  return [];
}

/** Whether `where` selects the product itself (alone, in a union, or less some detail), not something on it. */
export function namesProductAsRemovalTarget(where: MatteExpr, part: Pick<PartAtlasPartMeta, 'id' | 'pick'>): boolean {
  return subjectRefs(where).some(ref => 'part' in ref ? ref.part === part.id : part.pick !== undefined && ref.pick === part.pick);
}

/**
 * Whether a write is a removal of `product` (or of an object on it) rather than of something printed on it: its
 * `where` names the product, another product part, or an object part (`objectPart`, such as a find query's object)
 * that lies on the product, and its own intent's head noun is not lettering or a mark. A pick of the product standing
 * in for its lettering ("Remove the text", pick 1) does not exempt.
 */
function writeRemovesProduct(
  write: CheckedRemovalWrite, product: PartAtlasPartMeta, productMask: Uint8Array, atlas: PartAtlas, grid: MatteGrid,
  objectPart: ((partId: string) => boolean) | undefined,
): boolean {
  if (intentRemovesMark(write.intent)) return false;
  return subjectRefs(write.where).some(ref => {
    if ('part' in ref ? ref.part === product.id : product.pick !== undefined && ref.pick === product.pick) return true;
    if (!('part' in ref)) return false;
    const meta = atlas.getPartMeta?.(ref);
    if (meta?.kind !== 'product' && !objectPart?.(ref.part)) return false;
    const mask = atlas.getMask(ref, grid);
    if (mask?.length !== productMask.length) return false;
    let pixels = 0, inside = 0;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]! < 128) continue;
      pixels++;
      if (productMask[i]! >= 128) inside++;
    }
    return pixels > 0 && inside >= NAMED_PART_ON_PRODUCT_SHARE * pixels;
  });
}

/**
 * The reliable product the union of `writes` would cover solidly past `LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE`, or null.
 * A write that removes the product itself (`writeRemovesProduct`) is left out of that product's union. Masks are
 * full-frame on `grid` at `size`; a product mask of another length is skipped.
 */
export function measureRemovalProductCover(
  atlas: PartAtlas, grid: MatteGrid, size: Size, writes: readonly CheckedRemovalWrite[],
  objectPart?: (partId: string) => boolean,
): ProductRemovalCover | null {
  const { width, height } = size;
  const framePixels = width * height;
  let worst: ProductRemovalCover | null = null;
  for (const part of atlas.listPartMeta?.() ?? []) {
    if (part.kind !== 'product' || !part.reliable || !atlas.isReliable({ part: part.id })) continue;
    const mask = atlas.getMask({ part: part.id }, grid);
    if (mask?.length !== framePixels) continue;
    let productPixels = 0, left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (mask[y * width + x]! < 128) continue;
      productPixels++;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (!productPixels) continue;
    // The union of the writes that do not remove this product, and each write's own count on it.
    const union = new Uint8Array(framePixels);
    const perWrite = new Array<number>(writes.length).fill(0);
    let any = false;
    writes.forEach((write, index) => {
      const { roi, alpha, limit } = write;
      if (alpha.length !== roi.width * roi.height || writeRemovesProduct(write, part, mask, atlas, grid, objectPart)) return;
      for (let y = 0; y < roi.height; y++) {
        const fy = roi.y + y;
        if (fy < 0 || fy >= height) continue;
        for (let x = 0; x < roi.width; x++) {
          const fx = roi.x + x, i = y * roi.width + x;
          if (fx < 0 || fx >= width || !alpha[i] || (limit && !limit[i])) continue;
          const f = fy * width + fx;
          union[f] = 1;
          any = true;
          if (mask[f]! >= 128) perWrite[index]!++;
        }
      }
    });
    if (!any) continue;
    const radius = Math.max(MIN_SOLID_RADIUS_PX,
      Math.round(LOCAL_REMOVAL_SOLID_RADIUS_SHARE * Math.min(right - left + 1, bottom - top + 1)));
    // Integral image of the union: the written share of the window around each product pixel.
    const stride = width + 1;
    const integral = new Uint32Array(stride * (height + 1));
    for (let y = 0; y < height; y++) {
      let row = 0;
      for (let x = 0; x < width; x++) {
        row += union[y * width + x]!;
        integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + row;
      }
    }
    let coveredPixels = 0, solidPixels = 0;
    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - radius), y1 = Math.min(height, y + radius + 1);
      for (let x = 0; x < width; x++) {
        const f = y * width + x;
        if (mask[f]! < 128) continue;
        if (union[f]) coveredPixels++;
        const x0 = Math.max(0, x - radius), x1 = Math.min(width, x + radius + 1);
        const written = integral[y1 * stride + x1]! - integral[y0 * stride + x1]! - integral[y1 * stride + x0]! + integral[y0 * stride + x0]!;
        if (written >= LOCAL_REMOVAL_SOLID_DENSITY * (x1 - x0) * (y1 - y0)) solidPixels++;
      }
    }
    const solidShare = solidPixels / productPixels;
    if (solidShare > LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE && (!worst || solidShare > worst.solidShare)) {
      const writeIndex = perWrite.reduce((best, count, index) => count > perWrite[best]! ? index : best, 0);
      worst = { partId: part.id, productPixels, share: coveredPixels / productPixels, solidShare, solidRadiusPx: radius, writeIndex };
    }
  }
  return worst;
}

/** `measureRemovalProductCover` for one write (a competing candidate). */
export function localRemovalProductCover(
  atlas: PartAtlas, grid: MatteGrid, size: Size, matte: Pick<ResolvedMatte, 'roi' | 'alpha'>,
  where: MatteExpr, intent: string | undefined, limit?: Uint8Array, objectPart?: (partId: string) => boolean,
): ProductRemovalCover | null {
  return measureRemovalProductCover(atlas, grid, size, [{ roi: matte.roi, alpha: matte.alpha, limit, where, intent }], objectPart);
}

/** Highest share of a found product, away from the object taken out, that a plain fill may paint over in place of an inpaint. */
const PLAIN_FILL_MAX_PRODUCT_CUT = 0.1;

/**
 * Whether a plain fill of `matte` would cut into a found product away from the object that `target` takes out. The
 * finder's own pixels of the object, and a rim round them as wide as its outline can be off, count as the object. Both
 * are taken on the atlas's working grid, where the masks lie, and carried onto the stage's own size.
 */
function plainFillCutsProduct(target: MatteExpr, atlas: PartAtlas, size: Size, { roi, alpha }: Pick<ResolvedMatte, 'roi' | 'alpha'>): boolean {
  const { width, height } = size, working = atlas.workingSize;
  const onStage = (mask: Uint8Array) => projectWriteScope(mask, working, size, { x: 0, y: 0, width, height });
  const object = new Uint8Array(working.width * working.height);
  for (const ref of removedObjectRefs(target, atlas)) atlas.getFoundMask?.(ref)?.forEach((value, i) => { if (value >= 128) object[i] = 1; });
  const near = onStage(dilateDamageMask(object, working.width, working.height, outlineReach(working) + 1));
  return (atlas.listPartMeta?.() ?? []).some(part => {
    const product = part.kind === 'product' && atlas.isReliable({ part: part.id }) ? atlas.getMask({ part: part.id }, 'working') : null;
    if (!product) return false;
    let kept = 0, cut = 0;
    onStage(product).forEach((value, i) => {
      if (value < 128 || near[i]) return;
      kept++;
      const x = i % width - roi.x, y = Math.floor(i / width) - roi.y;
      if (x >= 0 && y >= 0 && x < roi.width && y < roi.height && alpha[y * roi.width + x]) cut++;
    });
    return cut > kept * PLAIN_FILL_MAX_PRODUCT_CUT;
  });
}

/**
 * Whether a plain fill of a layer's whole target may stand in for a fill that continues its surroundings: it covers no
 * product past the solid limit and, where that fill could still write an edge of `edgeOf`, cuts into no product beside it.
 */
export function plainFillMayReplace(
  program: LayerProgram, layer: Layer, atlas: PartAtlas, on: Readonly<{ size: Size; grid: MatteGrid }>, matte: ResolvedMatte, edgeOf?: MatteExpr,
): boolean {
  return !(edgeOf && plainFillCutsProduct(edgeOf, atlas, on.size, matte)) && !localRemovalProductCover(atlas, on.grid, on.size, matte, layer.where, program.intent.find(entry => entry.layerId === layer.id)?.say);
}

/** Refusal text: the fixed copy (which `failureBrief.ts` classifies by prefix) followed by the measured share. */
export function localProductRemovalRefusal(cover: Pick<ProductRemovalCover, 'share' | 'solidShare'>): string {
  const percent = (value: number) => Math.round(value * 100);
  return `${COPY.localProductRemovalRefused} It covered ${percent(cover.share)}% of the product, ${percent(cover.solidShare)}% `
    + `as one solid area; at most ${percent(LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE)}% may be solid. ${COPY.overlayStrokesRoute}`;
}

export function isLocalProductRemovalRefusal(reason: string | undefined): boolean {
  return reason?.startsWith(COPY.localProductRemovalRefused) === true;
}
