import type { MutableRefObject } from 'react';

import { exportEncodedSize, exportEncodeOptions } from '@/lib/export/exportEncodeOptions';
import type { EncodeOptions, ExportFormat, PixelBuffer } from '@/lib/export/exportFormats';
import { exportSizeLimits, fitExportScale, largestExportSquare } from '@/lib/export/exportSizeLimits';
import { clampExportScale } from '@/lib/export/exportSizePresets';
import type { ExportMetadata } from '@/lib/export/metadata';
import type { ExportPreviewSample } from '@/lib/export/previewEstimate';
import { quickExportScale, type QuickExportPreset } from '@/lib/export/quickPresets';
import type { Document as EditorDocument } from '@/model/Document';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import type { ExportPreviewPixelsRequest } from '@/ui/canvas/hooks/useCompositeExport';
import type { ComparedFile } from './exportEncodingComparisonOwner';
import { exportFileSettings, exportFormatUsesQuality, type ExportFileChoices } from './exportFormatSetModel';
import { exportSampleRegion } from './useExportPreviewDetail';

// The files that are not (yet) chosen: what the format cards, the presets and Compare Formats would write.

/** An output longer than this is judged from parts of the photo instead of being encoded whole. */
export const EXPORT_PREVIEW_DETAIL_THRESHOLD = 2048;
/** A larger photo is read whole only for a choice that was made, not to show what the others would cost. */
const UNASKED_READ_MAX_PIXELS = 32_000_000;

export function quickPresetWorkspaceScale(preset: QuickExportPreset, width: number, height: number): number {
  const scale = quickExportScale(preset, width, height);
  const rounded = clampExportScale(scale);
  // Keep rounding to the queue's percentage precision from crossing a preset's pixel limit.
  if (preset.size.kind === 'long-edge' && Math.round(rounded * Math.max(width, height)) > preset.size.pixels) {
    return clampExportScale(Math.floor(scale * 10_000) / 10_000);
  }
  return rounded;
}

/** The same settings always give the same options, so equal choices are measured once. */
export function exportChoiceOptions(format: ExportFormat, choices: ExportFileChoices, scale: number, dpi: number | undefined): EncodeOptions {
  return exportEncodeOptions({
    ...exportFileSettings({ ...choices, bitDepth: 8 }, { scale }, format),
    // PNG and other exact files are the same at every quality.
    quality: exportFormatUsesQuality(format, choices.background) ? choices.quality : undefined,
  }, dpi);
}

/** Null when the file depends on more than the photo: a selection, a layer or a 16-bit TIFF. */
export function exportPresetOptions(preset: QuickExportPreset, photo: { width: number | null; height: number | null } & Pick<ExportFileChoices, 'aiMade'>,
  metadata: ExportMetadata, dpi: number | undefined): EncodeOptions | null {
  const { aiMade, width, height } = photo;
  if ((preset.scope ?? 'document') !== 'document' || (preset.format === 'tiff' && preset.bitDepth === 16) || !width || !height) return null;
  const limits = exportSizeLimits(width, height, [preset.format]);
  const scale = quickPresetWorkspaceScale(preset, width, height);
  return exportChoiceOptions(preset.format, {
    aiMade, background: preset.background, bitDepth: 8, metadataPolicy: preset.metadataPolicy, scope: 'document', quality: preset.quality,
    metadata: preset.metadataPolicy === 'strip-all' ? {} : metadata,
    squareSize: preset.size.kind === 'square' ? Math.min(preset.size.pixels, largestExportSquare([preset.format])) : undefined,
  }, limits ? fitExportScale(scale, limits) : scale, dpi);
}

export interface HeldSample { key: string; sample: ExportPreviewSample }
export interface HeldPixels { key: string; pixels: PixelBuffer }

export interface ExportChoiceSource {
  document: EditorDocument;
  revision: number;
  scope: ExportScope;
  /** Names the photo and the area; the held pixels are good for it alone. */
  source: string;
  isCurrent: () => boolean;
  read: (request: ExportPreviewPixelsRequest) => Promise<PixelBuffer | null>;
  /** The preview's own pixels, and the samples it is not using. */
  held: { sample: MutableRefObject<HeldSample | null>; otherSample: MutableRefObject<HeldSample | null>;
    pixels: MutableRefObject<HeldPixels | null>; resampled: MutableRefObject<HeldPixels | null> };
}

/**
 * Encodes one choice from the pixels the preview keeps, reading only what is missing. `asked`: the person wants to see this
 * file. `whole`: never judged from parts; null when the photo is too large to read for that.
 */
export async function encodeExportChoice(
  { document, revision, scope, source, isCurrent, read, held }: ExportChoiceSource, options: EncodeOptions, signal: AbortSignal, asked: boolean, whole = false,
): Promise<ComparedFile | null> {
  const request = { document, revision, signal, scope };
  const usable = () => !signal.aborted && isCurrent();
  const { encodePreviewInWorker } = await import('@/lib/export/encoderWorker');
  const output = scope === 'document' ? exportEncodedSize(document.width, document.height, options) : null;
  if (!whole && output && Math.max(document.width, document.height) > EXPORT_PREVIEW_DETAIL_THRESHOLD
    && Math.max(output.width, output.height) > EXPORT_PREVIEW_DETAIL_THRESHOLD) {
    const key = source + (options.format === 'png' ? ':png' : ':lossy');
    let entry = [held.sample.current, held.otherSample.current].find((value) => value?.key === key);
    if (!entry) {
      const { exportSampleRects } = await import('@/lib/export/previewEstimate');
      const near = held.sample.current?.key.startsWith(source + ':') ? held.sample.current.sample.visible : null;
      const visible = near ?? await read({ ...request, rect: exportSampleRegion(document.width, document.height) });
      const atlas = await read({ ...request, rects: exportSampleRects(document.width, document.height, options.format) });
      if (!visible || !atlas || !usable()) return null;
      entry = { key, sample: { visible, atlas, width: document.width, height: document.height } };
      held.otherSample.current = entry;
    }
    const { blob, estimate } = await encodePreviewInWorker(entry.sample, options, signal);
    return usable() ? { blob, part: true, size: { bytes: estimate ?? blob.size, estimated: true } } : null;
  }
  const kept = held.pixels.current?.key === source ? held.pixels.current.pixels : null;
  if (!kept && (whole || !asked) && document.width * document.height > UNASKED_READ_MAX_PIXELS) return null;
  const pixels = kept ?? await read(request);
  if (!pixels || !usable()) return null;
  held.pixels.current = { key: source, pixels };
  const { exportResamplePlan } = await import('@/lib/export/exportResample');
  const plan = exportResamplePlan(pixels.width, pixels.height, options);
  const resampled = held.resampled.current?.key === source + ':' + plan.key ? held.resampled.current.pixels : null;
  const { blob } = await encodePreviewInWorker(resampled ?? pixels, resampled ? plan.options : options, signal);
  return usable() ? { blob, part: false, size: { bytes: blob.size, estimated: false } } : null;
}
