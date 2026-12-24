import { instantiateOpPresetNodes, opPresetInstanceKey } from '@/engine/ops/presets';
import { pageFontIsReady } from '@/lib/text/fontPresence';
import { renderTextToPixels } from '@/lib/text/text';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { createDocument, type Document } from '@/model/Document';
import { createId, createRasterLayer, type Layer, type TextContent } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';
import { sha256Bytes, type Sha256Hex } from '@/lib/automation/core/digest';
import {
  digestCreativeStudioArtifactV1,
  parseBrandPolicyV1,
  parseCreativeStudioBriefV1,
  parseDesignCandidateSpecV1,
  type BrandPolicyV1,
  type CreativeStudioBriefV1,
  type StudioDigest,
} from './contracts';
import {
  createVerifiedCandidateMaterializationRequestV1,
  type VerifiedCandidateMaterializationRequestV1,
} from './candidates/compiler';
import { coverCropStudioRgba8V1, type StudioRgba8PixelsV1 } from './coverCrop';
import { frozenStudioLookV1, mapStudioFrameToPixelsV1 } from './materializationMapping';
import { STUDIO_PREPARATION_LIMITS_V1 } from './preparationLimits';

const nativeArraySort = Array.prototype.sort;
const nativeReflectApply = Reflect.apply;

export const CREATIVE_STUDIO_SOURCE_PIXELS_DOMAIN_V1 = 'creative-studio-source-pixels-v1';
export const CREATIVE_STUDIO_FONT_STACK_V1 = 'Inter, system-ui, sans-serif' as const;
export const CREATIVE_STUDIO_SYSTEM_BRAND_POLICY_V1 = Object.freeze({
  version: 'creative-studio-v1' as const,
  kind: 'brand-policy' as const,
  summary: 'GIMPshop Web Studio V1 system palette and typography',
  allowedColors: Object.freeze(['#ececf0', '#245fc7']),
  allowedFontFamilies: Object.freeze([CREATIVE_STUDIO_FONT_STACK_V1]),
  rules: Object.freeze(['Use only the reviewed system palette', 'Use the reviewed system font stack']),
});
/** Re-exported so the public preparation surface keeps its established path. */
export { STUDIO_PREPARATION_LIMITS_V1 } from './preparationLimits';

export interface StudioFontReadinessV1 { readonly __opaqueStudioFontReadinessV1?: never }
interface FontReadinessRecord { readonly fonts: FontFaceSet; readonly stack: typeof CREATIVE_STUDIO_FONT_STACK_V1 }
const fontReadiness = new WeakMap<object, FontReadinessRecord>();

