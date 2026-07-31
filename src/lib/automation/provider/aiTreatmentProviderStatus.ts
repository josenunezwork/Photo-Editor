import { isRecord } from '@/lib/guards';

/**
 * The only editor-status shape the external AI Treatment planner may receive.
 * This copies no source values other than the explicit primitive allowlist.
 */
export interface AiTreatmentProviderStatus {
  document: { height: number; width: number } | null;
  hasDocument: boolean;
  selection: { active: boolean; feather: number; height: number; width: number } | null;
  structure: {
    effectCount: number;
    groupCount: number;
    hiddenLayerCount: number;
    layerCount: number;
    lockedLayerCount: number;
    maskCount: number;
    styleCount: number;
    visibleLayerCount: number;
  };
}

function nonNegativeFiniteNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function finiteDimension(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function boolean(value: unknown): boolean {
  return value === true;
}

/** Fail closed to a fixed DTO when browser automation yields malformed status. */
export function aiTreatmentProviderStatus(rawStatus: unknown): AiTreatmentProviderStatus {
  const status = isRecord(rawStatus) ? rawStatus : {};
  const document = isRecord(status.document) ? status.document : null;
  const selection = isRecord(status.selection) ? status.selection : null;
  const structure = isRecord(status.structure) ? status.structure : {};
  const hasDocument = boolean(status.hasDocument) && document !== null;

  return {
    document: hasDocument ? {
      height: finiteDimension(document.height),
      width: finiteDimension(document.width),
    } : null,
    hasDocument,
    selection: selection ? {
      active: boolean(selection.active),
      feather: nonNegativeFiniteNumber(selection.feather),
      height: finiteDimension(selection.height),
      width: finiteDimension(selection.width),
    } : null,
    structure: {
      effectCount: nonNegativeFiniteNumber(structure.effectCount),
      groupCount: nonNegativeFiniteNumber(structure.groupCount),
      hiddenLayerCount: nonNegativeFiniteNumber(structure.hiddenLayerCount),
      layerCount: nonNegativeFiniteNumber(structure.layerCount),
      lockedLayerCount: nonNegativeFiniteNumber(structure.lockedLayerCount),
      maskCount: nonNegativeFiniteNumber(structure.maskCount),
      styleCount: nonNegativeFiniteNumber(structure.styleCount),
      visibleLayerCount: nonNegativeFiniteNumber(structure.visibleLayerCount),
    },
  };
}
