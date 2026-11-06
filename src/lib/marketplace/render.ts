/** Codec-injected marketplace rendering. Checks always read the encoded output back. */
import { checkMarketplaceImage, shadowFootprintFromDarkening, type MarketplaceImageMetrics, type ProfileVerdict } from './checker';
import { chooseExportCanvas, planLayout, type LayoutMode } from './layout';
import { MarketplaceProfileError, type MarketplaceProfile } from './profiles';
import type { MarketplaceReportOutput } from './report';
import { resampleComposite, resampleSourceOpaque } from './resample';
import { resolveShadowArgs, type ContactShadowArgs, type ShadowPreset } from './shadowPresets';
import type { SourceSubjectEvidence } from './subject';
import type { Rect, Size } from './types';

export interface MarketplaceCodecPort {
  encodePng(rgba: Uint8Array, width: number, height: number): Uint8Array;
  decode(bytes: Uint8Array, format: 'png' | 'jpeg'): Promise<{ width: number; height: number; rgba: Uint8Array }>;
  encodeJpeg?(rgba: Uint8Array, width: number, height: number, quality: number): Uint8Array;
}
export interface MarketplaceShadowPort {
  (request: { width: number; height: number; rgba: Uint8Array; alpha: Float32Array; args: ContactShadowArgs }):
    Promise<{ rgba: Uint8Array; darkening: Float32Array }>;
}
export interface RenderProfileInput {
  readonly profile: MarketplaceProfile;
  readonly preset: ShadowPreset;
  readonly presetHash: string;
  readonly layoutMode: LayoutMode;
  readonly sourceSize: Size;
  readonly sourceRgba: Uint8Array;
  readonly foreground: Uint8Array;
  readonly alpha: Float32Array;
  readonly bbox: Rect;
  readonly subject: SourceSubjectEvidence;
}
export interface RenderedProfile {
  readonly bytes: Uint8Array;
  readonly format: 'png' | 'jpeg';
  readonly checked: { width: number; height: number; rgba: Uint8Array };
  readonly compositeAlpha: Float32Array;
  readonly resampledSource: Uint8Array;
  readonly footprint: Uint8Array | null;
  readonly canvasChoice: NonNullable<MarketplaceReportOutput['canvasChoice']>;
  readonly metrics: MarketplaceImageMetrics;
  readonly verdict: ProfileVerdict;
  readonly layoutPolicy: Readonly<Record<string, unknown>>;
  readonly timingsMs: Readonly<Record<string, number>>;
}

/** Composites straight-alpha RGBA over white (alpha input): the cutout stage then sees a clean white background. */
export function flattenOverWhite(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(rgba[i + c]! * a + 255 * (1 - a));
    out[i + 3] = 255;
  }
  return out;
}

export async function renderMarketplaceProfile(input: RenderProfileInput, codec: MarketplaceCodecPort, shadow?: MarketplaceShadowPort): Promise<RenderedProfile> {
  const { profile } = input;
  const timingsMs: Record<string, number> = {};
  const step = (name: string, start: number) => { timingsMs[name] = Math.round((performance.now() - start) * 10) / 10; };
  let t0 = performance.now();
  const choice = chooseExportCanvas(input.bbox, profile);
  const transform = planLayout(input.bbox, input.sourceSize, profile, { mode: input.layoutMode, canvas: choice.canvas });
  const composite = resampleComposite({ foreground: { ...input.sourceSize, data: input.foreground }, alpha: input.alpha, transform });
  const resampledSource = resampleSourceOpaque({ ...input.sourceSize, data: input.sourceRgba }, transform);
  const canvas = composite.size;
  step('layout', t0);
  let pixels = composite.rgba;
  let footprint: Uint8Array | null = null;
  const shadowArgs = resolveShadowArgs(input.preset, canvas);
  if (shadowArgs) {
    if (!shadow) throw new Error(`shadow preset ${input.preset.id} needs the local image worker`);
    t0 = performance.now();
    const result = await shadow({ ...canvas, rgba: pixels, alpha: composite.alpha, args: shadowArgs });
    pixels = result.rgba;
    footprint = shadowFootprintFromDarkening(result.darkening);
    step('shadow', t0);
  }
  t0 = performance.now();
  const format = profile.exportFormat.kind;
  if (format === 'jpeg' && !codec.encodeJpeg) throw new MarketplaceProfileError('JPEG export is not available here.');
  const bytes = format === 'png' ? codec.encodePng(pixels, canvas.width, canvas.height)
    : codec.encodeJpeg!(pixels, canvas.width, canvas.height, profile.exportFormat.quality);
  step('export', t0);
  t0 = performance.now();
  const checked = await codec.decode(bytes, format);
  const result = checkMarketplaceImage({ output: { width: checked.width, height: checked.height, data: checked.rgba }, alpha: composite.alpha,
    resampledSource, shadowFootprint: footprint, shadowPresetId: input.preset.id, profiles: [profile], layoutMode: input.layoutMode,
    subject: { ...input.subject, enlargement: transform.scale } });
  step('check', t0);
  const canvasPolicy = { full: profile.exportCanvas, adaptive: profile.adaptiveCanvas && !profile.size.exact, minLongest: profile.size.minLongest, maxEnlargement: profile.subject.enlargementWarn };
  return { bytes, format, checked, compositeAlpha: composite.alpha, resampledSource, footprint,
    canvasChoice: { ...canvas, reason: choice.reason, fullScale: choice.fullScale, scale: transform.scale },
    metrics: result.metrics, verdict: result.verdicts[0]!,
    layoutPolicy: { mode: input.layoutMode, fill: profile.fill.layoutTarget, canvasPolicy }, timingsMs };
}
