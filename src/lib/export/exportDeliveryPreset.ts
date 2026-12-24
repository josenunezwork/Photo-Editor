import { isRecord } from '@/lib/guards';
import type { ExportFormat } from './exportFormats';
import type { ExportBackground } from './summary';
import { MAX_EXPORT_QUEUE_ITEMS, type ExportWorkspacePreset } from './exportSizePresets';

export type ExportDeliveryCompanion = 'png' | 'jpeg' | 'webp';
export interface ExportDeliveryPreset {
  readonly version: 1;
  readonly companions: readonly ExportDeliveryCompanion[];
  readonly included: readonly boolean[];
  readonly authoredBackground: ExportBackground;
  readonly maxBytes: number | null;
}

const DELIVERY_KEYS = ['version', 'companions', 'included', 'authoredBackground', 'maxBytes'];
const COMPANIONS: readonly ExportDeliveryCompanion[] = ['png', 'jpeg', 'webp'];

/** A delivery record must describe the entire retained queue without dropping an authored choice. */
export function parseExportDeliveryPreset(value: unknown, primary: ExportFormat, sizeCount: number): ExportDeliveryPreset | null {
  if (!isRecord(value) || Object.keys(value).length !== DELIVERY_KEYS.length
    || Object.keys(value).some((key) => !DELIVERY_KEYS.includes(key)) || value.version !== 1
    || !Array.isArray(value.companions) || value.companions.length > 2
    || !Array.isArray(value.included) || sizeCount < 1 || sizeCount > MAX_EXPORT_QUEUE_ITEMS
    || value.included.length !== sizeCount || value.included.some((flag) => typeof flag !== 'boolean')
    || (value.authoredBackground !== 'transparent' && value.authoredBackground !== 'white' && value.authoredBackground !== 'black')
    || (value.maxBytes !== null && (typeof value.maxBytes !== 'number' || !Number.isSafeInteger(value.maxBytes) || value.maxBytes < 1))) return null;
  const companions: ExportDeliveryCompanion[] = [];
  for (const format of value.companions) {
    if (format !== 'png' && format !== 'jpeg' && format !== 'webp') return null;
    if (format === primary || companions.includes(format) || !COMPANIONS.some((entry) => entry === primary)) return null;
    companions.push(format);
  }
  const included: boolean[] = value.included;
  const selectedCount = included.filter(Boolean).length * (companions.length + 1);
  if (selectedCount < 1 || selectedCount > MAX_EXPORT_QUEUE_ITEMS) return null;
  return { version: 1, companions, included: [...included], authoredBackground: value.authoredBackground, maxBytes: value.maxBytes };
}

/** Legacy absence means primary-only, every retained size, and unlimited; it does not rewrite storage. */
export function exportPresetDelivery(preset: ExportWorkspacePreset): ExportDeliveryPreset {
  return preset.delivery ?? {
    version: 1, companions: [], included: preset.sizes.map(() => true),
    authoredBackground: preset.background, maxBytes: null,
  };
}

export function sameExportPresetDelivery(left: ExportDeliveryPreset, right: ExportDeliveryPreset): boolean {
  return left.authoredBackground === right.authoredBackground && left.maxBytes === right.maxBytes
    && left.companions.length === right.companions.length && left.companions.every((format) => right.companions.includes(format))
    && left.included.length === right.included.length && left.included.every((flag, index) => flag === right.included[index]);
}
