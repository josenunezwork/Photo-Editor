import { primaryKeyName } from '@/lib/layer/layerPanelMeta';
import { altKeyName, currentPlatformLabel } from '@/lib/shell/shortcutLabels';

/** What the mask thumbnail does with each modifier, spelled with the platform's key names. */
export function maskThumbnailGestures(platform = currentPlatformLabel()): readonly (readonly [gesture: string, result: string])[] {
  const alt = altKeyName(platform);
  const primary = primaryKeyName(platform);
  return [
    ['Click', 'Paint on the mask'],
    ['Shift-click', 'Turn the mask off or on'],
    [alt + '-click', 'View the mask alone'],
    [alt + '-drag', 'Copy to another layer'],
    [primary + '-click', 'Load as a selection'],
    [primary + '+Shift-click', 'Add to the selection'],
    [primary + '+' + alt + '-click', 'Subtract from it'],
    [primary + '+Shift+' + alt + '-click', 'Intersect with it'],
  ];
}

export const MASK_PROPERTIES_COPY = {
  properties: 'Mask Properties',
  close: 'Close mask properties',
  maskTarget: 'Paint goes to the mask',
  pixelTarget: 'Paint goes to the pixels',
  /** An adjustment layer or a group has no pixels of its own. */
  noPixels: 'Choose the mask to paint on it',
  actions: 'Mask actions',
  edits: 'Mask settings',
  off: 'Mask is off',
  enable: 'Enable Mask',
  turnOff: 'Turn Mask Off',
  invert: 'Invert Mask',
  feather: 'Mask feather (px)',
  density: 'Mask density (%)',
  linked: 'Unlink Mask',
  unlinked: 'Link Mask',
  view: 'Mask view',
  photo: 'Photo',
  photoHint: 'The photo with the mask applied',
  alone: 'Alone',
  aloneHint: 'The mask in black and white: black is hidden',
  overlay: 'Overlay',
  overlayHint: 'The photo with hidden areas in color',
  copy: 'Copy Mask',
  copyTo: 'Copy mask to layer',
  copyOpen: 'Copy Mask…',
  copyHint: 'Copy replaces the destination’s mask. Undo restores it.',
  copied: (name: string) => 'Mask copied to “' + name + '”. Undo restores it.',
  notCopied: 'The mask wasn’t copied. The destination is locked, changed, or too large.',
  copyFailed: 'The mask couldn’t be copied. The destination layer is unchanged.',
  gesturesOpen: 'Thumbnail shortcuts',
  gestures: maskThumbnailGestures(),
} as const;
