/**
 * Document- and layer-level loss warnings shared by PSD, OpenRaster, and SVG exports.
 * Each warning is emitted in plain words and ONLY when the document actually carries that feature.
 */
import { isPhotoFrame } from '@/lib/layer/photoFrame';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import type { Layer, LayerStyleType } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';

export interface InterchangeLossWarning {
  readonly code: string;
  readonly message: string;
  readonly severity: 'lossy';
  readonly layerId?: string;
  readonly layerName?: string;
}

/** Fixed paint order Photoshop uses for layer effects (bottom to top). */
const PSD_STYLE_ORDER: Readonly<Record<LayerStyleType, number>> = {
  'drop-shadow': 0,
  'outer-glow': 1,
  'gradient-overlay': 2,
  'color-overlay': 3,
  'inner-glow': 4,
  'inner-shadow': 5,
  stroke: 6,
  'bevel-emboss': 7,
};

/** True when a raster layer has enabled styles whose relative order differs from Photoshop's fixed paint order. */
export function layerStyleOrderDiffersFromPsd(layer: Pick<Layer, 'styles'>): boolean {
  let highestRank = -1;
  for (const style of layer.styles ?? []) {
    if (!style.enabled) continue;
    const rank = PSD_STYLE_ORDER[style.type];
    if (rank < highestRank) return true;
    highestRank = rank;
  }
  return false;
}

function hasEmbeddedProfile(document: Pick<Document, 'embeddedColorProfile' | 'colorSettings'>): boolean {
  return Boolean(document.embeddedColorProfile || document.colorSettings.sourceProfile.source === 'embedded');
}

export function photoshopDocumentLossWarnings(
  document: Pick<Document, 'bitDepth' | 'sizeLink'>,
  savedSelections: readonly SavedSelection[] | undefined,
): InterchangeLossWarning[] {
  const warnings: InterchangeLossWarning[] = [];
  if (savedSelections && savedSelections.length > 0) {
    warnings.push({
      code: 'saved-selections-not-exported',
      message: `${countNoun(savedSelections.length, 'saved selection')} will not be saved in the PSD file.`,
      severity: 'lossy',
    });
  }
  if (document.bitDepth === 16) {
    warnings.push({
      code: 'bit-depth-reduced',
      message: '16-bit color is saved as 8-bit in PSD files.',
      severity: 'lossy',
    });
  }
  if (document.sizeLink) {
    warnings.push({
      code: 'size-link-not-exported',
      message: 'Links to other canvas sizes are not saved in PSD files.',
      severity: 'lossy',
    });
  }
  return warnings;
}

export function photoshopLayerExtraLossWarnings(layer: Layer): InterchangeLossWarning[] {
  const warnings: InterchangeLossWarning[] = [];
  if (layer.hasMask && !layer.maskLinked) {
    warnings.push({
      code: 'mask-unlink-not-exported',
      layerId: layer.id,
      layerName: layer.name,
      message: `Unlinked mask on “${layer.name}” becomes linked to its layer in PSD files.`,
      severity: 'lossy',
    });
  }
  if (layer.type === 'raster' && layer.effects.length > 0 && !layer.effects.some((effect) => effect.enabled)) {
    warnings.push({
      code: 'disabled-effects-not-exported',
      layerId: layer.id,
      layerName: layer.name,
      message: `Disabled adjustments on “${layer.name}” are not saved in PSD files.`,
      severity: 'lossy',
    });
  }
  if (isPhotoFrame(layer)) {
    warnings.push({
      code: 'photo-frame-rasterized',
      layerId: layer.id,
      layerName: layer.name,
      message: `Photo frame “${layer.name}” becomes a plain image layer and will no longer work as a frame.`,
      severity: 'lossy',
    });
  }
  if (layer.type === 'raster' && layerStyleOrderDiffersFromPsd(layer)) {
    warnings.push({
      code: 'layer-style-order-changed',
      layerId: layer.id,
      layerName: layer.name,
      message: `Layer effects on “${layer.name}” are saved in Photoshop’s fixed order, so overlapping effects may look different.`,
      severity: 'lossy',
    });
  }
  return warnings;
}

