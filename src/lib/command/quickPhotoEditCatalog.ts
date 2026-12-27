/**
 * The quick photo edits shared by Search Commands and Ask. Pure metadata and lightweight document
 * admission only — the runner that measures the photo and calls Ask's compiler loads on demand.
 */
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import type { Document } from '@/model/Document';
import { isDefaultBlendIf, type Layer } from '@/model/Layer';
import { normalizeLayerClipping, normalizeLayerParentage } from '@/model/LayerClipping';

export interface QuickPhotoEditSpec {
  readonly id: QuickPhotoEditCommandId;
  readonly title: string;
  /** The wording Ask's local compiler reads so Search and Ask choose the exact same measured amounts and reply. */
  readonly askText: string;
}

export const QUICK_PHOTO_EDITS = [
  { id: 'editor.image.make-it-brighter', title: 'Make It Brighter', askText: 'Make it brighter' },
  { id: 'editor.image.make-it-darker', title: 'Make It Darker', askText: 'Make it darker' },
  { id: 'editor.image.make-it-warmer', title: 'Make It Warmer', askText: 'Make it warmer' },
  { id: 'editor.image.make-it-cooler', title: 'Make It Cooler', askText: 'Make it cooler' },
  { id: 'editor.image.more-color', title: 'More Color', askText: 'More color' },
  { id: 'editor.image.less-color', title: 'Less Color', askText: 'Less color' },
  { id: 'editor.image.more-contrast', title: 'More Contrast', askText: 'More contrast' },
  { id: 'editor.image.make-it-sharper', title: 'Make It Sharper', askText: 'Make it sharper' },
  { id: 'editor.image.make-it-softer', title: 'Make It Softer', askText: 'Make it softer' },
] as const;

export type QuickPhotoEditCommandId = (typeof QUICK_PHOTO_EDITS)[number]['id'];

export type QuickPhotoEditSourceTier = 'S0' | 'S2' | 'S3' | 'S4';

export type QuickPhotoEditDocumentAdmission =
  | Readonly<{ ok: true; tier: QuickPhotoEditSourceTier }>
  | Readonly<{ ok: false; code: 'run-document-missing' | 'run-no-op'; reason: string }>;

const QUICK_EDIT_BY_ID: ReadonlyMap<string, QuickPhotoEditSpec> = new Map(
  QUICK_PHOTO_EDITS.map((entry) => [entry.id, entry]),
);

const QUICK_EDIT_ADMISSION_COPY = {
  noVisibleLayer: 'Nothing visible to edit.',
  lockedLayer: 'Unlock a layer first.',
  unsupportedLayers: 'This document cannot be edited with a quick edit yet.',
  emptySelection: 'The selection is empty.',
} as const;

const isUnit = (value: number): boolean => Number.isFinite(value) && value >= 0 && value <= 1;

function isIdentityRaster(layer: Layer, document: Document): boolean {
  return layer.offset.x === 0 && layer.offset.y === 0 && layer.rotation === 0 && layer.quad === undefined
    && layer.size.w === document.width && layer.size.h === document.height
    && layer.sourceSize.w === document.width && layer.sourceSize.h === document.height;
}

function isLegacyRasterLayer(layer: Layer, document: Document): boolean {
  return layer.type === 'raster' && layer.parentId === null && !layer.clipToBelow
    && layer.adjustmentScope === 'backdrop' && layer.blendMode === 'normal' && layer.visible
    && layer.smartObject === undefined && layer.text === undefined && layer.vector === undefined
    && layer.styles.length === 0 && isDefaultBlendIf(layer.blendIf)
    && isUnit(layer.opacity) && typeof layer.hasMask === 'boolean'
    && typeof layer.maskEnabled === 'boolean' && typeof layer.maskLinked === 'boolean'
    && isIdentityRaster(layer, document);
}

/**
 * Single source of truth for quick photo edit document eligibility, shared by menu availability
 * (`quickPhotoEditCommands.ts`) and runtime execution (`quickPhotoEdit.ts`). Mirrors Ask's S0–S4
 * graph admission without pulling Ask's chunks into start-up.
 */
export function admitQuickPhotoEditDocument(document: Document | null): QuickPhotoEditDocumentAdmission {
  if (!document) {
    return { ok: false, code: 'run-document-missing', reason: menuCommandsCopy.openOrCreateDocument };
  }
  if (
    !document.id
    || !Number.isSafeInteger(document.width) || document.width <= 0
    || !Number.isSafeInteger(document.height) || document.height <= 0
    || !Number.isSafeInteger(document.revision) || document.revision < 0
    || !Number.isFinite(document.dpi) || document.dpi <= 0
    || !Array.isArray(document.layers)
    || !Array.isArray(document.guides)
  ) {
    return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.unsupportedLayers };
  }
  if (document.layers.length === 0 || document.layers.every((layer) => !layer.visible)) {
    return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.noVisibleLayer };
  }
  if (document.layers.every((layer) => layer.locked) || (document.layers.length === 1 && document.layers[0]!.locked)) {
    return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.lockedLayer };
  }
  if (document.selection && !document.selection.bounds) {
    return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.emptySelection };
  }
  if (Object.keys(document.lutAssets).length !== 0) {
    return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.unsupportedLayers };
  }

  const ids = new Set<string>();
  for (const layer of document.layers) {
    if (!layer || typeof layer.id !== 'string' || layer.id.length === 0 || ids.has(layer.id)) {
      return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.unsupportedLayers };
    }
    ids.add(layer.id);
    if (!['raster', 'group', 'adjustment'].includes(layer.type) || !isUnit(layer.opacity)
      || typeof layer.locked !== 'boolean' || typeof layer.visible !== 'boolean') {
      return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.unsupportedLayers };
    }
    for (const effect of layer.effects) {
      if (!effect.id || ids.has(effect.id)) {
        return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.unsupportedLayers };
      }
      ids.add(effect.id);
    }
  }
  if (document.activeLayerId !== null && !ids.has(document.activeLayerId)) {
    return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.unsupportedLayers };
  }
  const normalized = normalizeLayerClipping(normalizeLayerParentage(document.layers));
  if (normalized.length !== document.layers.length || normalized.some((layer, index) => layer !== document.layers[index])) {
    return { ok: false, code: 'run-no-op', reason: QUICK_EDIT_ADMISSION_COPY.unsupportedLayers };
  }

  const base = document.layers[0]!;
  if (document.layers.length === 1 && isLegacyRasterLayer(base, document) && !base.hasMask && base.opacity === 1) {
    return { ok: true, tier: base.effects.length === 0 ? 'S0' : 'S2' };
  }
  if (document.layers.length === 2 && !base.hasMask && base.opacity === 1
    && document.layers.every((layer) => isLegacyRasterLayer(layer, document))) {
    return { ok: true, tier: 'S3' };
  }
  return { ok: true, tier: 'S4' };
}

export function quickPhotoEditSpec(id: string): QuickPhotoEditSpec | undefined {
  return QUICK_EDIT_BY_ID.get(id);
}

export function isQuickPhotoEditCommandId(id: string): id is QuickPhotoEditCommandId {
  return QUICK_EDIT_BY_ID.has(id);
}
