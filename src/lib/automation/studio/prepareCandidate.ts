import { instantiateOpPresetNodes, opPresetInstanceKey } from '@/engine/ops/presets';
import { renderTextToPixels } from '@/lib/text';
import { renderVectorToPixels } from '@/lib/vector';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer, type TextContent } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';
import { sha256Bytes, type Sha256Hex } from '../core/digest';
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
export const STUDIO_PREPARATION_LIMITS_V1 = Object.freeze({
  maxEdge: 8_192,
  maxPixels: 16_000_000,
  maxSourceBytes: 64 * 1024 * 1024,
  maxPreparedBytes: 96 * 1024 * 1024,
});

export interface StudioFontReadinessV1 { readonly __opaqueStudioFontReadinessV1?: never }
interface FontReadinessRecord { readonly fonts: FontFaceSet; readonly stack: typeof CREATIVE_STUDIO_FONT_STACK_V1 }
const fontReadiness = new WeakMap<object, FontReadinessRecord>();

export interface PreparedStudioLayerV1 {
  readonly layer: Layer;
  readonly pixels: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface PreparedStudioCandidateV1 {
  readonly document: Document;
  readonly layers: readonly PreparedStudioLayerV1[];
  readonly sourcePixelsDigest: StudioDigest;
  readonly materialization: VerifiedCandidateMaterializationRequestV1;
}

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
      && record.fonts.check(`16px ${record.stack}`);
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

function layerId(candidateDigest: StudioDigest, role: string): string {
  return `layer-studio-${candidateDigest.slice(0, 20)}-${role}`;
}

function textLayer(
  candidateDigest: StudioDigest,
  role: 'headline' | 'body',
  text: string,
  frame: { readonly width: number; readonly height: number },
  color: string,
  strong: boolean,
): PreparedStudioLayerV1 | null {
  try {
    const content: TextContent = {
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
    const layer = createRasterLayer({ id: layerId(candidateDigest, role), name: role === 'headline' ? 'Studio Headline' : 'Studio Body', width: frame.width, height: frame.height });
    layer.text = content;
    const pixels = renderTextToPixels(content, frame.width, frame.height);
    return visibleAlpha(pixels) ? Object.freeze({ layer, pixels, width: frame.width, height: frame.height }) : null;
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
  const safeSource = snapshotRgba8(input.source);
  const record = fontRecord(input.fontReadiness);
  const spec = parseDesignCandidateSpecV1(input.spec);
  const brief = parseCreativeStudioBriefV1(input.brief);
  const brand = input.brandPolicy === null ? null : parseBrandPolicyV1(input.brandPolicy);
  if (!safeSource || !record || !spec || !brief || (input.brandPolicy !== null && !brand) || !fontsAreReady(record)) return null;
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
    || materialization.canvasWidth !== safeSource.width || materialization.canvasHeight !== safeSource.height
    || safeSource.width > STUDIO_PREPARATION_LIMITS_V1.maxEdge || safeSource.height > STUDIO_PREPARATION_LIMITS_V1.maxEdge
    || safeSource.width * safeSource.height > STUDIO_PREPARATION_LIMITS_V1.maxPixels) return null;

  const frames = materialization.steps.map((step) => mapStudioFrameToPixelsV1(step.frame, materialization.canvasWidth, materialization.canvasHeight));
  if (frames.some((frame) => frame === null)) return null;
  const plannedBytes = plannedStudioCandidateBytesV1(materialization);
  if (plannedBytes === null) return null;
  if (plannedBytes > STUDIO_PREPARATION_LIMITS_V1.maxPreparedBytes) return null;

  const documentId = `doc-studio-${materialization.candidateDigest.slice(0, 24)}`;
  const look = materialization.steps.find((step) => step.kind === 'apply-system-look');
  if (!look || look.kind !== 'apply-system-look') return null;
  const prepared: PreparedStudioLayerV1[] = [];

  for (let index = 0; index < materialization.steps.length; index += 1) {
    const step = materialization.steps[index]!;
    const frame = frames[index]!;
    if (step.kind === 'embed-source-composite') {
      const pixels = coverCropStudioRgba8V1(safeSource, frame.width, frame.height, STUDIO_PREPARATION_LIMITS_V1.maxPreparedBytes);
      if (!pixels || !visibleAlpha(pixels)) return null;
      const layer = createRasterLayer({ id: layerId(materialization.candidateDigest, 'image'), name: 'Studio Image', width: frame.width, height: frame.height, offset: { x: frame.x, y: frame.y } });
      const preset = frozenStudioLookV1(look.look);
      layer.effects = instantiateOpPresetNodes(preset, opPresetInstanceKey(documentId, 1, layer.id, preset.id));
      prepared.push(Object.freeze({ layer, pixels, width: frame.width, height: frame.height }));
    } else if (step.kind === 'add-editable-shape-slot') {
      const color = colorFor(step.frame, renderBrand);
      if (!color) return null;
      const vector = rectangleVector(frame.width, frame.height, color, `${layerId(materialization.candidateDigest, 'shape')}-path`);
      const layer = createRasterLayer({ id: layerId(materialization.candidateDigest, 'shape'), name: 'Studio Shape', width: frame.width, height: frame.height, offset: { x: frame.x, y: frame.y } });
      layer.vector = vector;
      const pixels = new Uint8Array(renderVectorToPixels(vector, frame.width, frame.height));
      if (!visibleAlpha(pixels)) return null;
      prepared.push(Object.freeze({ layer, pixels, width: frame.width, height: frame.height }));
    } else if (step.kind === 'add-editable-text-slot') {
      const text = textFor(step.frame, brief);
      const color = colorFor(step.frame, renderBrand);
      const item = text && color ? textLayer(materialization.candidateDigest, step.slot, text, frame, color, step.frame.emphasis === 'strong') : null;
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
  return Object.freeze({ document: documentValue, layers: ordered, sourcePixelsDigest, materialization });
}