export function openRasterDocumentLossWarnings(
  document: Pick<Document, 'bitDepth' | 'colorSettings' | 'embeddedColorProfile' | 'sizeLink'>,
  savedSelections: readonly SavedSelection[] | undefined,
): InterchangeLossWarning[] {
  const warnings: InterchangeLossWarning[] = [];
  if (savedSelections && savedSelections.length > 0) {
    warnings.push({
      code: 'saved-selections-not-exported',
      message: `${countNoun(savedSelections.length, 'saved selection')} will not be saved in the OpenRaster file.`,
      severity: 'lossy',
    });
  }
  if (document.bitDepth === 16) {
    warnings.push({
      code: 'bit-depth-reduced',
      message: '16-bit color is saved as 8-bit in OpenRaster files.',
      severity: 'lossy',
    });
  }
  if (hasEmbeddedProfile(document)) {
    warnings.push({
      code: 'icc-profile-not-exported',
      message: 'The embedded color profile is not saved in OpenRaster files.',
      severity: 'lossy',
    });
  }
  if (document.sizeLink) {
    warnings.push({
      code: 'size-link-not-exported',
      message: 'Links to other canvas sizes are not saved in OpenRaster files.',
      severity: 'lossy',
    });
  }
  return warnings;
}

export function openRasterLayerExtraLossWarnings(layer: Layer): InterchangeLossWarning[] {
  if (!isPhotoFrame(layer)) return [];
  return [{
    code: 'photo-frame-rasterized',
    layerId: layer.id,
    layerName: layer.name,
    message: `Photo frame “${layer.name}” becomes a plain image layer and will no longer work as a frame.`,
    severity: 'lossy',
  }];
}

export function svgDocumentLossWarnings(
  document: Document,
  savedSelections: readonly SavedSelection[] | undefined,
  only: ReadonlySet<string> | undefined,
): InterchangeLossWarning[] {
  const warnings: InterchangeLossWarning[] = [];
  if (!only) {
    if (document.guides.length > 0) {
      warnings.push({
        code: 'guides-not-exported',
        message: `${countNoun(document.guides.length, 'guide')} will not be saved in the SVG file.`,
        severity: 'lossy',
      });
    }
    if (document.selection) {
      warnings.push({
        code: 'selection-not-exported',
        message: 'The active selection is not saved in SVG files.',
        severity: 'lossy',
      });
    }
    if (savedSelections && savedSelections.length > 0) {
      warnings.push({
        code: 'saved-selections-not-exported',
        message: `${countNoun(savedSelections.length, 'saved selection')} will not be saved in the SVG file.`,
        severity: 'lossy',
      });
    }
    if (document.annotations.length > 0) {
      warnings.push({
        code: 'annotations-not-exported',
        message: `${countNoun(document.annotations.length, 'pinned note')} will not be saved in the SVG file.`,
        severity: 'lossy',
      });
    }
    if (document.layoutFrames.length > 0) {
      warnings.push({
        code: 'layout-frames-not-exported',
        message: `${countNoun(document.layoutFrames.length, 'layout frame')} will not be saved in the SVG file.`,
        severity: 'lossy',
      });
    }
    if (document.sizeLink) {
      warnings.push({
        code: 'size-link-not-exported',
        message: 'Links to other canvas sizes are not saved in SVG files.',
        severity: 'lossy',
      });
    }
  }
  if (document.bitDepth === 16) {
    warnings.push({
      code: 'bit-depth-reduced',
      message: '16-bit color is saved as 8-bit in SVG files.',
      severity: 'lossy',
    });
  }
  if (hasEmbeddedProfile(document)) {
    warnings.push({
      code: 'icc-profile-not-exported',
      message: 'The embedded color profile is not saved in SVG files.',
      severity: 'lossy',
    });
  }
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const isIncluded = (layer: Layer): boolean => {
    if (!layer.visible) return false;
    if (!only) return true;
    for (let cursor: Layer | undefined = layer; cursor; cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined) {
      if (only.has(cursor.id)) return true;
    }
    return false;
  };
  for (const layer of document.layers) {
    if (!isIncluded(layer)) continue;
    if (layer.smartObject) {
      warnings.push({
        code: 'smart-object-rasterized-on-export',
        layerId: layer.id,
        layerName: layer.name,
        message: `Smart Object “${layer.name}” becomes a plain picture without its embedded original.`,
        severity: 'lossy',
      });
    }
    if (isPhotoFrame(layer)) {
      warnings.push({
        code: 'photo-frame-rasterized',
        layerId: layer.id,
        layerName: layer.name,
        message: `Photo frame “${layer.name}” becomes a picture and will no longer work as a frame.`,
        severity: 'lossy',
      });
    }
  }
  return warnings;
}
