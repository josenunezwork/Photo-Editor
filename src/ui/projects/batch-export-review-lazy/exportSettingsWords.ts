import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { ChangedPreset } from '@/lib/library/projectExportSettings';
import { PROJECT_STATUS_BAND_COPY } from '@/ui/projects/catalogue-flow/projectStatusBandCopy';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

/** Every choice that reaches a file or its name, by its label in the export window. Text a person typed stands in quotes. */
function settingsWords(settings: BatchExportSettings): ReadonlyMap<string, string> {
  const { several } = COPY.presets, typed = (value: string | undefined) => value ? `“${value}”` : 'none';
  const { longEdgePreset, customLongEdgePx, namingPattern } = settings;
  return new Map([
    ['Format', PROJECT_STATUS_BAND_COPY.exportFormats[settings.format]],
    ['Size', longEdgePreset === 'full' ? several.sizeFull : longEdgePreset === 'square' ? several.sizeSquare(customLongEdgePx)
      : several.sizeLongEdge(longEdgePreset === 'custom' ? customLongEdgePx : Number(longEdgePreset))],
    ['Quality', COPY.qualityValue(settings.quality)],
    ['Smaller photos', settings.enlargeToSquare ? 'enlarged' : 'as they are'],
    ['File limit', settings.maxFileKb ? `${settings.maxFileKb.toString()} KB` : 'none'],
    ['Background', COPY.backgrounds[settings.background ?? 'auto'].toLowerCase()],
    ['File names', namingPattern === 'template' ? typed(settings.nameTemplate) : COPY.namingPatterns[namingPattern].toLowerCase()],
    ['Prefix', namingPattern.startsWith('prefix') ? typed(settings.customPrefix) : 'none'],
    ['Text after the name', typed(settings.customSuffix)],
    ['Subfolder', typed(settings.folderTemplate)],
    ['Author', typed(settings.fileAuthor)],
    ['Copyright', typed(settings.fileCopyright)],
    ['Alt text', typed(settings.altTextTemplate)],
    ['List (CSV)', settings.includeExportListCsv ? 'yes' : 'no'],
    ['Audit (CSV)', settings.includeExportAuditCsv ? 'yes' : 'no'],
    ['Photo source', settings.sourceChoice === 'originals' ? 'linked originals' : 'saved appearance'],
  ]);
}

/** Format and size, then everything that is not plain, so that nothing is taken over unseen. */
export function settingsInWords(settings: BatchExportSettings): string {
  const plain = settingsWords(DEFAULT_BATCH_EXPORT_SETTINGS), own = settingsWords(settings);
  const rest = [...own].filter(([label, words]) => label !== 'Format' && label !== 'Size' && words !== plain.get(label));
  return [`${own.get('Format')!}, ${own.get('Size')!}`, ...rest.map(([label, words]) => `${label.toLowerCase().replace('csv', 'CSV')} ${words}`)].join(' · ');
}

/** What is different about a preset since this project last went out with it, in one sentence. */
export function presetChangeInWords({ before, now }: ChangedPreset): string {
  if (!now) return before ? `“${before.name}” was deleted.` : 'A preset this project used was deleted.';
  if (!before) return `“${now.name}” is now: ${settingsInWords(now.settings)}. How it was at the last export isn’t known.`;
  const was = settingsWords(before.settings);
  const parts = [...settingsWords(now.settings)].flatMap(([label, words]) => words === was.get(label) ? [] : [`${label.toLowerCase().replace('csv', 'CSV')} ${words}, before ${was.get(label)!}`]);
  if (before.name !== now.name) parts.unshift(`the name, before “${before.name}”`);
  return `“${now.name}” has changed${parts.length ? `: ${parts.join(' · ')}` : ''}.`;
}
