import { createDocument, type Document } from '@/model/Document';
import { createId, createRasterLayer, type Layer, type TextContent } from '@/model/Layer';
import { instantiateOpPresetNodes, opPresetInstanceKey } from '@/engine/ops/presets';
import { renderTextToPixels } from '@/lib/text';
import { renderVectorToPixels } from '@/lib/vector';
import type { VectorContent } from '@/model/VectorContent';
import { sha256Bytes, type Sha256Hex } from '../core/digest';
import { parseBrandPolicyV1, parseCreativeStudioBriefV1, type BrandPolicyV1, type CreativeStudioBriefV1, type StudioDigest } from './contracts';
import { createVerifiedCandidateMaterializationRequestV1, type VerifiedCandidateMaterializationRequestV1 } from './candidates/compiler';
import { coverCropStudioRgba8V1, type StudioRgba8PixelsV1 } from './coverCrop';
import { frozenStudioLookV1, mapStudioFrameToPixelsV1 } from './materializationMapping';

export const CREATIVE_STUDIO_SOURCE_PIXELS_DOMAIN_V1 = 'creative-studio-source-pixels-v1';
export interface PreparedStudioLayerV1 { readonly layer: Layer; readonly pixels: Uint8Array; readonly width: number; readonly height: number; }
export interface PreparedStudioPublicationV1 { readonly document: Document; readonly layers: readonly PreparedStudioLayerV1[]; readonly sourcePixelsDigest: StudioDigest; }
export interface StudioPreparationLimitsV1 { readonly maxEdge: number; readonly maxPixels: number; readonly maxBytes: number; }
export const STUDIO_PREPARATION_LIMITS_V1: StudioPreparationLimitsV1 = Object.freeze({ maxEdge: 8192, maxPixels: 16_777_216, maxBytes: 64 * 1024 * 1024 });
export interface StudioFontReadinessV1 { readonly fontStack: 'Inter, system-ui, sans-serif'; readonly witness: object; readonly assertReady: () => boolean; }

