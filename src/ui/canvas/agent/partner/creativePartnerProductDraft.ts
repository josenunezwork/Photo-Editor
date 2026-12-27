import { scaleAdjustmentEffectsForPreview } from '@/engine/askDraftPreview';
import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import {
  isSizedProductFrameV1, PRODUCT_FRAME_MAX_ENLARGEMENT_V1, type SizedProductFrameV1,
} from '@/lib/automation/agent/creativePartner/productFramingIntent';
import { findSubjectBackdropV1, sizedProductFrameOnWhiteV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { DEFAULT_SHADOW_SOFTNESS_V1, isContactShadowV1, type ContactShadowV1 } from '@/lib/automation/agent/creativePartner/regions/contactShadowIntent';
import { creativeAssignmentHistoryLabelV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { planLayout } from '@/lib/marketplace/layout';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { decontaminateSubjectForeground, upsampleAlpha8Bilinear, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore } from '@/state/editorStore';
import { fullSizeSubjectAlphaV1, type SubjectFrameRenderContextV1 } from '@/ui/canvas/agent/creativePartnerGeometryAndDenoise';
import { PRODUCT_DRAFT_COPY } from './creativePartnerSubjectBackgroundCopy';
import type { CreativePartnerKeepGuardV1 } from '@/ui/canvas/agent/creativePartnerKeepGuard';

const PREVIEW_EDGE = 896;
const WHITE = [255, 255, 255] as const;
type Matte = NonNullable<Awaited<ReturnType<SubjectFrameRenderContextV1['getWorking']>>>;
type Size = Readonly<{ width: number; height: number }>;
type PixelsAndMatte = ReadbackPixels & Readonly<{ alpha: Uint8Array }>;
type Bounds = NonNullable<ReturnType<typeof wholeProductBounds>>;
type ProductSource = Readonly<{
  renderer: Compositor;
  sourceLayerId: string;
  preview: PixelsAndMatte;
  sourceAlphaCutout: boolean;
  backdrop: readonly [number, number, number];
  productWindow: Bounds;
  sweep: ReturnType<typeof estimateStudioSweepField>;
}>;
type Frame = Extract<CreativeAssignmentOperationValueV1, { kind: 'frame-subject' }>;
type ProductEdits = Readonly<{ frame?: Frame; shadow?: ContactShadowV1; backdrop?: readonly [number, number, number]; transparent?: boolean }>;
type ProductResource = Readonly<{ layer: Layer; pixels: Uint8Array }>;
export type ProductDraftRefusal = 'noSubject' | 'enlargement' | 'noFloor' | 'layered';

export function shopEditsInGraphV1(graph: CreativeAssignmentGraphV1): ProductEdits | null {
  const frame = graph.operations.find(op => op.kind === 'frame-subject');
  const shadow = graph.operations.find(op => op.kind === 'floor-shadow');
  if (!isSizedProductFrameV1(frame) && !isContactShadowV1(shadow)) return null;
  const fill = findSubjectBackdropV1(graph);
  const onWhite = isSizedProductFrameV1(frame) && sizedProductFrameOnWhiteV1(graph);
  const transparent = !onWhite && fill?.transparentPermille === 1000;
  const backdrop = onWhite ? WHITE : fill && !transparent ? [fill.redByte, fill.greenByte, fill.blueByte] as const : undefined;
  return { frame, shadow: shadow ? { ...shadow, softnessPermille: shadow.softnessPermille ?? DEFAULT_SHADOW_SOFTNESS_V1 } : undefined, backdrop, transparent };
}

type InterpretedStep = ReturnType<typeof interpretCreativeAssignmentLocallyV1>;
/** `whiteAskedLast` is set by a route that reads one message in several steps; see {@link whiteAskedLastV1}. */
export type InterpretedMessageV1 = InterpretedStep & Readonly<{ whiteAskedLast?: boolean | null }>;

/**
 * Whether the background one step asks for is the white of a sized product frame (true), another one (false), or none
 * (null). Read it step by step in the order said: over a whole message the clause ids do not hold that order, because a
 * second background or frame takes the id and place of the first.
 */
export function whiteAskedLastV1(step: InterpretedMessageV1): boolean | null {
  if (step.code !== 'interpreted') return null;
  if (step.whiteAskedLast !== undefined) return step.whiteAskedLast;
  const clauses = new Map(step.brief.clauses.map(clause => [clause.clauseId, clause]));
  let last: boolean | null = null;
  for (const id of step.submittedClauseIds) {
    const clause = clauses.get(id);
    if (clause?.support !== 'executable') continue;
    if (clause.operation?.kind === 'color-fill' && clause.scope.kind === 'region') last = false;
    else if (isSizedProductFrameV1(clause.operation) && /\bwhite\b/iu.test(clause.wording)) last = true;
  }
  return last;
}

/**
 * “Centre it on pure white at 1000 × 1000” after the background was removed or given a color: only when a sized frame
 * stays in the planned graph and its white is the background asked for last does the backdrop fill become white, so
 * reply, draft and Keep read that one decision. When the framing step is left out, nothing changes.
 */
export function productOnAskedWhiteV1(interpreted: InterpretedStep, whiteAskedLast: boolean | null): InterpretedStep {
  if (interpreted.code !== 'interpreted' || !whiteAskedLast) return interpreted;
  const frame = interpreted.graph.operations.find(op => op.kind === 'frame-subject');
  const fill = isSizedProductFrameV1(frame) ? findSubjectBackdropV1(interpreted.graph) : null;
  if (!fill) return interpreted;
  const white = { redByte: 255, greenByte: 255, blueByte: 255, transparentPermille: 0 };
  return {
    ...interpreted,
    graph: { ...interpreted.graph, operations: interpreted.graph.operations.map(operation => operation.instanceId === fill.instanceId ? { ...operation, ...white } : operation) },
    brief: {
      ...interpreted.brief,
      clauses: interpreted.brief.clauses.map(clause => clause.operation?.kind === 'color-fill' && clause.scope.kind === 'region'
        && clause.scope.regionId === fill.scope.regionId ? { ...clause, operation: { ...clause.operation, ...white } } : clause),
    },
  };
}

export function documentIsFlatProductRasterV1(document: Document): boolean {
  return productRaster(document) !== null;
}

function productRaster(document: Document): Layer | null {
  const layer = document.layers[0];
  return document.layers.length === 1 && layer?.type === 'raster' && layer.visible && !layer.locked && !layer.hasMask
    && layer.blendMode === 'normal' && layer.opacity === 1 && layer.rotation === 0 && !layer.quad
    && layer.offset.x === 0 && layer.offset.y === 0 && layer.size.w === document.width && layer.size.h === document.height
    && layer.sourceSize.w === document.width && layer.sourceSize.h === document.height ? layer : null;
}

// The same matte stays live for steering. Cache its unedited raster sample and backdrop analysis
// so another margin or opacity does not read the GPU or estimate the background again.
const previewSources = new WeakMap<Uint8Array, ProductSource>();

/**
 * A clean matte can still contain printed captions beside the product. The connected core
 * identifies the product window; a second comparable object leaves the choice to the person.
 */
function primaryProductWindow({ alpha, width, height }: PixelsAndMatte): Bounds | null {
  const core = Uint8Array.from(alpha, coverage => Number(coverage >= 128));
  const { components } = labelComponents(core, width, height, 8);
  const primary = components.reduce<(typeof components)[number] | null>(
    (largest, component) => !largest || component.pixels > largest.pixels ? component : largest, null,
  );
  if (!primary) return null;
  const p = primary.box;
  const gap = Math.max(3, Math.round(Math.min(p.width, p.height) * 0.04));
  let left = p.x, top = p.y, right = p.x + p.width, bottom = p.y + p.height;
  let detached = false;
  for (const component of components) {
    if (component === primary) continue;
    const box = component.box;
    const nearby = box.x + box.width >= p.x - gap && box.x <= p.x + p.width + gap
      && box.y + box.height >= p.y - gap && box.y <= p.y + p.height + gap;
    if (nearby) {
      left = Math.min(left, box.x);
      top = Math.min(top, box.y);
      right = Math.max(right, box.x + box.width);
      bottom = Math.max(bottom, box.y + box.height);
    } else {
      if (component.pixels >= primary.pixels * 0.35) return null;
      detached = true;
    }
  }
  if (!detached) return { x: 0, y: 0, width, height };
  // Keep the full-resolution feather and thin nearby details from the existing cutout.
  const x = Math.max(0, left - gap);
  const y = Math.max(0, top - gap);
  return { x, y, width: Math.min(width, right + gap) - x, height: Math.min(height, bottom + gap) - y };
}

function alphaInProductWindow(pixels: PixelsAndMatte, source: ProductSource): Uint8Array {
  const window = source.productWindow;
  const sx = pixels.width / source.preview.width, sy = pixels.height / source.preview.height;
  const left = Math.floor(window.x * sx), top = Math.floor(window.y * sy);
  const right = Math.min(pixels.width, Math.ceil((window.x + window.width) * sx));
  const bottom = Math.min(pixels.height, Math.ceil((window.y + window.height) * sy));
  if (left === 0 && top === 0 && right === pixels.width && bottom === pixels.height) return pixels.alpha;
  const alpha = new Uint8Array(pixels.alpha.length);
  for (let y = top; y < bottom; y++) {
    const start = y * pixels.width + left;
    alpha.set(pixels.alpha.subarray(start, y * pixels.width + right), start);
  }
  return alpha;
}

async function readProductSource(document: Document, renderer: Compositor, matte: Matte, signal: AbortSignal): Promise<ProductSource | null> {
  if (signal.aborted) return null;
  const base = productRaster(document);
  if (!base) return null;
  const cached = previewSources.get(matte.alpha);
  if (cached?.renderer === renderer && cached.sourceLayerId === base.id) return cached;
  const raster = { ...document, selection: null, layers: [{ ...base, effects: [] }] };
  const sample = await renderer.captureCompositeSampleAsync(raster, PREVIEW_EDGE, signal);
  if (!sample || signal.aborted || sample.data.length !== sample.width * sample.height * 4) return null;
  const sourceAlphaCutout = matte.sourceAlphaCutout === true;
  const border = sourceAlphaCutout ? null : cutoutBorderStatistics(sample);
  const sweep = sourceAlphaCutout || border ? null : estimateStudioSweepField(sample);
  const estimated = border?.mean ?? sweep?.borderRgb;
  if (!sourceAlphaCutout && !estimated) return null;
  const backdrop = estimated ? [Math.round(estimated[0]!), Math.round(estimated[1]!), Math.round(estimated[2]!)] as const : WHITE;
  const alpha = matte.width === sample.width && matte.height === sample.height
    ? matte.alpha : upsampleAlpha8Bilinear(matte.alpha, matte.width, matte.height, sample.width, sample.height);
  const preview = { ...sample, alpha };
  const productWindow = primaryProductWindow(preview);
  if (!productWindow) return null;
  const result = { renderer, sourceLayerId: base.id, preview, sourceAlphaCutout, backdrop, sweep, productWindow };
  previewSources.set(matte.alpha, result);
  return result;
}

function frameLayout(bounds: Bounds, size: Size, canvas: Size, frame: Frame) {
  const targetFill = 1 - 2 * frame.marginPermille / 1000;
  return planLayout(bounds, size, {
    exportCanvas: canvas,
    fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: targetFill },
  });
}

function productFits(bounds: Bounds, pixels: Size, document: Size, frame: SizedProductFrameV1): boolean {
  const nativeWidth = bounds.width * document.width / pixels.width;
  const nativeHeight = bounds.height * document.height / pixels.height;
  return (1 - 2 * frame.marginPermille / 1000) * frame.squarePixels / Math.max(nativeWidth, nativeHeight)
    <= PRODUCT_FRAME_MAX_ENLARGEMENT_V1;
}

function hasRoomBelow(bounds: Bounds, height: number): boolean {
  return height - (bounds.y + bounds.height) >= Math.max(1, Math.round(bounds.height * 0.006));
}

/** Whether a single-subject working cutout has one primary product with room beneath it for a contact shadow. */
export function canShadowProductCutout(cutout: Readonly<{ width: number; height: number; alpha: Uint8Array }>): boolean {
  if (cutout.width < 1 || cutout.height < 1 || cutout.alpha.length !== cutout.width * cutout.height) return false;
  const window = primaryProductWindow({ width: cutout.width, height: cutout.height, data: new Uint8Array(0), alpha: cutout.alpha });
  if (!window) return false;
  const masked = window.x === 0 && window.y === 0 && window.width === cutout.width && window.height === cutout.height
    ? cutout.alpha
    : (() => {
      const next = new Uint8Array(cutout.alpha.length);
      for (let y = window.y; y < window.y + window.height; y += 1) {
        const start = y * cutout.width + window.x;
        next.set(cutout.alpha.subarray(start, start + window.width), start);
      }
      return next;
    })();
  const bounds = wholeProductBounds(masked, cutout);
  return bounds !== null && hasRoomBelow(bounds, cutout.height);
}

export async function checkCreativePartnerProductDraftV1(input: Readonly<{
  document: Document;
  renderer: Compositor;
  context: SubjectFrameRenderContextV1;
  edits: ProductEdits;
  signal: AbortSignal;
}>): Promise<ProductDraftRefusal | null> {
  const { document, renderer, context, edits, signal } = input;
  if (!productRaster(document)) return 'layered';
  const matte = await context.getWorking(signal);
  const source = matte && await readProductSource(document, renderer, matte, signal);
  const bounds = source && wholeProductBounds(alphaInProductWindow(source.preview, source), source.preview);
  if (!bounds || !source) return 'noSubject';
  if (isSizedProductFrameV1(edits.frame) && !productFits(bounds, source.preview, document, edits.frame)) return 'enlargement';
  if (edits.shadow && !edits.frame && !hasRoomBelow(bounds, source.preview.height)) return 'noFloor';
  return null;
}

/**
 * Draw a short, soft band at the contact line suggested by the bottom of the matte. Its black
 * RGB and independent coverage let WebGL blend the darkening in linear light. A source with an
 * opaque background needs the band on top, so every covered subject pixel is excluded explicitly.
 */
function shadowPixels(pixels: PixelsAndMatte, bounds: Bounds, shadow: ContactShadowV1): Readonly<{
  x: number; y: number; width: number; height: number; data: Uint8Array;
}> | null {
  const bottom = bounds.y + bounds.height - 1;
  const band = Math.max(2, Math.round(bounds.height * 0.046));
  const contact = new Float32Array(bounds.width).fill(-1);
  let first = -1, last = -1;
  let minY = pixels.height, maxY = -1;
  for (let column = 0; column < bounds.width; column++) {
    const x = bounds.x + column;
    for (let y = bottom; y >= Math.max(bounds.y, bottom - band); y--) {
      if (pixels.alpha[y * pixels.width + x]! < 128) continue;
      contact[column] = y;
      if (first < 0) first = column;
      last = column;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      break;
    }
  }
  if (first < 0) return null;

  // Follow the base in perspective. Between feet, interpolate its ground line so the
  // fade has no steps at narrow gaps in the silhouette.
  for (let left = first; left < last;) {
    let right = left + 1;
    while (contact[right]! < 0) right++;
    for (let column = left + 1; column < right; column++) {
      contact[column] = contact[left]! + (contact[right]! - contact[left]!) * (column - left) / (right - left);
    }
    left = right;
  }
  const sigma = Math.max(1, bounds.height * 0.016 * shadow.softnessPermille / 1000);
  const reach = Math.ceil(sigma * 3);
  const smooth = Math.max(1, Math.round(sigma / 2));
  const x0 = Math.max(0, bounds.x + first - reach);
  const x1 = Math.min(pixels.width - 1, bounds.x + last + reach);
  const y0 = Math.max(0, minY - Math.ceil(sigma * 0.6));
  const y1 = Math.min(pixels.height - 1, maxY + reach);
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  const data = new Uint8Array(width * height * 4);
  let visible = false;
  for (let x = x0; x <= x1; x++) {
    const column = x - bounds.x;
    const nearest = Math.min(last, Math.max(first, column));
    const from = Math.max(first, nearest - smooth), to = Math.min(last, nearest + smooth);
    let sum = 0;
    for (let q = from; q <= to; q++) sum += contact[q]!;
    const ground = sum / (to - from + 1);
    const dx = (column - nearest) / sigma;
    const peak = 133 * Math.exp(-0.5 * dx * dx);
    for (let y = Math.max(y0, Math.floor(ground - sigma * 0.6)); y <= Math.min(y1, Math.ceil(ground + reach)); y++) {
      if (pixels.alpha[y * pixels.width + x] !== 0) continue;
      const dy = (y - ground) / sigma;
      const upperFade = Math.max(0, Math.min(1, 1 + dy / 0.6));
      const lowerFade = Math.min(1, (pixels.height - 1 - y) / Math.max(1, sigma * 0.65));
      const coverage = Math.round(peak * Math.exp(-0.5 * dy * dy) * upperFade * lowerFade);
      if (coverage > 0) {
        data[((y - y0) * width + x - x0) * 4 + 3] = coverage;
        visible = true;
      }
    }
  }
  return visible ? { x: x0, y: y0, width, height, data } : null;
}

function shadowResource(pixels: PixelsAndMatte, bounds: Bounds, shadow: ContactShadowV1, scale: number, x: number, y: number): ProductResource | null {
  const patch = shadowPixels(pixels, bounds, shadow);
  if (!patch) return null;
  return {
    layer: createRasterLayer({
      name: PRODUCT_DRAFT_COPY.shadowLayer, width: patch.width * scale, height: patch.height * scale,
      sourceSize: { w: patch.width, h: patch.height }, opacity: shadow.strengthPermille / 1000,
      offset: { x: x + patch.x * scale, y: y + patch.y * scale },
    }),
    pixels: patch.data,
  };
}

function buildProductDraft(
  document: Document,
  compiled: Document,
  pixels: PixelsAndMatte,
  source: ProductSource,
  edits: ProductEdits,
): Readonly<{ document: Document; resources: readonly ProductResource[] }> | null {
  const base = productRaster(document);
  const productAlpha = alphaInProductWindow(pixels, source);
  const bounds = wholeProductBounds(productAlpha, pixels);
  if (!base || !bounds) return null;
  const { frame, shadow } = edits;
  const resources: ProductResource[] = [];
  if (!frame && !edits.backdrop && !edits.transparent) {
    if (!shadow || !hasRoomBelow(bounds, pixels.height)) return null;
    const resource = shadowResource(pixels, bounds, shadow, document.width / pixels.width, 0, 0);
    if (!resource) return null;
    const layers = [...compiled.layers];
    layers.splice(source.sourceAlphaCutout ? 0 : 1, 0, resource.layer);
    return { document: { ...compiled, layers, activeLayerId: base.id }, resources: [resource] };
  }
  const sizedFrame = isSizedProductFrameV1(frame);
  if (sizedFrame && !productFits(bounds, pixels, document, frame)) return null;
  const side = frame?.squarePixels ?? Math.max(document.width, document.height);
  const canvas = frame?.square === 1 ? { width: side, height: side } : { width: document.width, height: document.height };
  const layout = frame ? frameLayout(bounds, pixels, canvas, frame)
    : { scale: canvas.width / pixels.width, translateX: 0, translateY: 0 };
  const backdrop = edits.backdrop ?? (sizedFrame ? WHITE : source.backdrop);
  const cutout = decontaminateSubjectForeground({
    width: pixels.width, height: pixels.height, rgba: pixels.data, subjectAlpha: productAlpha,
    background: source.backdrop, sweep: source.sweep, sourceAlphaCutout: source.sourceAlphaCutout,
  });
  for (let i = 0; i < cutout.alpha.length; i++) cutout.foreground[i * 4 + 3] = Math.round(cutout.alpha[i]! * 255);
  // A cut-out that is only moved stays one. A sized listing frame or an extension to a square fills in behind it.
  const seeThrough = edits.transparent || source.sourceAlphaCutout && !edits.backdrop && !sizedFrame && frame?.square !== 1;
  if (!seeThrough) {
    const plate = createRasterLayer({
      name: backdrop.every(channel => channel === 255) ? PRODUCT_DRAFT_COPY.whiteLayer : PRODUCT_DRAFT_COPY.backgroundLayer,
      width: canvas.width, height: canvas.height, sourceSize: { w: 1, h: 1 },
    });
    resources.push({ layer: plate, pixels: new Uint8Array([...backdrop, 255]) });
  }
  if (shadow) {
    const resource = shadowResource(pixels, bounds, shadow, layout.scale, layout.translateX, layout.translateY);
    if (!resource) return null;
    resources.push(resource);
  }
  // The photo's own filters are measured in its pixels. The draft's copy has fewer of them (a noise draft may already
  // have shrunk the filters once); Keep's has them all, so its filters stay exactly as they are.
  const photo = compiled.layers[0];
  const effectScale = photo ? pixels.width / photo.sourceSize.w : 1;
  const product = {
    ...createRasterLayer({
      name: base.name, width: pixels.width * layout.scale, height: pixels.height * layout.scale,
      sourceSize: { w: pixels.width, h: pixels.height }, offset: { x: layout.translateX, y: layout.translateY },
      aiMade: base.aiMade,
    }),
    effects: !photo ? [] : effectScale === 1 ? photo.effects : scaleAdjustmentEffectsForPreview(photo.effects, effectScale),
  };
  resources.push({ layer: product, pixels: cutout.foreground });
  const layers = [
    ...resources.map(resource => resource.layer),
    ...compiled.layers.slice(1).map(layer => ({ ...layer, size: { w: canvas.width, h: canvas.height } })),
  ];
  return {
    document: { ...compiled, ...canvas, layers, activeLayerId: product.id,
      selection: document.width === canvas.width && document.height === canvas.height ? compiled.selection : null },
    resources,
  };
}

function installProductResources(renderer: Compositor, resources: readonly ProductResource[]): void {
  try {
    for (const { layer, pixels } of resources) {
      if (!renderer.installLayerPixelsChecked(layer, layer.sourceSize.w, layer.sourceSize.h, pixels)) {
        throw new Error('Product draft pixels could not be installed.');
      }
    }
  } catch (error) {
    for (const { layer } of resources) renderer.disposeLayerResource(layer.id);
    throw error;
  }
  renderer.invalidate();
}

type ProductRenderInput = Readonly<{
  sourceDocument: Document;
  compiledDocument: Document;
  renderer: Compositor;
  context: SubjectFrameRenderContextV1;
  edits: ProductEdits;
  signal: AbortSignal;
}>;

export async function prepareCreativePartnerProductPreviewV1(input: ProductRenderInput) {
  const { sourceDocument, compiledDocument, renderer, context, edits, signal } = input;
  const matte = await context.getWorking(signal);
  const source = matte && await readProductSource(sourceDocument, renderer, matte, signal);
  if (!source || signal.aborted) return null;
  const prepared = buildProductDraft(sourceDocument, compiledDocument, source.preview, source, edits);
  if (!prepared) return null;
  return {
    document: prepared.document, previewLayerIds: prepared.resources.map(resource => resource.layer.id),
    install: () => installProductResources(renderer, prepared.resources),
  };
}

export async function commitCreativePartnerProductDraftV1(input: ProductRenderInput & Readonly<{
  graph: CreativeAssignmentGraphV1;
  guard: CreativePartnerKeepGuardV1;
}>) {
  const { sourceDocument, compiledDocument, renderer, context, edits, signal, graph, guard } = input;
  const refused = (reason: 'cancelled' | 'stale-source' | 'publication-refused') => ({ code: 'refused' as const, reason });
  if (signal.aborted) return refused('cancelled');
  if (!guard.current()) return refused('stale-source');
  const base = productRaster(sourceDocument);
  const matte = base && await context.getWorking(signal);
  const source = matte && await readProductSource(sourceDocument, renderer, matte, signal);
  if (signal.aborted) return refused('cancelled');
  if (!guard.current()) return refused('stale-source');
  if (!base || !source) return refused('publication-refused');

  const separate = Boolean(edits.frame || edits.backdrop || edits.transparent);
  // A cut-out may fall back to the draft's own outline; an opaque photo's product must be found at full size.
  const alpha = source.sourceAlphaCutout ? await fullSizeSubjectAlphaV1(context, matte, sourceDocument, signal) : await context.getFullAlpha(signal);
  if (signal.aborted) return refused('cancelled');
  if (!guard.current()) return refused('stale-source');
  const full = separate ? renderer.readLayerPixelsSrgb(base) : {
    width: sourceDocument.width, height: sourceDocument.height, data: new Uint8Array(0),
  };
  if (!full || full.width !== sourceDocument.width || full.height !== sourceDocument.height) return refused('publication-refused');
  if (signal.aborted) return refused('cancelled');
  if (!guard.current()) return refused('stale-source');
  if (!alpha || alpha.length !== full.width * full.height) return refused('publication-refused');
  const prepared = buildProductDraft(sourceDocument, compiledDocument, { ...full, alpha }, source, edits);
  if (!prepared) return refused('publication-refused');
  const { resources } = prepared;
  const install = () => installProductResources(renderer, resources);
  const remove = () => {
    for (const { layer } of resources) renderer.disposeLayerResource(layer.id);
    renderer.invalidate();
  };
  try { install(); } catch {
    return resources.every(({ layer }) => renderer.layerResourceAbsent(layer.id)) ? refused('publication-refused') : { code: 'uncertain' as const };
  }
  if (signal.aborted || !guard.current()) {
    remove();
    return refused(signal.aborted ? 'cancelled' : 'stale-source');
  }
  let witness;
  try {
    witness = guard.publish(state => state.commitCompletedDocumentResourceCommand(
      creativeAssignmentHistoryLabelV1(graph), sourceDocument, prepared.document, install, remove, [],
      resources.reduce((bytes, resource) => bytes + resource.pixels.byteLength, 0),
      { fitViewportOnAspectChange: true },
    ));
  } catch {
    if (!guard.current()) return { code: 'uncertain' as const };
    remove();
    return refused('publication-refused');
  }
  if (!witness) {
    remove();
    return refused('publication-refused');
  }
  const published = useEditorStore.getState();
  const command = commandPublishedForDocument(published.document);
  return command && command === commandPublishedForWitness(witness) && command === published.history.undoStack.at(-1)
    ? { code: 'committed' as const, historyCommand: command } : { code: 'uncertain' as const };
}
