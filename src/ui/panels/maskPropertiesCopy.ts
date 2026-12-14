import { primaryKeyName } from '@/lib/layer/layerMeta';
import { altKeyName, currentPlatformLabel } from '@/lib/shell/shortcutLabels';

/** The mask thumbnail gestures, spelled with the platform's modifier names. */
export function maskPropertiesHint(platform = currentPlatformLabel()): string {
  const alt = altKeyName(platform);
  return alt + '-click: view mask · Shift-click: disable · ' + primaryKeyName(platform) + '-click: selection · ' + alt + '-drag: copy';
}

/** How the modifiers combine when the mask loads as a selection. */
export function maskPropertiesSelectionHint(platform = currentPlatformLabel()): string {
  const alt = altKeyName(platform);
  const primary = primaryKeyName(platform);
  return primary + '+Shift adds; ' + primary + '+' + alt + ' subtracts; ' + primary + '+Shift+' + alt + ' intersects.';
}

export const MASK_PROPERTIES_COPY = {
  properties: 'Mask Properties',
  close: 'Close mask properties',
  maskTarget: 'Paint goes to the mask',
  pixelTarget: 'Paint goes to the pixels',
  invert: 'Invert Mask',
  feather: 'Mask feather (px)',
  density: 'Mask density (%)',
  linked: 'Unlink Mask',
  unlinked: 'Link Mask',
  alone: 'Show Mask Alone',
  overlay: 'Show Mask Overlay',
  copy: 'Copy Mask',
  copyTo: 'Copy mask to layer',
  copyOpen: 'Copy Mask…',
  copyHint: 'Copy replaces the destination’s mask. Undo restores it.',
  copied: (name: string) => 'Mask copied to “' + name + '”. Undo restores it.',
  notCopied: 'The mask wasn’t copied. The destination is locked, changed, or too large.',
  copyFailed: 'The mask couldn’t be copied. The destination layer is unchanged.',
  hint: maskPropertiesHint(),
  selectionHint: maskPropertiesSelectionHint(),
} as const;
