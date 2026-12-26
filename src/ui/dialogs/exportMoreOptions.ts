import { useLayoutEffect, useRef, useState } from 'react';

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

function loadExportMoreOptions(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true';
  } catch {
    return false;
  }
}

function saveExportMoreOptions(open: boolean): void {
  try {
    localStorage.setItem(KEY, String(open));
  } catch {
    // Best effort: the form still follows the click for this session.
  }
}

export const EXPORT_MORE_OPTIONS_LABEL = 'More options';

/**
 * Whether the less-used settings show, and the press that folds them. The full form also adds rows above the button. Hold
 * it where it was pressed, and no lower than the middle of the column when it opens, so what it opens comes into view.
 */
export function useExportMoreOptions(): [open: boolean, toggle: (button: HTMLElement) => void] {
  const [open, setOpen] = useState(loadExportMoreOptions);
  const pressedRef = useRef<{ button: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const pressed = pressedRef.current;
    pressedRef.current = null;
    const column = pressed?.button.closest('[data-export-column]');
    if (!pressed || !column) return;
    const middle = column.getBoundingClientRect().top + column.clientHeight / 2;
    column.scrollTop += pressed.button.getBoundingClientRect().top - (open ? Math.min(pressed.top, middle) : pressed.top);
  }, [open]);
  return [open, (button) => {
    pressedRef.current = { button, top: button.getBoundingClientRect().top };
    saveExportMoreOptions(!open);
    setOpen(!open);
  }];
}

/**
 * The settings the simple form does not show but will still export, in one line. Empty when
 * the simple form shows everything that will be exported.
 */
export function exportHiddenSettings({ scope, queue, formats, primary, background, deepColor, metadata }: {
  scope: ExportScope;
  queue: ExportQueueDraft;
  formats: readonly ExportFormat[];
  primary: ExportFormat;
  background: ExportBackground;
  deepColor: boolean;
  metadata: boolean;
}): string {
  const companions = formats.filter((format) => format !== primary);
  const parts = [
    scope !== 'document' && (scope === 'selection' ? 'Selection' : 'Layer') + ' only',
    queue.items.length > 1 ? countNoun(queue.items.length, 'size') : queue.items.some((item) => item.suffix || !item.included) && 'size settings',
    companions.length > 0 && companions.map(exportDeliveryFormatLabel).join(' + ') + ' copies',
    background !== 'transparent' && (background === 'white' ? 'white background' : 'black background'),
    deepColor && '16-bit',
    metadata && 'metadata',
  ].filter(Boolean);
  return parts.length ? 'Also exporting: ' + parts.join(' · ') : '';
}
