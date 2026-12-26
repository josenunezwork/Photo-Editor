/**
 * Plain-words summary of what a flat TIFF export will leave out for THIS document
 * and chosen export scope. Every line appears only when that feature is actually dropped.
 */
import { isPhotoFrame } from '@/lib/layer/photoFrame';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { isDefaultBlendIf, type Layer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';

export interface TiffExportLossOptions {
  /** True when the 16-bit toggle is visible and enabled in the dialog. */
  readonly canChoose16Bit?: boolean;
  /** True in Essentials when 16-bit export is available behind "More options". */
  readonly openMoreOptionsFor16Bit?: boolean;
  readonly exportScope?: 'document' | 'selection' | 'active-layer';
  readonly activeLayerId?: string | null;
}

function isNonSrgbEmbeddedProfile(document: Pick<Document, 'colorSettings' | 'embeddedColorProfile'>): string | null {
  if (!document.embeddedColorProfile && document.colorSettings.sourceProfile.source !== 'embedded') return null;
  const name = document.colorSettings.sourceProfile.name.trim();
  if (/^srgb\b/i.test(name)) return null;
  return name || 'embedded color profile';
}

function scopedLayersForTiff(document: Document, scope: 'document' | 'selection' | 'active-layer', activeLayerId?: string | null): readonly Layer[] {
  if (scope !== 'active-layer') return document.layers;
  const targetId = activeLayerId ?? document.activeLayerId;
  const active = targetId ? document.layers.find((layer) => layer.id === targetId) : undefined;
  if (!active) return [];
  if (active.type !== 'group') return [active];
  const included = new Set<string>([active.id]);
  let added = true;
  while (added) {
    added = false;
    for (const layer of document.layers) {
      if (layer.parentId && included.has(layer.parentId) && !included.has(layer.id)) {
        included.add(layer.id);
        added = true;
      }
    }
  }
  return document.layers.filter((layer) => included.has(layer.id));
}

export function tiffExportLossNotes(
  document: Document | null,
  savedSelections: readonly SavedSelection[],
  bitDepth: 8 | 16,
  options: TiffExportLossOptions = {},
): string[] {
  if (!document) return [];
  const scope = options.exportScope ?? 'document';
  const canChoose16Bit = options.canChoose16Bit ?? true;
  const layers = scopedLayersForTiff(document, scope, options.activeLayerId);
  const notes: string[] = [];

  const hasMultipleOrGroups = scope === 'active-layer'
    ? layers.length > 1 || layers.some((layer) => layer.type === 'group')
    : layers.length > 1 || layers.some((layer) => layer.type === 'group' || !layer.visible);
  if (hasMultipleOrGroups) {
    notes.push('Layers and groups are flattened into one image.');
  }
  if (layers.some((layer) => layer.hasMask)) {
    notes.push('Layer masks are applied and can no longer be edited.');
  }
  if (layers.some((layer) => layer.type === 'adjustment' || layer.effects.length > 0)) {
    notes.push('Adjustments and filters are applied and can no longer be edited.');
  }
  if (layers.some((layer) => Boolean(layer.text))) {
    notes.push('Text becomes pixels and can no longer be edited.');
  }
  const hasPhotoFrames = layers.some(isPhotoFrame);
  const hasPlainShapes = layers.some((layer) => Boolean(layer.vector) && !isPhotoFrame(layer));
  if (hasPhotoFrames && hasPlainShapes) {
    notes.push('Shapes and photo frames become pixels and can no longer be edited.');
  } else if (hasPhotoFrames) {
    notes.push('Photo frames become pixels and will no longer work as frames.');
  } else if (hasPlainShapes) {
    notes.push('Shapes become pixels and can no longer be edited.');
  }
  if (layers.some((layer) => layer.styles.length > 0)) {
    notes.push('Layer effects are applied and can no longer be edited.');
  }
  if (layers.some((layer) => Boolean(layer.smartObject))) {
    notes.push('Smart Objects are flattened without their embedded originals.');
  }
  if (!hasMultipleOrGroups && layers.some((layer) => !isDefaultBlendIf(layer.blendIf) || Boolean(layer.quad) || Math.abs(layer.rotation) > 1e-6)) {
    notes.push('Layer transforms and blending ranges are baked into the image.');
  }

  if (scope !== 'active-layer') {
    if (document.guides.length > 0) {
      notes.push(`${countNoun(document.guides.length, 'guide')} will be left out.`);
    }
    if (scope === 'document' && document.selection) {
      notes.push('The active selection will be left out.');
    }
    if (savedSelections.length > 0) {
      notes.push(`${countNoun(savedSelections.length, 'saved selection')} will be left out.`);
    }
    if (document.annotations.length > 0) {
      notes.push(`${countNoun(document.annotations.length, 'pinned note')} will be left out.`);
    }
    if (document.layoutFrames.length > 0) {
      notes.push(`${countNoun(document.layoutFrames.length, 'layout frame')} will be left out.`);
    }
    if (document.sizeLink) {
      notes.push('Links to other canvas sizes will be left out.');
    }
  }

  if (document.bitDepth === 16 && bitDepth === 8) {
    notes.push(
      canChoose16Bit
        ? '16-bit color is reduced to 8 bits per channel. Choose 16-bit to keep it.'
        : options.openMoreOptionsFor16Bit
          ? '16-bit color is reduced to 8 bits per channel. Open More options to export 16-bit.'
          : '16-bit color is reduced to 8 bits per channel.',
    );
  }
  const profileName = isNonSrgbEmbeddedProfile(document);
  if (profileName) {
    notes.push(`Color profile (${profileName}) is converted to sRGB.`);
  }
  return notes;
}
