import { layerMaskApplyDisabledReason } from '@/lib/layer/layerMaskActions';
import type { Layer } from '@/model/Layer';

/**
 * Exactly what the dispatcher reads. Named one binding at a time on purpose: a
 * catch-all bag — or the document itself — would hide which values a reason
 * depends on, and would hide them from `MenuBar.memoDeps.test.ts`, which
 * requires every binding the menu memo captures to appear by name in that
 * memo's dependency array.
 */
export interface PaletteDisabledReasonContext {
  /** Reasons branch on the active layer's type, lock, text content, and mask. */
  activeLayer: Layer | null;
  /** `croppedLayerRefusal` for each Crop Layer target; null when the crop would change the layer. */
  cropCanvasReason: string | null;
  cropSelectionReason: string | null;
  /** Only the active group's presence is consulted, never its identity. */
  hasActiveGroup: boolean;
  hasDocument: boolean;
  hasRasterBelow: boolean;
  hasSelection: boolean;
  /** `layerMergeDownActionMeta(...).disabledReason`, which may be absent. */
  mergeDownReason: string | undefined;
}

// Content-Aware Fill / Smooth Fill have a dedicated branch below (they also
// require a raster layer), so they are intentionally not in this set.
const selectionRequiredPaletteCommands = new Set(['Crop to Selection', 'Feather', 'Grow', 'Shrink', 'Border']);

/**
 * The sentence shown when a menu or palette command is disabled. Pure and
 * table-driven: the same arguments always yield the same string, so the menu
 * tree stays a function of the context above and of nothing else.
 *
 * Branch order is load-bearing — an earlier title match wins over the later
 * menu-wide fallbacks — so branches must not be reordered or sorted.
 */
