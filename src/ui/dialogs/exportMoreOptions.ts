import type { ExportBackground } from '@/lib/export/summary';
import type { ExportFormat } from '@/lib/export/exportFormats';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportQueueDraft } from './exportWorkspaceModel';
import { exportDeliveryFormatLabel } from './exportFormatSetCopy';

/**
 * Export opens with its less-used settings folded; this remembered device preference opens
 * them, and in Essentials brings the full form with them. Like the Color panel's More, it never enters a document or
 * history, and storage that is missing or throws reads as the simple form.
 */
const KEY = 'gimpshop:exportMoreOptions';

export function loadExportMoreOptions(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveExportMoreOptions(open: boolean): void {
  try {
    localStorage.setItem(KEY, String(open));
  } catch {
    // Best effort: the form still follows the click for this session.
  }
}

export const EXPORT_MORE_OPTIONS_LABEL = 'More options';

/**
 * The settings the simple form does not show but will still export, in one line. Empty when
 * the simple form shows everything that will be exported.
 */
export function exportHiddenSettings({ scope, queue, formats, primary, byteLimit, background, deepColor, metadata }: {
  scope: ExportScope;
  queue: ExportQueueDraft;
  formats: readonly ExportFormat[];
  primary: ExportFormat;
  byteLimit: boolean;
  background: ExportBackground;
  deepColor: boolean;
  metadata: boolean;
}): string {
  const companions = formats.filter((format) => format !== primary);
  const parts = [
    scope !== 'document' && (scope === 'selection' ? 'Selection' : 'Layer') + ' only',
    queue.items.length > 1 ? countNoun(queue.items.length, 'size') : queue.items.some((item) => item.suffix || !item.included) && 'size settings',
    companions.length > 0 && companions.map(exportDeliveryFormatLabel).join(' + ') + ' copies',
    byteLimit && 'size limit',
    background !== 'transparent' && (background === 'white' ? 'white background' : 'black background'),
    deepColor && '16-bit',
    metadata && 'metadata',
  ].filter(Boolean);
  return parts.length ? 'Also exporting: ' + parts.join(' · ') : '';
}
