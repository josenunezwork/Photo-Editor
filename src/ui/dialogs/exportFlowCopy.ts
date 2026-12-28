import type { ExportFormat } from '@/lib/export/exportFormats';
import { AI_MARK_COPY } from '@/lib/layer/aiMark';
import { QUICK_EXPORT_PRESETS, type QuickExportPreset } from '@/lib/export/quickPresets';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { AiMade } from '@/model/Layer';
import { exportDeliveryFormatLabel } from './exportFormatSetCopy';

export const EXPORT_FLOW_COPY = {
  previewMode: 'Preview mode',
  previewFrame: 'Export preview',
  actualPixels: '100%',
  fit: 'Fit',
  zoom: 'Preview zoom',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  original: 'Original',
  holdOriginal: 'Hold for Original',
  holdOriginalHint: 'Press and hold to see the photo before compression',
  compareOriginal: 'Compare with the original',
  compareHandle: 'Drag to compare the original with the export',
  compareValue: (percent: number) => `Original on the left ${percent.toString()}%, export on the right`,
  originalNeedsActual: 'Choose 100% to compare with the original',
  /** Beside a format without a quality setting. */
  lossless: (resized: boolean) => resized ? 'Only the size changes; nothing is lost to compression.' : 'Keeps every pixel exactly as it is.',
  /** For a 16-bit photo: said instead of "keeps every pixel", which would not be true. */
  to8Bits: 'Colors go from 16 to 8 bits.',
  to8BitsHere: 'Colors go from 16 to 8 bits. TIFF can keep 16.',
  keep16Bits: 'Keep 16 Bits',
  wholeSourcePreview: 'Your whole photo',
  samplePreview: 'Part of the photo as the file will show it',
  regionEstimate: 'Estimated from parts of the photo; the final size may differ.',
  presets: 'Presets',
  webpLongEdge: (pixels: number) => 'Long edge set to ' + pixels.toLocaleString('en-US') + ' px, the most WebP can hold.',
  everyLayerHidden: 'Every layer is hidden, so the file will be empty. Show a layer first.',
  lastUsed: 'Last used',
  lastUsedHint: 'The settings of your last export',
  savePreset: 'Save Preset Changes',
  presetSaved: 'Preset saved on this device.',
  presetFailed: 'The preset could not be saved on this device. You can still export with these settings.',
  square: 'Square size',
  squareShape: 'Square',
  sizeShape: 'Output shape',
  longEdgeHint: 'Keeps the shape of the photo.',
  longEdgeKeptSmall: (width: number, height: number, target: number) => `Stays at ${dimensionText(width, height)} (smaller than ${target.toString()} px; not enlarged).`,
  squareHint: 'Fits the whole photo inside a square without cropping.',
  metadata: 'Privacy',
  keep: 'Keep',
  stripLocation: 'Include author and copyright',
  stripAll: 'Leave them out',
  privacy: 'Location and camera details are always removed. Only the author and copyright below can be kept.',
  longEdge: 'Long edge',
  outputSize: 'Output size',
  moreSizes: 'Scale, width and height',
  matteTransparent: 'Transparent',
  matteWhite: 'White',
  matteBlack: 'Black',
  fill: 'Background',
  background: 'Background',
  authorship: 'Author and copyright',
  aiMark: AI_MARK_COPY,
  /** In place of the switch, for a format that holds no such entry. */
  aiMarkNoPlace: (format: ExportFormat, aiMade: AiMade) => `${exportDeliveryFormatLabel(format)} has no place to say that ${
    aiMade === 'all' ? 'the picture' : 'a part'} was made with AI.`,
};

/** Said under Background when the format cannot keep transparency. */
export function exportFillNote(format: string): string {
  return format.toUpperCase() + ' has no transparency; transparent areas are filled with this color.';
}

const PRESET_CHIPS: Readonly<Record<string, string>> = {
  web: 'Web', shop: 'Shop', jpeg: 'Full size', print: 'Print', png: 'PNG', webp: 'WebP',
};
/** The short name on the chip; `exportQuickPresetLabel` says what it holds. */
export const exportQuickPresetChip = (preset: QuickExportPreset): string => PRESET_CHIPS[preset.id] ?? preset.name;

export function exportQuickPresetLabel(preset: QuickExportPreset): string {
  const original = QUICK_EXPORT_PRESETS.find((value) => value.id === preset.id);
  const { size } = preset;
  if (original && preset.format === original.format && preset.background === original.background
    && preset.quality === original.quality && preset.metadataPolicy === original.metadataPolicy
    && preset.paper === original.paper && size.kind === original.size.kind && (size.kind === 'full'
      || ('pixels' in size && 'pixels' in original.size && size.pixels === original.size.pixels))) {
    return original.name;
  }

  const sizeLabel = size.kind === 'full' ? 'Full size' : size.kind === 'scale'
    ? new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 }).format(size.value)
    : size.kind === 'square' ? dimensionText(size.pixels, size.pixels) : size.pixels + ' px long edge';
  const matte = preset.background === 'transparent' ? 'Transparent background' : preset.background === 'white' ? 'White background' : 'Black background';
  return 'Custom ' + exportDeliveryFormatLabel(preset.format) + ' · ' + sizeLabel + ' · ' + matte;
}