export interface PreparedStudioLayerV1 {
  readonly layer: Layer;
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface PreparedStudioCandidateV1 { readonly __opaquePreparedStudioCandidateV1?: never }

export interface PreparedStudioCandidateSnapshotV1 {
  readonly document: Document;
  readonly layers: readonly PreparedStudioLayerV1[];
  readonly sourcePixelsDigest: StudioDigest;
  readonly materialization: VerifiedCandidateMaterializationRequestV1;
}

const preparedCandidates = new WeakMap<object, PreparedStudioCandidateSnapshotV1>();

export function plannedStudioCandidateBytesV1(materialization: VerifiedCandidateMaterializationRequestV1): number | null {
  let plannedBytes = 0;
  for (const step of materialization.steps) {
    if (step.kind === 'apply-system-look') continue;
    const frame = mapStudioFrameToPixelsV1(step.frame, materialization.canvasWidth, materialization.canvasHeight);
    if (!frame) return null;
    const bytes = exactRgbaBytes(frame.width, frame.height);
    if (bytes === null || !Number.isSafeInteger(plannedBytes + bytes)) return null;
    plannedBytes += bytes;
  }
  return plannedBytes;
}

function fontsAreReady(record: FontReadinessRecord): boolean {
  try {
    return typeof document !== 'undefined'
      && document.fonts === record.fonts
      && record.fonts.status === 'loaded'
      && pageFontIsReady(`16px ${record.stack}`, record.stack);
  } catch { return false; }
}

/** Browser-owned proof that the exact font set used by the rasterizer is settled. */
export async function createStudioFontReadinessV1(): Promise<StudioFontReadinessV1 | null> {
  try {
    if (typeof document === 'undefined' || !document.fonts) return null;
    const fonts = document.fonts;
    await fonts.ready;
    const record: FontReadinessRecord = Object.freeze({ fonts, stack: CREATIVE_STUDIO_FONT_STACK_V1 });
    if (!fontsAreReady(record)) return null;
    const token = Object.freeze(Object.create(null)) as StudioFontReadinessV1;
    fontReadiness.set(token, record);
    return token;
  } catch { return null; }
}

function fontRecord(value: StudioFontReadinessV1): FontReadinessRecord | null {
  return value && typeof value === 'object' ? fontReadiness.get(value as object) ?? null : null;
}

function u32(value: number): Uint8Array {
  return new Uint8Array([value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
}

function exactRgbaBytes(width: number, height: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  const bytes = width * height * 4;
  return Number.isSafeInteger(bytes) ? bytes : null;
}

function snapshotRgba8(value: unknown): StudioRgba8PixelsV1 | null {
  try {
    if (!value || typeof value !== 'object' || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const names = Object.getOwnPropertyNames(value);
    if (names.length !== 3 || !names.includes('width') || !names.includes('height') || !names.includes('pixels')) return null;
    const widthDescriptor = Object.getOwnPropertyDescriptor(value, 'width');
    const heightDescriptor = Object.getOwnPropertyDescriptor(value, 'height');
    const pixelsDescriptor = Object.getOwnPropertyDescriptor(value, 'pixels');
    if (!widthDescriptor || !heightDescriptor || !pixelsDescriptor
      || !Object.prototype.hasOwnProperty.call(widthDescriptor, 'value')
      || !Object.prototype.hasOwnProperty.call(heightDescriptor, 'value')
      || !Object.prototype.hasOwnProperty.call(pixelsDescriptor, 'value')) return null;
    const width = widthDescriptor.value;
    const height = heightDescriptor.value;
    const pixelValue = pixelsDescriptor.value;
    const byteLength = exactRgbaBytes(width, height);
    if (byteLength === null || byteLength > STUDIO_PREPARATION_LIMITS_V1.maxSourceBytes) return null;
    const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
    const buffer = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'buffer')?.get?.call(pixelValue);
    const offset = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteOffset')?.get?.call(pixelValue);
    const length = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteLength')?.get?.call(pixelValue);
    if (!(buffer instanceof ArrayBuffer) || (typeof SharedArrayBuffer !== 'undefined' && buffer instanceof SharedArrayBuffer)
      || Object.getPrototypeOf(pixelValue) !== Uint8Array.prototype
      || !Number.isSafeInteger(offset) || (offset as number) < 0 || length !== byteLength
      || (offset as number) + (length as number) > buffer.byteLength) return null;
    const source = new DataView(buffer, offset as number, length as number);
    const pixels = new Uint8Array(byteLength);
    for (let index = 0; index < byteLength; index += 1) pixels[index] = DataView.prototype.getUint8.call(source, index);
    return Object.freeze({ width, height, pixels });
  } catch { return null; }
}

export async function digestStudioSourcePixelsV1(input: StudioRgba8PixelsV1): Promise<Sha256Hex> {
  const byteLength = exactRgbaBytes(input.width, input.height);
  if (byteLength === null || input.pixels.byteLength !== byteLength) throw new TypeError('Invalid Studio RGBA8 source.');
  const tag = new TextEncoder().encode('rgba8-srgb-straight-top-left');
  const bytes = new Uint8Array(tag.length + 8 + byteLength);
  bytes.set(tag, 0);
  bytes.set(u32(input.width), tag.length);
  bytes.set(u32(input.height), tag.length + 4);
  bytes.set(input.pixels, tag.length + 8);
  return sha256Bytes(bytes, { domain: CREATIVE_STUDIO_SOURCE_PIXELS_DOMAIN_V1 });
}

function textFor(frame: { readonly textSource: string }, brief: CreativeStudioBriefV1): string | null {
  if (frame.textSource === 'brief-objective') return brief.objective;
  if (frame.textSource === 'brief-required-copy-1') return brief.requiredCopy[0] ?? null;
  if (frame.textSource === 'brief-required-copy-2') return brief.requiredCopy[1] ?? null;
  return null;
}

function colorFor(frame: { readonly palette: string }, brand: BrandPolicyV1): string | null {
  if (frame.palette === 'brand-primary') return brand.allowedColors[0] ?? null;
  if (frame.palette === 'brand-secondary') return brand.allowedColors[1] ?? null;
  if (frame.palette === 'neutral-dark') return '#181818';
  return frame.palette === 'neutral-light' ? '#ececf0' : null;
}

function rectangleVector(width: number, height: number, color: string, id: string): VectorContent {
  return { shapes: [{
    id,
    path: { subpaths: [{ closed: true, anchors: [
      { x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height },
    ] }] },
    fill: { color, alpha: 1, enabled: true },
    stroke: { color, alpha: 1, width: 0, enabled: false },
  }] };
}

function visibleAlpha(pixels: Uint8Array | Uint8ClampedArray): boolean {
  for (let index = 3; index < pixels.byteLength; index += 4) if (pixels[index] !== 0) return true;
  return false;
}

function studioDocumentId(value: unknown): string | null {
  return typeof value === 'string'
    && value.length >= 20
    && value.length <= 96
    && /^studio-document-[a-z0-9-]+$/u.test(value)
    ? value
    : null;
}

function layerId(documentId: string, role: string): string {
  return `${documentId}-layer-${role}`;
}

function textLayer(
  documentId: string,
  role: 'headline' | 'body',
  text: string,
  frame: { readonly width: number; readonly height: number },
  color: string,
  strong: boolean,
): PreparedStudioLayerV1 | null {
  try {
    const content = studioTextContent(text, frame, color, strong);
    const layer = createRasterLayer({ id: layerId(documentId, role), name: role === 'headline' ? 'Studio Headline' : 'Studio Body', width: frame.width, height: frame.height });
    layer.text = content;
    const pixels = renderTextToPixels(content, frame.width, frame.height);
    return visibleAlpha(pixels) ? Object.freeze({ layer, pixels, width: frame.width, height: frame.height }) : null;
  } catch { return null; }
}

function studioTextContent(
  text: string,
  frame: { readonly width: number; readonly height: number },
  color: string,
  strong: boolean,
): TextContent {
  return {
    content: text,
    fontFamily: CREATIVE_STUDIO_FONT_STACK_V1,
    fontSize: Math.max(12, Math.round(frame.height / (strong ? 3 : 4))),
    color,
    align: 'left',
    bold: strong,
    italic: false,
    fontWeight: strong ? 700 : 400,
    fontStretch: 100,
    letterSpacing: 0,
    lineHeight: 1.15,
    x: 0,
    y: 0,
    boxWidth: frame.width,
    boxHeight: frame.height,
    overflow: 'auto-fit',
  };
}

function sameStudioData(left: unknown, right: unknown): boolean {
  const leftSeen = new Map<object, object>();
  const rightSeen = new Map<object, object>();
  let nodes = 0;
  const compare = (leftValue: unknown, rightValue: unknown, depth: number): boolean => {
    if (++nodes > 16_384 || depth > 32) return false;
    if (Object.is(leftValue, rightValue)) return true;
    if (!leftValue || !rightValue || typeof leftValue !== 'object' || typeof rightValue !== 'object') return false;
    const knownRight = leftSeen.get(leftValue);
    const knownLeft = rightSeen.get(rightValue);
    if (knownRight || knownLeft) return knownRight === rightValue && knownLeft === leftValue;
    if (Object.getPrototypeOf(leftValue) !== Object.getPrototypeOf(rightValue)
      || Object.getOwnPropertySymbols(leftValue).length !== 0
      || Object.getOwnPropertySymbols(rightValue).length !== 0) return false;
    leftSeen.set(leftValue, rightValue);
    rightSeen.set(rightValue, leftValue);
    const leftNames = nativeReflectApply(nativeArraySort, Object.getOwnPropertyNames(leftValue), []) as string[];
    const rightNames = nativeReflectApply(nativeArraySort, Object.getOwnPropertyNames(rightValue), []) as string[];
    if (leftNames.length !== rightNames.length) return false;
    for (let index = 0; index < leftNames.length; index += 1) {
      const name = leftNames[index]!;
      if (name !== rightNames[index]) return false;
      const leftDescriptor = Object.getOwnPropertyDescriptor(leftValue, name);
      const rightDescriptor = Object.getOwnPropertyDescriptor(rightValue, name);
      if (!leftDescriptor || !rightDescriptor
        || !Object.prototype.hasOwnProperty.call(leftDescriptor, 'value')
        || !Object.prototype.hasOwnProperty.call(rightDescriptor, 'value')
        || leftDescriptor.enumerable !== rightDescriptor.enumerable
        || !compare(leftDescriptor.value, rightDescriptor.value, depth + 1)) return false;
    }
    return true;
  };
  try { return compare(left, right, 0); } catch { return false; }
}

function expectedStudioLayer(
  materialization: VerifiedCandidateMaterializationRequestV1,
  step: VerifiedCandidateMaterializationRequestV1['steps'][number],
  frame: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  brief: CreativeStudioBriefV1,
  brand: BrandPolicyV1,
  documentId: string,
): Layer | null {
  if (step.kind === 'apply-system-look') return null;
  if (step.kind === 'embed-source-composite') {
    const layer = createRasterLayer({ id: layerId(documentId, 'image'), name: 'Studio Image', width: frame.width, height: frame.height, offset: { x: frame.x, y: frame.y } });
    const look = materialization.steps.find((candidate) => candidate.kind === 'apply-system-look');
    if (!look || look.kind !== 'apply-system-look') return null;
    const preset = frozenStudioLookV1(look.look);
    layer.effects = instantiateOpPresetNodes(preset, opPresetInstanceKey(documentId, 1, layer.id, preset.id));
    return layer;
  }
  if (step.kind === 'add-editable-shape-slot') {
    const color = colorFor(step.frame, brand);
    if (!color) return null;
    const layer = createRasterLayer({ id: layerId(documentId, 'shape'), name: 'Studio Shape', width: frame.width, height: frame.height, offset: { x: frame.x, y: frame.y } });
    layer.vector = rectangleVector(frame.width, frame.height, color, `${layer.id}-path`);
    return layer;
  }
  const text = textFor(step.frame, brief);
  const color = colorFor(step.frame, brand);
  if (!text || !color) return null;
  const role = step.slot;
  const layer = createRasterLayer({ id: layerId(documentId, role), name: role === 'headline' ? 'Studio Headline' : 'Studio Body', width: frame.width, height: frame.height, offset: { x: frame.x, y: frame.y } });
  layer.text = studioTextContent(text, frame, color, step.frame.emphasis === 'strong');
  return layer;
}

/** Independently rebuilds the complete plan/document/layer structural witness. */
export async function verifyPreparedCreativeStudioCandidateSnapshotV1(
  snapshotValue: unknown,
  requestValue: unknown,
  briefValue: unknown,
  brandPolicyValue: unknown | null,
): Promise<PreparedStudioCandidateSnapshotV1 | null> {
  try {
    if (!snapshotValue || typeof snapshotValue !== 'object'
      || Object.getPrototypeOf(snapshotValue) !== Object.prototype
      || Object.getOwnPropertySymbols(snapshotValue).length !== 0) return null;
    const names = nativeReflectApply(nativeArraySort, Object.getOwnPropertyNames(snapshotValue), []) as string[];
    if (names.length !== 4 || names[0] !== 'document' || names[1] !== 'layers'
      || names[2] !== 'materialization' || names[3] !== 'sourcePixelsDigest') return null;
    const documentDescriptor = Object.getOwnPropertyDescriptor(snapshotValue, 'document');
    const layersDescriptor = Object.getOwnPropertyDescriptor(snapshotValue, 'layers');
    const sourceDescriptor = Object.getOwnPropertyDescriptor(snapshotValue, 'sourcePixelsDigest');
    const materializationDescriptor = Object.getOwnPropertyDescriptor(snapshotValue, 'materialization');
    if (!documentDescriptor || !layersDescriptor || !sourceDescriptor || !materializationDescriptor
      || !Object.prototype.hasOwnProperty.call(documentDescriptor, 'value')
      || !Object.prototype.hasOwnProperty.call(layersDescriptor, 'value')
      || !Object.prototype.hasOwnProperty.call(sourceDescriptor, 'value')
      || !Object.prototype.hasOwnProperty.call(materializationDescriptor, 'value')) return null;
    const snapshot = Object.freeze({
      document: documentDescriptor.value,
      layers: layersDescriptor.value,
      sourcePixelsDigest: sourceDescriptor.value,
      materialization: materializationDescriptor.value,
    }) as PreparedStudioCandidateSnapshotV1;
    const [request, actualMaterialization] = await Promise.all([
      createVerifiedCandidateMaterializationRequestV1(requestValue),
      createVerifiedCandidateMaterializationRequestV1(snapshot.materialization),
    ]);
    const brief = parseCreativeStudioBriefV1(briefValue);
    const brand = brandPolicyValue === null ? CREATIVE_STUDIO_SYSTEM_BRAND_POLICY_V1 : parseBrandPolicyV1(brandPolicyValue);
    if (!request || !actualMaterialization || !brief || !brand
      || !sameStudioData(actualMaterialization, request)
      || snapshot.sourcePixelsDigest !== request.source.sourceDigest) return null;
    const documentId = studioDocumentId(snapshot.document.id);
    if (!documentId) return null;
    const expectedLayers: Layer[] = [];
    const expectedFrames: Array<Readonly<{ x: number; y: number; width: number; height: number }>> = [];
    for (const step of request.steps) {
      if (step.kind === 'apply-system-look') continue;
      const frame = mapStudioFrameToPixelsV1(step.frame, request.canvasWidth, request.canvasHeight);
      const layer = frame && expectedStudioLayer(request, step, frame, brief, brand, documentId);
      if (!frame || !layer) return null;
      expectedFrames.push(frame);
      expectedLayers.push(layer);
    }
    if (snapshot.layers.length !== expectedLayers.length) return null;
    for (let index = 0; index < expectedLayers.length; index += 1) {
      const item = snapshot.layers[index];
      const expectedLayer = expectedLayers[index];
      const frame = expectedFrames[index];
      if (!item || !expectedLayer || !frame
        || item.width !== frame.width || item.height !== frame.height
        || Object.getPrototypeOf(item.pixels) !== Uint8Array.prototype
        || item.pixels.byteLength !== frame.width * frame.height * 4
        || !sameStudioData(item.layer, expectedLayer)) return null;
    }
    const expectedDocument = createDocument({
      id: documentId,
      name: 'Creative Studio Composition',
      width: request.canvasWidth,
      height: request.canvasHeight,
      layers: expectedLayers,
      activeLayerId: expectedLayers[expectedLayers.length - 1]?.id ?? null,
      layoutFrames: [],
    });
    return sameStudioData(snapshot.document, expectedDocument) ? snapshot : null;
  } catch { return null; }
}

/**
 * Burns an opaque preparer-issued capability and releases its exact owned
 * pixels only after rebuilding the reviewed plan. Callers never receive the
 * mutable preparation graph before this one-use handoff, so they cannot swap
 * bytes between validation and Canvas installation.
 */
export async function consumePreparedCreativeStudioCandidateV1(
  prepared: PreparedStudioCandidateV1 | null,
  requestValue: unknown,
  briefValue: unknown,
  brandPolicyValue: unknown | null,
): Promise<PreparedStudioCandidateSnapshotV1 | null> {
  try {
    if (!prepared || typeof prepared !== 'object') return null;
    const snapshot = preparedCandidates.get(prepared as object);
    if (!snapshot) return null;
    preparedCandidates.delete(prepared as object);
    return verifyPreparedCreativeStudioCandidateSnapshotV1(snapshot, requestValue, briefValue, brandPolicyValue);
  } catch { return null; }
}

/**
 * Creates editable layer models plus exact source pixels. It owns no GPU,
 * document-tab, history, storage, publication, provider, or network authority.
 */
export async function prepareCreativeStudioCandidateV1(input: Readonly<{
  readonly compiled: unknown;
  readonly spec: unknown;
  readonly brief: unknown;
  readonly brandPolicy: unknown | null;
  readonly source: StudioRgba8PixelsV1;
  readonly fontReadiness: StudioFontReadinessV1;
}>): Promise<PreparedStudioCandidateV1 | null> {
  const documentId = createId('studio-document');
  const safeSource = snapshotRgba8(input.source);
  const record = fontRecord(input.fontReadiness);
  const spec = parseDesignCandidateSpecV1(input.spec);
  const brief = parseCreativeStudioBriefV1(input.brief);
  const brand = input.brandPolicy === null ? null : parseBrandPolicyV1(input.brandPolicy);
  if (!studioDocumentId(documentId) || !safeSource || !record || !spec || !brief || (input.brandPolicy !== null && !brand) || !fontsAreReady(record)) return null;
  const [materialization, sourcePixelsDigest, candidateDigest, briefDigest, brandDigest] = await Promise.all([
    createVerifiedCandidateMaterializationRequestV1(input.compiled),
    digestStudioSourcePixelsV1(safeSource),
    digestCreativeStudioArtifactV1(spec),
    digestCreativeStudioArtifactV1(brief),
    brand ? digestCreativeStudioArtifactV1(brand) : Promise.resolve(null),
  ]);
  const renderBrand = brand ?? CREATIVE_STUDIO_SYSTEM_BRAND_POLICY_V1;
  if (!materialization || !fontsAreReady(record)
    || candidateDigest !== materialization.candidateDigest
    || spec.briefDigest !== briefDigest
    || spec.brandPolicyDigest !== brandDigest
    || spec.source.sourceDigest !== materialization.source.sourceDigest
    || spec.source.sourceRevision !== materialization.source.sourceRevision
    || !renderBrand.allowedFontFamilies.includes(CREATIVE_STUDIO_FONT_STACK_V1)
    || safeSource.width * safeSource.height > STUDIO_PREPARATION_LIMITS_V1.maxSourcePixels
    || materialization.canvasWidth > STUDIO_PREPARATION_LIMITS_V1.maxCanvasEdge
    || materialization.canvasHeight > STUDIO_PREPARATION_LIMITS_V1.maxCanvasEdge
    || materialization.canvasWidth * materialization.canvasHeight > STUDIO_PREPARATION_LIMITS_V1.maxCanvasPixels) return null;

  const frames = materialization.steps.map((step) => mapStudioFrameToPixelsV1(step.frame, materialization.canvasWidth, materialization.canvasHeight));
  if (frames.some((frame) => frame === null)) return null;
  const plannedBytes = plannedStudioCandidateBytesV1(materialization);
  if (plannedBytes === null) return null;
  if (plannedBytes > STUDIO_PREPARATION_LIMITS_V1.maxPreparedBytes) return null;

  const look = materialization.steps.find((step) => step.kind === 'apply-system-look');
  if (!look || look.kind !== 'apply-system-look') return null;
  const prepared: PreparedStudioLayerV1[] = [];

  for (let index = 0; index < materialization.steps.length; index += 1) {
    const step = materialization.steps[index]!;
    const frame = frames[index]!;
    if (step.kind === 'embed-source-composite') {
      const pixels = coverCropStudioRgba8V1(safeSource, frame.width, frame.height, STUDIO_PREPARATION_LIMITS_V1.maxPreparedBytes);
      if (!pixels || !visibleAlpha(pixels)) return null;
      const layer = createRasterLayer({ id: layerId(documentId, 'image'), name: 'Studio Image', width: frame.width, height: frame.height, offset: { x: frame.x, y: frame.y } });
      const preset = frozenStudioLookV1(look.look);
      layer.effects = instantiateOpPresetNodes(preset, opPresetInstanceKey(documentId, 1, layer.id, preset.id));
      prepared.push(Object.freeze({ layer, pixels, width: frame.width, height: frame.height }));
    } else if (step.kind === 'add-editable-shape-slot') {
      const color = colorFor(step.frame, renderBrand);
      if (!color) return null;
      const vector = rectangleVector(frame.width, frame.height, color, `${layerId(documentId, 'shape')}-path`);
      const layer = createRasterLayer({ id: layerId(documentId, 'shape'), name: 'Studio Shape', width: frame.width, height: frame.height, offset: { x: frame.x, y: frame.y } });
      layer.vector = vector;
      const pixels = new Uint8Array(renderVectorToPixels(vector, frame.width, frame.height));
      if (!visibleAlpha(pixels)) return null;
      prepared.push(Object.freeze({ layer, pixels, width: frame.width, height: frame.height }));
    } else if (step.kind === 'add-editable-text-slot') {
      const text = textFor(step.frame, brief);
      const color = colorFor(step.frame, renderBrand);
      const item = text && color ? textLayer(documentId, step.slot, text, frame, color, step.frame.emphasis === 'strong') : null;
      if (!item) return null;
      item.layer.offset = { x: frame.x, y: frame.y };
      prepared.push(item);
    }
  }

  const image = prepared.find((item) => item.layer.id.endsWith('-image'));
  const shape = prepared.find((item) => item.layer.id.endsWith('-shape'));
  const headline = prepared.find((item) => item.layer.id.endsWith('-headline'));
  const body = prepared.find((item) => item.layer.id.endsWith('-body'));
  if (!image || !headline || !body || !fontsAreReady(record)) return null;
  const ordered = Object.freeze([image, ...(shape ? [shape] : []), headline, body]);
  let actualBytes = 0;
  for (const item of ordered) {
    actualBytes += item.pixels.byteLength;
    if (!Number.isSafeInteger(actualBytes) || actualBytes > STUDIO_PREPARATION_LIMITS_V1.maxPreparedBytes) return null;
  }
  const documentValue = createDocument({
    id: documentId,
    name: 'Creative Studio Composition',
    width: materialization.canvasWidth,
    height: materialization.canvasHeight,
    layers: ordered.map((item) => item.layer),
    activeLayerId: body.layer.id,
    layoutFrames: [],
  });
  const snapshot = Object.freeze({ document: documentValue, layers: ordered, sourcePixelsDigest, materialization });
  const capability = Object.freeze(Object.create(null)) as PreparedStudioCandidateV1;
  preparedCandidates.set(capability, snapshot);
  return capability;
}
