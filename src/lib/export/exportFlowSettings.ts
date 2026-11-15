import type { ExportFormat } from './encode';
import type { ExportBackground } from './summary';
import { isRecord } from '@/lib/guards';

export type ExportMetadataPolicy = 'keep' | 'strip-location' | 'strip-all';
export interface ExportFlowSettings {
  quality: number;
  scale: number;
  background: ExportBackground;
  metadataPolicy: ExportMetadataPolicy;
}
const key = (format: ExportFormat) => 'gimpshop:export-last:' + format;

export function loadExportFlowSettings(format: ExportFormat): ExportFlowSettings | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(format)) ?? 'null');
    if (!isRecord(value) || typeof value.quality !== 'number' || !Number.isFinite(value.quality) || value.quality < .01 || value.quality > 1
      || typeof value.scale !== 'number' || !Number.isFinite(value.scale) || value.scale < .01 || value.scale > 8
      || !['transparent', 'white', 'black'].includes(String(value.background))
      || !['keep', 'strip-location', 'strip-all'].includes(String(value.metadataPolicy))) return null;
    return { quality: value.quality, scale: value.scale, background: value.background as ExportBackground, metadataPolicy: value.metadataPolicy as ExportMetadataPolicy };
  } catch { return null; }
}

export function saveExportFlowSettings(format: ExportFormat, settings: ExportFlowSettings): void {
  try { localStorage.setItem(key(format), JSON.stringify(settings)); }
  catch { /* Export remains available when browser settings storage is full or blocked. */ }
}
