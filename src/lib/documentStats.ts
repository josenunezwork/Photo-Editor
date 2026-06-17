import type { Document } from '@/model/Document';
import type { HistoryState } from '@/state/history';

const RGBA16F_BYTES_PER_PIXEL = 8;
const MASK_BYTES_PER_PIXEL = 1;

export function estimateDocumentMemoryBytes(document: Document | null, history?: HistoryState): number {
  if (!document) {
    return 0;
  }

  let bytes = 0;

  for (const layer of document.layers) {
    if (layer.type === 'raster') {
      bytes += layer.size.w * layer.size.h * RGBA16F_BYTES_PER_PIXEL;
    }

    if (layer.hasMask) {
      bytes += layer.size.w * layer.size.h * MASK_BYTES_PER_PIXEL;
    }
  }

  if (document.selection) {
    bytes += document.selection.width * document.selection.height * MASK_BYTES_PER_PIXEL;
  }

  return bytes + (history?.estimatedMemoryBytes ?? 0);
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value >= 10 || unitIndex === 0 ? Math.round(value).toString() : value.toFixed(1)} ${units[unitIndex]}`;
}
