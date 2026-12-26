import type { LucideIcon } from 'lucide-react';

import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { Adjustment, AutoColor, AutoContrast, AutoWhiteBalance, FillAndStroke, Hidden, Look, Shown } from '@/ui/icons/glyphs/correct';
import { Copy, Export, SaveProject } from '@/ui/icons/glyphs/file';
import { ContactShadow, DuplicateLayer, GroupLayers, Locked, MergeDown, NewLayer, NewText, PlaceImage, Rasterize, Unlocked } from '@/ui/icons/glyphs/layer';
import { MaskFromSelection } from '@/ui/icons/glyphs/mask';
import { MendAdd } from '@/ui/icons/glyphs/mend';
import { CenterOnCanvas, FitToCanvas, FitView, ScreenshotFrame, ShopReady } from '@/ui/icons/glyphs/place';
import {
  BorderSelection, CropToSelection, Deselect, Feather, FillFromAround, GrowSelection, InvertSelection, RefineEdge, SelectionToLayer, ShrinkSelection,
  SelectSubject, SmoothSelection, ToSelection, TransformSelection,
} from '@/ui/icons/glyphs/selection';
import { CopyAsCode, EditText } from '@/ui/icons/glyphs/text';
import { PaintBucket, TransformBox } from '@/ui/icons/toolIcons';

export const BADGE_WORDS_ID = 'strip.edit-badge-words';
export const COPY_SELECTED_ID = 'strip.copy-selected-pixels';
export const MEND_SELECTION_ID = 'strip.mend-selection';
export const SHOP_READY_ID = 'strip.make-shop-ready';
export const SCREENSHOT_ID = 'strip.make-presentable';

/** From the family files, never from `commandGlyphs`: the strip loads at start-up and that file names the whole set. */
const STEP_GLYPHS: Readonly<Partial<Record<string, LucideIcon>>> = {
  [BADGE_WORDS_ID]: EditText,
  [COPY_SELECTED_ID]: Copy,
  [MEND_SELECTION_ID]: MendAdd,
  'editor.edit.content-aware-fill': FillFromAround,
  'editor.edit.fill': PaintBucket,
  'editor.edit.free-transform': TransformBox,
  'editor.file.export-as': Export,
  'editor.file.place-as-layer': PlaceImage,
  'editor.file.quick-export-png': Export,
  'editor.file.save-project': SaveProject,
  'editor.image.auto-color': AutoColor,
  'editor.image.auto-contrast': AutoContrast,
  'editor.image.auto-white-balance': AutoWhiteBalance,
  'editor.image.crop-to-selection': CropToSelection,
  [SHOP_READY_ID]: ShopReady,
  [SCREENSHOT_ID]: ScreenshotFrame,
  'editor.layer.add-contact-shadow': ContactShadow,
  'editor.layer.add-mask-from-selection': MaskFromSelection,
  'editor.layer.add-text-layer': NewText,
  'editor.layer.center-layer-in-canvas': CenterOnCanvas,
  'editor.layer.center-text-in-canvas': CenterOnCanvas,
  'editor.layer.copy-text-html-and-css': CopyAsCode,
  'editor.layer.duplicate-layer': DuplicateLayer,
  'editor.layer.fit-layer-to-canvas': FitToCanvas,
  'editor.layer.fit-text-to-canvas': FitToCanvas,
  'editor.layer.duplicate-selected-layers': DuplicateLayer,
  'editor.layer.group-selected-layers': GroupLayers,
  'editor.layer.layer-via-copy': SelectionToLayer,
  'editor.layer.merge-layers': MergeDown,
  'editor.layer.new-layer': NewLayer,
  'editor.layer.rasterize-vector-layer': Rasterize,
  'editor.layer.toggle-layer-lock': Unlocked,
  'editor.layer.vector-path-to-selection': ToSelection,
  'editor.select.border': BorderSelection,
  'editor.select.feather': Feather,
  'editor.select.grow': GrowSelection,
  'editor.select.invert': InvertSelection,
  'editor.select.none': Deselect,
  'editor.select.refine-edge': RefineEdge,
  'editor.select.shrink': ShrinkSelection,
  'editor.select.smooth': SmoothSelection,
  'editor.select.subject': SelectSubject,
  'editor.select.transform-selection': TransformSelection,
  'editor.view.fit-on-screen': FitView,
  'editor.view.fit-selection': FitView,
  'preset:look:vivid': Look,
  'tool:bucket': PaintBucket,
};

/** One command opens the Adjust panel for text, a shape and an adjustment; what it edits picks the drawing. */
const EDITED_GLYPHS = { adjustment: Adjustment, shape: FillAndStroke, text: EditText } as const;

/** The drawing for a next step, or nothing where only words can say it. */
export function stepGlyph(suggestion: Pick<ContextualCommandSuggestion, 'edits'> & { readonly command: { readonly id: string; readonly title: string } }): LucideIcon | undefined {
  const { id, title } = suggestion.command;
  // These two turn into their opposite, and the drawing with them.
  if (id === 'editor.layer.toggle-selected-layers') return title.startsWith('Show') ? Shown : Hidden;
  if (id === 'editor.layer.toggle-selected-layer-locks') return title.startsWith('Unlock') ? Unlocked : Locked;
  return suggestion.edits ? EDITED_GLYPHS[suggestion.edits] : STEP_GLYPHS[id];
}
