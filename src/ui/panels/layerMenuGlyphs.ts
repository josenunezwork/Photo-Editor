import type { LucideIcon } from 'lucide-react';

import { Trash2 } from '@/ui/icons/startupIcons';
import { Shapes } from '@/ui/icons/toolIcons';
import { Adjustment, FillAndStroke, Hidden, Reset, ShowOnlyThis, Shown } from '@/ui/icons/glyphs/correct';
import { CropToCanvas, FillCanvas, FillSelection, FitToSelection, LayerLabel, SmartObject, StampVisible, TransformLayer } from '@/ui/icons/glyphs/extra-slim-layers';
import { Copy, Paste } from '@/ui/icons/glyphs/file';
import {
  AlignLayers, AllLayers, ClipToBelow, DuplicateLayer, GroupLayers, LayerStyle, Locked, MergeDown, MergeVisible, PutBehind, Rasterize, ReleaseClip, RenameLayer, Unlocked,
} from '@/ui/icons/glyphs/layer';
import { ApplyMask, CopyMask, DeleteMask, HideAllMask, HideSelectionMask, InvertMask, Mask, MaskFromSelection, MaskLinked, MaskOff, MaskUnlinked, RevealAllMask, ViewMaskOverlay } from '@/ui/icons/glyphs/mask';
import { Lighten } from '@/ui/icons/glyphs/option';
import { FitToCanvas, FitView, FlipHorizontal, FlipVertical, RotateLeft, RotateRight } from '@/ui/icons/glyphs/place';
import { CropToSelection, Feather, RefineEdge, Selection, ToSelection } from '@/ui/icons/glyphs/selection';
import { CopyAsCode, EditText } from '@/ui/icons/glyphs/text';

/**
 * The marks of the Layers right-click menu, by action id, and by name for a row that opens a submenu.
 * It names glyphs from most families, so the panel fetches it when a pointer or the keyboard first reaches it.
 */
const GLYPHS: Readonly<Partial<Record<string, LucideIcon>>> = {
  rename: RenameLayer, 'rename-selected': RenameLayer, duplicate: DuplicateLayer, 'copy-pixels': Copy, 'merge-down': MergeDown, 'merge-layers': MergeDown,
  'merge-visible': MergeVisible, 'stamp-visible': StampVisible, 'flatten-image': MergeVisible, 'convert-smart-object': SmartObject, 'rasterize-smart-object': Rasterize, delete: Trash2, solo: ShowOnlyThis, 'show-all': AllLayers, 'put-behind': PutBehind, 'edit-light': Lighten, group: GroupLayers,
  'fit-layer-view': FitView, 'fit-layer-canvas': FitToCanvas, 'fit-layer-selection': FitToSelection,
  'fill-layer-canvas': FillCanvas, 'fill-layer-selection': FillSelection, 'crop-layer-canvas': CropToCanvas, 'crop-layer-selection': CropToSelection,
  'reset-layer-transform': Reset, 'rotate-layer-90-ccw': RotateLeft, 'rotate-layer-90-cw': RotateRight,
  'flip-layer-horizontal': FlipHorizontal, 'flip-layer-vertical': FlipVertical,
  'mask-white': RevealAllMask, 'mask-black': HideAllMask, 'mask-selection': MaskFromSelection, 'mask-selection-inverted': HideSelectionMask, 'mask-toggle': MaskOff, 'mask-invert': InvertMask,
  'mask-select-replace': ToSelection, 'mask-copy': CopyMask, 'mask-paste': Paste, 'mask-feather': Feather, 'mask-refine': RefineEdge,
  'mask-alone': Mask, 'mask-overlay': ViewMaskOverlay, 'mask-apply': ApplyMask, 'mask-delete': DeleteMask,
  'style-add-soft-shadow': LayerStyle, 'style-add-stroke': FillAndStroke, 'style-add-outer-glow': Lighten, 'style-copy': Copy, 'style-paste': Paste, 'adjustments-copy': Copy, 'adjustments-paste': Paste,
};
const SUBMENU_GLYPHS: Readonly<Partial<Record<string, LucideIcon>>> = {
  'Adjustment Scope': Adjustment, Adjustments: Adjustment, Transform: TransformLayer, 'Align & Snap': AlignLayers, Selection, Text: EditText, Vector: Shapes,
  'Copy as Code': CopyAsCode, Groups: GroupLayers, Masks: Mask, 'Layer Styles': LayerStyle,
};

/** A row that turns something on or off shows what pressing it gives. */
export function layerMenuGlyph(row: { action?: string; children?: unknown; label: string }): LucideIcon | undefined {
  if (row.children) return SUBMENU_GLYPHS[row.label] ?? (row.label.startsWith('Label') ? LayerLabel : undefined);
  switch (row.action) {
    case 'lock': return row.label.startsWith('Unlock') ? Unlocked : Locked;
    case 'visibility': case 'style-visibility': return row.label.startsWith('Hide') ? Hidden : Shown;
    case 'clipping-toggle': return row.label.startsWith('Release') ? ReleaseClip : ClipToBelow;
    case 'mask-link': return row.label.startsWith('Unlink') ? MaskUnlinked : MaskLinked;
    default: return row.action ? GLYPHS[row.action] : undefined;
  }
}
