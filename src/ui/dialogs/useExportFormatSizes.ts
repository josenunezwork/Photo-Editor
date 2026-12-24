import { useRef } from 'react';

import type { ExportFormat } from '@/lib/export/exportFormats';
import type { ExportFlowSettings } from '@/lib/export/exportFlowSettings';
import type { MeasuredSize } from './exportPreviewStatus';
import { exportFormatUsesQuality } from './exportFormatSetModel';

/** Equal keys, equal files. `shared` holds the settings every format has in common. */
function sizeKey(format: ExportFormat, shared: string, { quality, background, metadataPolicy }: ExportFlowSettings): string {
  return JSON.stringify([shared, metadataPolicy, (format === 'jpeg' || format === 'bmp') && background === 'transparent' ? 'white' : background,
    exportFormatUsesQuality(format, background) ? quality : null]);
}

/**
 * The size choosing a format would give, for its card: known once the preview has measured that format with the settings
 * the choice brings (its own earlier ones, in `drafts`, else the current ones), and only while those still hold.
 */
export function useExportFormatSizes({ format, settings, shared, drafts, singleSize, measured }: {
  format: ExportFormat; settings: ExportFlowSettings; shared: string;
  drafts: Partial<Record<ExportFormat, ExportFlowSettings>>;
  /** One size in the queue: choosing a format then brings back its own scale too. */
  singleSize: boolean;
  /** The current file's size, once it is measured. */
  measured: MeasuredSize | null;
}): (format: ExportFormat) => MeasuredSize | null {
  const known = useRef<Partial<Record<ExportFormat, { key: string; size: MeasuredSize }>>>({});
  if (measured) known.current[format] = { key: sizeKey(format, shared, settings), size: measured };
  return (other) => {
    const draft = drafts[other];
    if (draft && singleSize && draft.scale !== settings.scale) return null;
    const entry = known.current[other];
    return entry?.key === sizeKey(other, shared, draft ?? settings) ? entry.size : null;
  };
}
