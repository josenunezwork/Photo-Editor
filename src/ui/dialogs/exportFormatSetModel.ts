import type { ExportMetadataPolicy } from '@/lib/export/exportFlowSettings';
import type { ExportFormat } from '@/lib/export/exportFormats';
import type { AiMade } from '@/model/Layer';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import { exportMetadataHasValues, formatCarriesExportMetadata, type ExportMetadata } from '@/lib/export/metadata';
import { printedPpi, type ExportPrint } from '@/lib/export/quickPresets';
import type { ExportBackground } from '@/lib/export/summary';
import {
  exportTargetDimensions, exportTargetFileName, MAX_EXPORT_QUEUE_ITEMS,
  type ExportDownloadTarget, type ExportSizeTarget,
} from '@/lib/export/exportSizePresets';
import { EXPORT_FORMAT_SET_COPY } from './exportFormatSetCopy';

export const EXPORT_COMPANION_FORMATS = ['png', 'jpeg', 'webp'] as const;
export type ExportCompanionFormat = typeof EXPORT_COMPANION_FORMATS[number];
export interface ExportFormatSetChoice {
  readonly primary: ExportFormat;
  readonly companions: readonly ExportCompanionFormat[];
}

/** Each admitted file retains its own native settings through Stop and Remaining. */
export interface ExportFileDescriptor extends ExportDownloadTarget {
  readonly background: ExportBackground;
  readonly bitDepth: 8 | 16;
  readonly format: ExportFormat;
  readonly maxBytes?: number;
  /** The resolution written into the file; the photo's own when absent. */
  readonly ppi?: number;
  readonly metadata: Readonly<ExportMetadata> | undefined;
  readonly quality: number | undefined;
  readonly repeatLongEdge?: number;
  readonly squareSize?: number;
  readonly metadataPolicy?: ExportMetadataPolicy;
  readonly aiMade?: AiMade;
  /** The name before it made room for a file already exported, and before one of several sizes got its suffix: what Last used
   *  remembers, so names do not grow and a later single file is not called `-1x`. */
  readonly askedFileName?: string;
}

export function supportsExportFormatSet(format: ExportFormat): format is ExportCompanionFormat {
  return format === 'png' || format === 'jpeg' || format === 'webp';
}

export function exportFormatUsesQuality(format: ExportFormat, background: ExportBackground): boolean {
  return format === 'jpeg' || format === 'webp' || format === 'avif' || format === 'pdf' && background !== 'transparent';
}

export function exportDeliveryFormats(primary: ExportFormat, choice: ExportFormatSetChoice): ExportFormat[] {
  return supportsExportFormatSet(primary) && choice.primary === primary
    ? [primary, ...EXPORT_COMPANION_FORMATS.filter((format) => format !== primary && choice.companions.includes(format))]
    : [primary];
}

/** The dialog's output choices that decide what goes into every file, whatever its name and size. */
export interface ExportFileChoices {
  /** What the files say about AI; absent when they say nothing. */
  aiMade?: AiMade;
  background: ExportBackground;
  bitDepth: 8 | 16;
  metadata: ExportMetadata;
  metadataPolicy?: ExportMetadataPolicy;
  quality: number;
  scope: ExportScope;
  squareSize?: number;
}

/** What one file is encoded with. The queue and the live preview both read it, so they describe the same file. */
export function exportFileSettings(
  choices: ExportFileChoices, size: { scale: number; repeatLongEdge?: number }, format: ExportFormat,
): Omit<ExportFileDescriptor, 'fileName' | 'height' | 'maxBytes' | 'ppi' | 'suffix' | 'width'> {
  const background = (format === 'jpeg' || format === 'bmp') && choices.background === 'transparent'
    ? 'white' : choices.background;
  return {
    scale: size.scale,
    ...(choices.squareSize !== undefined ? { squareSize: choices.squareSize } : {}),
    ...(choices.scope === 'document' && size.repeatLongEdge !== undefined ? { repeatLongEdge: size.repeatLongEdge } : {}),
    ...(choices.metadataPolicy ? { metadataPolicy: choices.metadataPolicy } : {}),
    ...(choices.aiMade ? { aiMade: choices.aiMade } : {}),
    background, bitDepth: choices.bitDepth, format,
    metadata: formatCarriesExportMetadata(format) && exportMetadataHasValues(choices.metadata) ? choices.metadata : undefined,
    quality: exportFormatUsesQuality(format, background) ? choices.quality : undefined,
  };
}

export function buildExportFormatSetPlan(input: ExportFileChoices & {
  fileName: string;
  askedFileName?: string;
  formats: readonly ExportFormat[];
  height: number | null;
  maxBytes?: number;
  print?: ExportPrint | null;
  sizes: readonly (ExportSizeTarget & { included: boolean; repeatLongEdge?: number })[];
  width: number | null;
}): {
  targets: ExportFileDescriptor[];
  selected: ExportFileDescriptor[];
  selectedCount: number;
  queuedCount: number;
  error: string | null;
} {
  const queuedCount = input.sizes.length * input.formats.length;
  const selectedCount = input.sizes.filter((size) => size.included).length * input.formats.length;
  if (input.sizes.length > MAX_EXPORT_QUEUE_ITEMS || input.formats.length > EXPORT_COMPANION_FORMATS.length) {
    return { targets: [], selected: [], selectedCount, queuedCount, error: EXPORT_FORMAT_SET_COPY.tooMany };
  }
  const targets: ExportFileDescriptor[] = [];
  const selected: ExportFileDescriptor[] = [];
  const { askedFileName: asked = input.fileName } = input;
  for (const size of input.sizes) {
    const dimensions = exportTargetDimensions(input.width, input.height, size.scale);
    for (const format of input.formats) {
      const fileName = exportTargetFileName(input.fileName, format, size, input.sizes.length);
      const askedFileName = exportTargetFileName(asked, format, input.sizes.length > 1 ? { ...size, suffix: '' } : size, 1);
      // With several squares each has its own side; `squareSize` is the one being edited.
      const squareSize = input.squareSize !== undefined && input.sizes.length > 1 ? size.repeatLongEdge ?? input.squareSize : input.squareSize;
      const target: ExportFileDescriptor = {
        ...exportFileSettings({ ...input, squareSize }, size, format), suffix: size.suffix, fileName,
        ...(askedFileName !== fileName ? { askedFileName } : {}),
        width: squareSize ?? dimensions.width ?? 1, height: squareSize ?? dimensions.height ?? 1,
        ...(input.maxBytes !== undefined ? { maxBytes: input.maxBytes } : {}),
      };
      const ppi = input.print ? printedPpi(input.print, target.width, target.height) : undefined;
      const file = ppi === undefined ? target : { ...target, ppi };
      targets.push(file);
      if (size.included) selected.push(file);
    }
  }
  const names = targets.map((target) => target.fileName.toLocaleLowerCase());
  const error = names.some((name, index) => names.indexOf(name) !== index) ? EXPORT_FORMAT_SET_COPY.collision
    : selectedCount > MAX_EXPORT_QUEUE_ITEMS ? EXPORT_FORMAT_SET_COPY.tooMany
      : selectedCount === 0 ? EXPORT_FORMAT_SET_COPY.noneSelected : null;
  return { targets, selected, selectedCount, queuedCount, error };
}

export function freezeExportFileDescriptor(target: ExportFileDescriptor): ExportFileDescriptor {
  return Object.freeze({ ...target, metadata: target.metadata ? Object.freeze({ ...target.metadata }) : undefined });
}
