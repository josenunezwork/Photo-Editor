/** How each size of a picture went out last. It holds after the file was closed, because a size keeps an id of its own in it. */
import type { ExportFormat } from './exportFormats';
import type { QuickExportPreset, SizeExports } from './quickPresets';

const KEY = 'gimpshop:export-last-of-size:v1', MOST = 60;

/** The newest first, each with the id of its size. */
function stored(): [string, unknown][] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((entry): entry is [string, unknown] => Array.isArray(entry) && typeof entry[0] === 'string') : [];
  } catch { return []; }
}

/** `sizeOf` gives the id of the size that is open as this document. */
export const sizeExports = (sizeOf: (documentId: string) => string | undefined): Pick<SizeExports, 'read' | 'write'> => ({
  read: (documentId) => { const size = sizeOf(documentId); return size && stored().find(([id]) => id === size)?.[1]; },
  write: (documentId, preset) => {
    const size = sizeOf(documentId);
    if (!size) return;
    // Without room the size still goes out as it did for as long as the app is open.
    try { localStorage.setItem(KEY, JSON.stringify([[size, preset], ...stored().filter(([id]) => id !== size)].slice(0, MOST))); } catch { /* kept in memory */ }
  },
});

/** The format of the picture beside it, or the `offered` one where that goes to a printer, which says nothing about a square for the web. */
export const formatBeside = (format: ExportFormat, offered: ExportFormat): ExportFormat => (['jpeg', 'png', 'webp', 'avif'].includes(format) ? format : offered);
/** How a size that never went out goes with the picture beside it: whole, in its own pixels. */
export const firstExportOfSize = ({ background, format, maxBytes, metadataPolicy, quality }: QuickExportPreset, offered: ExportFormat): QuickExportPreset =>
  ({ id: 'last-used', name: 'Last used', background, format: formatBeside(format, offered), metadataPolicy, quality, size: { kind: 'full' }, ...(maxBytes !== undefined ? { maxBytes } : {}) });