function u32(value: number): Uint8Array { return new Uint8Array([value >>> 24, value >>> 16 & 255, value >>> 8 & 255, value & 255]); }
export async function digestStudioSourcePixelsV1(input: StudioRgba8PixelsV1): Promise<Sha256Hex> {
  if (!Number.isSafeInteger(input.width) || !Number.isSafeInteger(input.height) || input.width < 1 || input.height < 1 || input.pixels.byteLength !== input.width * input.height * 4) throw new TypeError('Invalid RGBA8 Studio source.');
  const tag = new TextEncoder().encode('rgba8-srgb-straight-top-left');
  const bytes = new Uint8Array(tag.length + 8 + input.pixels.byteLength); bytes.set(tag); bytes.set(u32(input.width), tag.length); bytes.set(u32(input.height), tag.length + 4); bytes.set(input.pixels, tag.length + 8);
  return sha256Bytes(bytes, { domain: CREATIVE_STUDIO_SOURCE_PIXELS_DOMAIN_V1 });
}
function textFor(frame: { textSource: string }, brief: CreativeStudioBriefV1): string | null {
  if (frame.textSource === 'brief-objective') return brief.objective;
  if (frame.textSource === 'brief-required-copy-1') return brief.requiredCopy[0] ?? null;
  if (frame.textSource === 'brief-required-copy-2') return brief.requiredCopy[1] ?? null;
  return null;
}
function palette(frame: { palette: string }, brand: BrandPolicyV1): string | null { if (frame.palette === 'brand-primary') return brand.allowedColors[0] ?? null; if (frame.palette === 'brand-secondary') return brand.allowedColors[1] ?? null; return frame.palette === 'neutral-dark' ? '#181818' : '#ececf0'; }
function rect(width: number, height: number, color: string): VectorContent { return { shapes: [{ id: 'studio-shape', path: { subpaths: [{ closed: true, anchors: [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }] }] }, fill: { color, alpha: 1, enabled: true }, stroke: { color, alpha: 1, width: 0, enabled: false } }] }; }
function textLayer(name: string, text: string, frame: { width: number; height: number }, color: string, strong: boolean): { layer: Layer; pixels: Uint8Array } {
  const content: TextContent = { content: text, fontFamily: 'Inter, system-ui, sans-serif', fontSize: Math.max(16, Math.round(frame.height / (strong ? 3 : 4))), color, align: 'left', bold: strong, italic: false, fontWeight: strong ? 700 : 400, fontStretch: 100, letterSpacing: 0, lineHeight: 1.15, x: 0, y: 0, boxWidth: frame.width, boxHeight: frame.height, overflow: 'auto-fit' };
  const layer = createRasterLayer({ name, width: frame.width, height: frame.height }); layer.text = content;
  return { layer, pixels: renderTextToPixels(content, frame.width, frame.height) };
}
/** Pure preparer: it creates no GPU resource, tab, history entry, handle, or publication capability. */
export async function prepareCreativeStudioPublicationV1(input: Readonly<{ compiled: unknown; brief: unknown; brandPolicy: unknown; source: StudioRgba8PixelsV1; fontReadiness: StudioFontReadinessV1; limits?: StudioPreparationLimitsV1 }>): Promise<PreparedStudioPublicationV1 | null> {
  const limits = input.limits ?? STUDIO_PREPARATION_LIMITS_V1; const { compiled } = input;
  const verified = await createVerifiedCandidateMaterializationRequestV1(compiled); const brief = parseCreativeStudioBriefV1(input.brief); const brand = parseBrandPolicyV1(input.brandPolicy);
  if (!verified || !brief || !brand || !input.fontReadiness.assertReady() || !input.fontReadiness.witness || !brand.allowedFontFamilies.includes(input.fontReadiness.fontStack)) return null;
  if (verified.canvasWidth > limits.maxEdge || verified.canvasHeight > limits.maxEdge || verified.canvasWidth * verified.canvasHeight > limits.maxPixels || verified.canvasWidth * verified.canvasHeight * 4 > limits.maxBytes || !Number.isSafeInteger(input.source.width * input.source.height * 4) || input.source.pixels.byteLength > limits.maxBytes) return null;
  const sourceDigest = await digestStudioSourcePixelsV1(input.source);
  if (!input.fontReadiness.assertReady()) return null;
  const prepared: PreparedStudioLayerV1[] = [];
  const documentId = createId('doc');
  const lookStep = verified.steps.find((candidate) => candidate.kind === 'apply-system-look');
  if (!lookStep || lookStep.kind !== 'apply-system-look') return null;
  for (const step of verified.steps) {
    const frame = mapStudioFrameToPixelsV1(step.frame, verified.canvasWidth, verified.canvasHeight); if (!frame) return null;
    if (step.kind === 'embed-source-composite') { const pixels = coverCropStudioRgba8V1(input.source, frame.width, frame.height, limits.maxBytes); if (!pixels) return null; const layer = createRasterLayer({ name: 'Studio Image', width: frame.width, height: frame.height, offset: { x: frame.x, y: frame.y } }); layer.effects = instantiateOpPresetNodes(frozenStudioLookV1(lookStep.look), opPresetInstanceKey(documentId, 1, layer.id, lookStep.look)); prepared.push(Object.freeze({ layer, pixels, width: frame.width, height: frame.height })); }
    if (step.kind === 'add-editable-shape-slot') { const color = palette(step.frame, brand); if (!color) return null; const vector = rect(frame.width, frame.height, color); const layer = createRasterLayer({ name: 'Studio Shape', width: frame.width, height: frame.height, offset: { x: frame.x, y: frame.y } }); layer.vector = vector; prepared.push(Object.freeze({ layer, pixels: new Uint8Array(renderVectorToPixels(vector, frame.width, frame.height)), width: frame.width, height: frame.height })); }
    if (step.kind === 'add-editable-text-slot') { const text = textFor(step.frame, brief); const color = palette(step.frame, brand); if (!text || !color) return null; try { const item = textLayer(step.slot === 'headline' ? 'Studio Headline' : 'Studio Body', text, frame, color, step.frame.emphasis === 'strong'); if (item.pixels.every((value) => value === 0)) return null; item.layer.offset = { x: frame.x, y: frame.y }; prepared.push(Object.freeze({ ...item, width: frame.width, height: frame.height })); } catch { return null; } }
  }
  const image = prepared.find((item) => item.layer.name === 'Studio Image'); const shape = prepared.find((item) => item.layer.name === 'Studio Shape'); const headline = prepared.find((item) => item.layer.name === 'Studio Headline'); const body = prepared.find((item) => item.layer.name === 'Studio Body');
  if (!image || !headline || !body) return null;
  const ordered = Object.freeze([image, ...(shape ? [shape] : []), headline, body]);
  let total = 0; for (const item of ordered) { total += item.pixels.byteLength; if (!Number.isSafeInteger(total) || total > limits.maxBytes || item.pixels.every((value) => value === 0)) return null; }
  if (!input.fontReadiness.assertReady()) return null;
  // Frames are authoritative layer geometry, never editor guide metadata.
  return Object.freeze({ document: createDocument({ id: documentId, name: 'Studio Composition', width: verified.canvasWidth, height: verified.canvasHeight, layers: ordered.map((item) => item.layer), activeLayerId: body.layer.id, layoutFrames: [] }), layers: ordered, sourcePixelsDigest: sourceDigest });
}
