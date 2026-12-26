import type { ExportFormat } from './exportFormats';
import { exportExtension, stripExportExtension } from './exportFormats';
import { fitExportFileName } from './fitExportFileName';
import { sanitizeFileName } from '@/lib/project/gimpshop';
import { dimensionText } from '@/lib/shell/copyFormat';
import { EXPORT_CODEC_COPY } from './exportCodecCopy';

export type ExportBackground = 'transparent' | 'white' | 'black';

export interface ExportSummaryInput {
  background: ExportBackground;
  format: ExportFormat;
  quality: number;
  scale: number;
  sourceHeight: number | null;
  sourceWidth: number | null;
}

export interface ExportSummary {
  alphaText: string;
  encodingText: string;
  scaleText: string;
  sizeText: string;
}

export interface ExportFileNamePreview {
  downloadName: string;
  note: string;
}

function safeScale(scale: number): number {
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/**
 * The queue's two-decimal percent rule (`exportScaleLabel` in ./workspace),
 * inlined because ./workspace already imports this module.
 */
function scalePercentText(scale: number): string {
  const percent = Math.round(scale * 10_000) / 100;

  return Number.isInteger(percent) ? percent.toFixed(0) : percent.toFixed(2).replace(/0+$/, '');
}

function qualityPercent(quality: number): number {
  if (!Number.isFinite(quality)) {
    return 92;
  }

  return Math.min(100, Math.max(1, Math.round(quality * 100)));
}

function backgroundLabel(background: ExportBackground): string {
  return background === 'black' ? 'black' : 'white';
}

function encodingFormatLabel(format: ExportFormat): string {
  if (format === 'jpeg') {
    return 'JPEG ';
  }

  if (format === 'avif') {
    return 'AVIF ';
  }

  return 'WebP ';
}

export function exportTargetSizeText(sourceWidth: number | null, sourceHeight: number | null, scale: number): string {
  if (!sourceWidth || !sourceHeight) {
    return '-';
  }

  const resolvedScale = safeScale(scale);
  const targetWidth = Math.max(1, Math.round(sourceWidth * resolvedScale));
  const targetHeight = Math.max(1, Math.round(sourceHeight * resolvedScale));

  return dimensionText(targetWidth, targetHeight);
}

export function exportFileNamePreview(fileName: string, format: ExportFormat): ExportFileNamePreview {
  const downloadName = fitExportFileName(sanitizeFileName(stripExportExtension(fileName)), '', '.' + exportExtension(format));

  return {
    downloadName,
    note: fileName.trim().length > 0 ? 'Downloads as ' + downloadName : 'Blank names download as ' + downloadName,
  };
}

export function exportSummary(input: ExportSummaryInput): ExportSummary {
  const resolvedScale = safeScale(input.scale);
  const scaleText = resolvedScale === 1 ? 'Native size' : scalePercentText(resolvedScale) + '% scale';
  const alphaText = input.format === 'jpeg' || input.format === 'bmp'
    ? 'Alpha flattens to ' + backgroundLabel(input.background)
    : input.background === 'transparent'
      ? 'Keeps transparency'
      : 'Alpha flattens to ' + input.background;
  const encodingText = input.format === 'png'
    ? 'PNG lossless'
    : input.format === 'pdf'
      ? input.background === 'transparent'
        ? 'PDF lossless'
        : 'PDF JPEG ' + qualityPercent(input.quality).toString() + '%'
    : input.format === 'tiff' || input.format === 'bmp'
      ? input.format.toUpperCase() + ' lossless'
      : input.format === 'webp' && Number.isFinite(input.quality) && input.quality >= 1
        ? EXPORT_CODEC_COPY.losslessWebpEncoding
        : encodingFormatLabel(input.format) + qualityPercent(input.quality).toString() + '%';

  return {
    alphaText,
    encodingText,
    scaleText,
    sizeText: exportTargetSizeText(input.sourceWidth, input.sourceHeight, resolvedScale),
  };
}