export function paletteDisabledReason(menuLabel: string, title: string, ctx: PaletteDisabledReasonContext): string {
  const { activeLayer, cropCanvasReason, cropSelectionReason, hasActiveGroup, hasDocument, hasRasterBelow, hasSelection, mergeDownReason } = ctx;

  const documentReason = 'Open or create a document first';
  const layerReason = 'Select a layer first';
  const nonGroupLayerReason = 'Select a non-group layer first';
  const selectionReason = 'Make a selection first (M)';
  // Only the final `return` uses this: every branch above names what is missing.
  const fallbackReason = 'Not available right now';

  if (title.startsWith('Undo') || title === 'Step Backward') {
    return 'Nothing to undo';
  }

  if (title.startsWith('Redo') || title === 'Step Forward') {
    return 'Nothing to redo';
  }

  if (title === 'Clear History') {
    return 'No undo or redo history';
  }

  if (title === 'Reset Workspace') {
    return 'Workspace already matches the default layout';
  }

  if (title === 'Collapse All Panels') {
    return 'All panels are already collapsed';
  }

  if (title === 'Expand All Panels') {
    return 'All panels are already expanded';
  }

  if (title.startsWith('Focus ') && title.endsWith(' Panel')) {
    return title.replace(/^Focus /, '') + ' is already focused';
  }

  // "Cut Pixels at 75%" and its siblings share Cut Pixels' predicate, so they
  // share its reasons.
  if (title === 'Cut Pixels' || /^Cut Pixels at \d+%$/.test(title)) {
    if (!activeLayer) {
      return 'Select an unlocked raster layer first';
    }

    if (activeLayer.type !== 'raster') {
      return 'Select a raster layer first';
    }

    if (activeLayer.locked) {
      return 'Unlock the active raster layer first';
    }

    return 'Select an unlocked raster layer first';
  }

  if (title === 'Copy Composite' || /^Copy Composite at \d+%$/.test(title)) {
    return documentReason;
  }

  if (title === 'Free Transform') {
    return layerReason;
  }

  if (title === 'Replace Contents') {
    if (!hasDocument) {
      return 'Open or create a document before replacing contents';
    }

    if (!activeLayer || activeLayer.type !== 'raster') {
      return 'Select a raster layer before replacing contents';
    }

    if (activeLayer.locked) {
      return 'Unlock the active raster layer before replacing contents';
    }

    return 'Select an unlocked raster layer before replacing contents';
  }

  if (title === 'Merge Down') {
    return mergeDownReason ?? 'Select a non-group layer above another non-group layer';
  }

  if (title === 'Ungroup Layer') {
    return 'Select a group layer first';
  }

  if (title === 'Set Group Pass-through' || title === 'Set Group Normal') {
    if (!hasActiveGroup) {
      return 'Select a group layer first';
    }

    return title === 'Set Group Pass-through' ? 'Group already uses Pass-through' : 'Group already uses Normal';
  }

  if (title === 'Rasterize Text Layer') {
    if (!activeLayer) {
      return 'Select an editable text layer first';
    }

    if (!activeLayer.text) {
      return 'Select an editable text layer first';
    }

    if (activeLayer.locked) {
      return 'Unlock the active text layer first';
    }

    return 'Select an unlocked text layer first';
  }

  if (
    title === 'Copy Text CSS' ||
    title === 'Copy Text Content' ||
    title === 'Copy Text HTML' ||
    title === 'Copy Text HTML and CSS' ||
    title === 'Copy Text SVG' ||
    title === 'Text to Selection' ||
    title === 'Add Text to Selection' ||
    title === 'Subtract Text from Selection' ||
    title === 'Intersect Text with Selection'
  ) {
    if (!activeLayer?.text) {
      return 'Select an editable text layer first';
    }

    if ((title === 'Subtract Text from Selection' || title === 'Intersect Text with Selection') && !hasSelection) {
      return selectionReason;
    }

    return 'Select an editable text layer first';
  }

  if (
    title === 'Center Text in Canvas' ||
    title === 'Center Text Horizontally' ||
    title === 'Center Text Vertically' ||
    title === 'Fit Text to Canvas' ||
    title === 'Fit Text to Selection' ||
    title === 'Fit Text to Canvas Width' ||
    title === 'Fit Text to Selection Width'
  ) {
    if (!activeLayer?.text) {
      return 'Select an editable text layer first';
    }

    if (activeLayer.locked) {
      return 'Unlock the active text layer first';
    }

    if ((title === 'Fit Text to Selection' || title === 'Fit Text to Selection Width') && !hasSelection) {
      return selectionReason;
    }

    return 'Select an unlocked text layer first';
  }

  if (
    title === 'Fit Layer to Canvas' ||
    title === 'Fit Layer to Selection' ||
    title === 'Fill Layer to Canvas' ||
    title === 'Fill Layer to Selection' ||
    title === 'Crop Layer to Canvas' ||
    title === 'Crop Layer to Selection'
  ) {
    if (!activeLayer || activeLayer.type !== 'raster') {
      return 'Select a pixel layer first';
    }

    if (activeLayer.text) {
      if (title.startsWith('Fit')) {
        return 'Use Fit Text commands for editable text';
      }

      return title.startsWith('Fill') ? 'Use pixel layers for fill commands' : 'Use pixel layers for crop commands';
    }

    if (activeLayer.locked) {
      return 'Unlock the active pixel layer first';
    }

    // Before the selection: making one would not help a rotated layer.
    const cropReason = title === 'Crop Layer to Canvas' ? cropCanvasReason
      : title === 'Crop Layer to Selection' ? cropSelectionReason : null;
    if (cropReason) {
      return cropReason;
    }

    if (
      (title === 'Fit Layer to Selection' ||
        title === 'Fill Layer to Selection' ||
        title === 'Crop Layer to Selection') &&
      !hasSelection
    ) {
      return selectionReason;
    }

    return 'Select an unlocked pixel layer first';
  }

  if (title === 'Apply Layer Mask') {
    return layerMaskApplyDisabledReason(activeLayer) ?? 'Select a raster layer with a mask first';
  }

  if (title.includes('Layer Mask') || title.includes('Mask from Selection')) {
    if (!activeLayer) {
      return layerReason;
    }

    if (title === 'Add Mask from Selection' && !hasSelection) {
      return selectionReason;
    }

    if (title.startsWith('Add') && activeLayer.hasMask) {
      return 'Active layer already has a mask';
    }

    if (!activeLayer.hasMask) {
      return 'Add a layer mask first';
    }

    return 'Select a layer with a mask first';
  }

  if (menuLabel === 'Filter' || title.startsWith('Auto ')) {
    if (!activeLayer) {
      return layerReason;
    }

    if (activeLayer.type === 'group') {
      return nonGroupLayerReason;
    }

    // Effects ignore the lock; only the Auto commands also need raster pixels.
    return 'Select a raster layer first';
  }

  if (title === 'Content-Aware Fill' || title === 'Smooth Fill') {
    if (!activeLayer || activeLayer.type !== 'raster') {
      return 'Select a raster layer first';
    }
    if (activeLayer.locked) {
      return 'Unlock the active raster layer first';
    }
    return selectionReason;
  }

  if (
    title.startsWith('Adaptive Equalize') ||
    title === 'Dehaze' ||
    title === 'Surface Blur' ||
    title === 'Pixel Sort' ||
    title === 'Quantize Colors' ||
    title === 'Dither (Floyd–Steinberg)' ||
    title === 'Superpixel Mosaic' ||
    title === 'Low Poly' ||
    title === 'Ink Sketch (XDoG)' ||
    title === 'Denoise (Non-Local Means)' ||
    title === 'Retinex (MSRCR)' ||
    title === 'Edge-Preserving Smooth (Anisotropic)' ||
    title === 'Stipple (Weighted Voronoi)' ||
    title === 'Painterly (Anisotropic Kuwahara)' ||
    title === 'CMYK Halftone' ||
    title === 'Canny Edges' ||
    title === 'Normal Map' ||
    title === 'Total Variation Denoise' ||
    title === 'Crosshatch Sketch' ||
    title === 'Median Filter' ||
    title === 'Pixel Art' ||
    title === 'Equalize' ||
    title === 'Match Color to Layer Below'
  ) {
    if (!activeLayer || activeLayer.type !== 'raster') {
      return 'Select a raster layer first';
    }
    if (activeLayer.locked) {
      return 'Unlock the active raster layer first';
    }
    if (title === 'Match Color to Layer Below' && !hasRasterBelow) {
      return 'No raster layer below to match color from';
    }
    return 'Select an unlocked raster layer first';
  }

  if (selectionRequiredPaletteCommands.has(title)) {
    return !hasDocument ? documentReason : selectionReason;
  }

  if (menuLabel === 'Layer') {
    if (!hasDocument && (title.startsWith('New ') || title === 'Show All Layers')) {
      return documentReason;
    }

    if (!activeLayer) {
      return layerReason;
    }
  }

  if (menuLabel === 'File' || menuLabel === 'Image' || menuLabel === 'Select' || menuLabel === 'View') {
    if (!hasDocument) {
      return documentReason;
    }

    // With a document open, the Image rows that reach this point are the Tone
    // and Color effects, which need a non-group layer (`canAddEffect`).
    if (menuLabel === 'Image' && !activeLayer) {
      return layerReason;
    }

    if (menuLabel === 'Image' && activeLayer?.type === 'group') {
      return nonGroupLayerReason;
    }
  }

  return fallbackReason;
}
