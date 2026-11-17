import { measureGeneralImagePartialApplication, type PartialApplicationDiagnostics } from './partialApplicationDiagnostics';
import { downsampleWholePhotoRgba, renderScaledPreviewWithPlan, type WholePhotoChangePlan } from './wholePhotoScale';
import { encodeRgba8PngFast } from '@/lib/export/pngWriter';
import { encodeImagePacket, type ImagePacket } from './binaryTransport';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, encodeGeneralImagePixels, measureGeneralImageCandidate, measureGeneralImageVerifiedFacts } from './pixels';
import type { GeneralImageInspectionRect, GeneralImageMeasurement, GeneralImageVerifiedFacts, GeneralImagePixels, GeneralImagePreview } from './types';

export type PixelPreparation =
  | { readonly kind: 'partial'; readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly effectiveMask: GeneralImagePixels | null; readonly protectionMask: GeneralImagePixels | null }
  | { readonly kind: 'scaled'; readonly base: Uint8Array | null; readonly width: number; readonly height: number; readonly source: Uint8Array; readonly candidate: Uint8Array; readonly requestWidth: number; readonly requestHeight: number }
  | { readonly kind: 'packet'; readonly body: unknown; readonly known: readonly string[] }
  | { readonly kind: 'png'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly kind: 'encode'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  | { readonly kind: 'preview'; readonly pixels: GeneralImagePixels; readonly assetId: string; readonly role: GeneralImagePreview['role']; readonly rect?: GeneralImageInspectionRect }
  | { readonly kind: 'digest'; readonly pixels: GeneralImagePixels }
  | { readonly kind: 'measure'; readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly mask: GeneralImagePixels | null; readonly baseline: GeneralImagePixels; readonly comparisonMask: GeneralImagePixels | null };

/** The worker runs the same straight-alpha math as the fallback; only its scheduling changes. */
export async function preparePixels(input: PixelPreparation) {
  const start = performance.now();
  try {
    switch (input.kind) {
      case 'partial': return measureGeneralImagePartialApplication(input);
      case 'scaled': {
        const base = input.base ?? downsampleWholePhotoRgba(input.source, input.requestWidth, input.requestHeight, input.width, input.height);
        return renderScaledPreviewWithPlan(base, input.width, input.height, input.source, input.candidate, input.requestWidth, input.requestHeight);
      }
      case 'packet': return await encodeImagePacket(input.body, input.known);
      case 'png': return new Uint8Array(await (await encodeRgba8PngFast({ width: input.width, height: input.height, data: input.rgba })).arrayBuffer());
      case 'encode': return encodeGeneralImagePixels(input.width, input.height, input.rgba);
      case 'preview': return await (input.rect ? createGeneralImagePreviewCrop(input.pixels, input.assetId, input.role, input.rect) : createGeneralImagePreview(input.pixels, input.assetId, input.role));
      case 'digest': {
        const { decodeGeneralImagePixels } = await import('./pixels');
        const bytes = decodeGeneralImagePixels(input.pixels);
        if (!bytes) throw new Error('Invalid image pixels.');
        return await sha256Bytes(bytes);
      }
      case 'measure': return {
        measurement: measureGeneralImageCandidate(input.baseline, input.candidate, input.comparisonMask),
        verifiedFacts: measureGeneralImageVerifiedFacts(input.source, input.candidate, input.mask),
      };
    }
  } finally {
    if (import.meta.env.DEV) {
      const name = `general-image:${input.kind}`;
      performance.clearMeasures(name);
      performance.measure(name, { start, end: performance.now() });
    }
  }
}

export interface PixelPreparationResults {
  readonly partial: PartialApplicationDiagnostics | null;
  readonly scaled: { readonly previewRgba: Uint8Array; readonly changePlan: WholePhotoChangePlan } | null;
  readonly packet: ImagePacket;
  readonly png: Uint8Array;
  readonly encode: GeneralImagePixels | null;
  readonly preview: GeneralImagePreview;
  readonly digest: string;
  readonly measure: { readonly measurement: GeneralImageMeasurement | null; readonly verifiedFacts: GeneralImageVerifiedFacts | null };
}
