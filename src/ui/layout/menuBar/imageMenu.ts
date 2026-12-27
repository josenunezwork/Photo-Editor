import type { OpCategory } from '@/engine/ops/registry';
import { openAddLight } from '@/lib/shell/addLightState';
import { openAnotherSize, updateSizes } from '@/lib/shell/anotherSizeState';
import { openChooseByEye } from '@/lib/shell/chooseByEyeState';
import { openCleanPage } from '@/lib/shell/cleanPageState';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { openScreenshotStudio } from '@/lib/shell/screenshotState';
import { requestShopReady } from '@/lib/shell/shopReadyState';
import { openSkyMood } from '@/lib/shell/skyMoodState';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { openColorOldPhoto } from '@/lib/shell/colorOldPhotoState';
import { openRestoreOldPhoto } from '@/lib/shell/restoreOldPhotoState';
import type { useMenuEffectPreviewBindings } from '@/lib/shell/menuEffectPreview';
import { DENOISE_FILTER_COPY } from '@/lib/wholeLayerFilterCopy';
import type { Layer } from '@/model/Layer';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { geometryEditNotReadyMessage, geometryEditRotate180Label } from '@/ui/canvas/geometryEditCopy';
import { MATCH_COLOR_COPY } from '@/ui/canvas/hooks/matchColorCopy';
import { menuFamily } from '@/ui/layout/menuBar/menuFamilies';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import { menuFilterCommand } from '@/ui/layout/menuFilterCommand';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

/**
 * Run a whole-document flip or rotate, or say why it cannot run.
 *
 * `flipDocument` and `rotateDocument` end in `geometryHost?.(…)`, so a missing
 * resource bridge — a compositor that never initialised, or a lost WebGL2
 * context — made all four menu items a complete no-op: no work, no toast, no
 * History entry, no explanation, while the items stay enabled on `hasDocument`
 * alone. The other five geometry commands reach the same operation through
 * `executeManualDocumentGeometry`, which refuses out loud; these four now say
 * the same sentence, taken from the same constant so the two cannot drift.
 *
 * Declared at module scope on purpose: a binding inside the component would owe
 * the menu memo a dependency-array entry it does not need.
 */
function runDocumentGeometryEdit(apply: () => void, actions: CanvasActions | null): void {
  if (useEditorStore.getState().resourceBridge?.executeManualDocumentGeometry) {
    apply();
    return;
  }

  actions?.showToast(geometryEditNotReadyMessage, 'refused');
}

/** Words and drawn shapes, a contact shadow among them, have no photo colors to match. */
export function hasPhotoColors(layer: Layer): boolean {
  return layer.type === 'raster' && !layer.text && !layer.vector;
}

export interface ImageMenuContext extends Pick<EditorState,
  'applyAutoColor' | 'applyAutoContrast' | 'applyAutoLevels' | 'applyAutoWhiteBalance' | 'flipDocument' | 'rotateDocument'
> {
  actions: CanvasActions | null;
  activeLayer: Layer | null;
  bakedFilterAvailability: { disabled: boolean; disabledReason: string | undefined };
  bakedFilterRefusal: string | undefined;
  canAddEffect: boolean;
  canCutPixels: boolean;
  hasDocument: boolean;
  hasMatchColorReference: boolean;
  hasRasterBelow: boolean;
  hasSelection: boolean;
  hasSizeNews: boolean;
  menuEffectPreview: ReturnType<typeof useMenuEffectPreviewBindings>;
  opItemsForCategories: (categories: OpCategory[]) => DropdownItem[];
  cropToSelection: () => void;
  openFilterDialog: (method: string, label: string) => void;
  flattenImage: () => void;
  paletteDisabledReason: (menuLabel: string, title: string) => string;
  setCanvasDialogOpen: (open: boolean) => void;
  setCasDialogOpen: (open: boolean) => void;
  setRotateDialogOpen: (open: boolean) => void;
  setScaleDialogOpen: (open: boolean) => void;
  setTrimDialogOpen: (open: boolean) => void;
}

/**
 * The Image menu's rows.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
export function imageMenu(context: ImageMenuContext): WorkspaceMenu {
  const {
    actions, activeLayer, applyAutoColor, applyAutoContrast, applyAutoLevels, applyAutoWhiteBalance,
    bakedFilterAvailability, bakedFilterRefusal, canAddEffect, canCutPixels, flipDocument, hasDocument,
    hasMatchColorReference, hasRasterBelow, hasSelection, hasSizeNews, menuEffectPreview, cropToSelection, openFilterDialog,
    flattenImage, opItemsForCategories, paletteDisabledReason, rotateDocument, setCanvasDialogOpen,
    setCasDialogOpen, setRotateDialogOpen, setScaleDialogOpen, setTrimDialogOpen,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;
  const denoiseItem: DropdownItem = {
    label: DENOISE_FILTER_COPY.title + '…',
    opensDialog: true,
    ...bakedFilterAvailability,
    disabledReason: bakedFilterRefusal ?? (canCutPixels ? undefined : paletteDisabledReason('Image', DENOISE_FILTER_COPY.title)),
    onSelect: menuFilterCommand(actions, openFilterDialog, 'denoiseImage', DENOISE_FILTER_COPY.title),
  };

  return {
    label: 'Image',
    items: [
      { label: 'Make Shop-Ready', commandId: 'editor.image.make-shop-ready', humanOnly: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: requestShopReady },
      { label: 'Screenshot…', commandId: 'editor.image.screenshot', opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: openScreenshotStudio },
      { label: 'Choose by Eye…', commandId: 'editor.image.choose-by-eye', opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: openChooseByEye },
      { label: '-' },
      ...menuFamily('Auto Corrections', [
        { label: 'Auto Levels', disabled: !canAddEffect || activeLayer?.type !== 'raster', ...menuEffectPreview({ auto: 'levels' }, 'Auto Levels', applyAutoLevels) },
        { label: 'Auto Color', disabled: !canAddEffect || activeLayer?.type !== 'raster', ...menuEffectPreview({ auto: 'color' }, 'Auto Color', applyAutoColor) },
        { label: 'Auto Contrast', disabled: !canAddEffect || activeLayer?.type !== 'raster', ...menuEffectPreview({ auto: 'contrast' }, 'Auto Contrast', applyAutoContrast) },
        { label: 'Auto White Balance', disabled: !canAddEffect || activeLayer?.type !== 'raster', ...menuEffectPreview({ auto: 'white-balance' }, 'Auto White Balance', applyAutoWhiteBalance) },
      ], !hasDocument ? noDocumentReason : 'Select a photo layer first'),
      { label: '-' },
      ...opItemsForCategories(['Tone', 'Color']),
      {
        label: 'Repair & Detail',
        children: [
          { label: 'Restore Old Photo…', commandId: 'editor.image.restore-old-photo', opensDialog: true, sideEffect: 'reversible-edit',
            disabled: !hasDocument || !activeLayer || !hasPhotoColors(activeLayer),
            disabledReason: !hasDocument ? noDocumentReason : 'Select a photo layer first',
            onSelect: openRestoreOldPhoto },
          { label: 'Color an Old Photo…', commandId: 'editor.image.color-old-photo', opensDialog: true, sideEffect: 'reversible-edit',
            disabled: !hasDocument || !activeLayer || !hasPhotoColors(activeLayer),
            disabledReason: !hasDocument ? noDocumentReason : 'Select a photo layer first',
            onSelect: openColorOldPhoto },
          { label: 'Clean Up a Page…', commandId: 'editor.image.clean-up-page', opensDialog: true, sideEffect: 'reversible-edit',
            disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: openCleanPage },
          { label: '-' },
          { label: 'Adaptive Equalize (CLAHE)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'adaptiveEqualize', 'Adaptive Equalize (CLAHE)') },
          { label: 'Dehaze…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'dehazeImage', 'Dehaze') },
          {
            label: 'Sky…',
            commandId: 'editor.image.sky',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: openSkyMood,
          },
          {
            label: 'Add Light…',
            commandId: 'editor.image.add-light',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasDocument,
            disabledReason: noDocumentReason,
            onSelect: () => openAddLight(),
          },
          { label: MATCH_COLOR_COPY.menu, commandId: 'editor.image.match-color-to-reference', sideEffect: 'reversible-edit', opensDialog: true,
            disabled: !canCutPixels || !hasMatchColorReference,
            disabledReason: !canCutPixels ? paletteDisabledReason('Image', 'Match Color to Layer Below') : !hasMatchColorReference ? MATCH_COLOR_COPY.needsReference : undefined,
            onSelect: () => actions?.openMatchColorReference() },
          { label: 'Match Color to Layer Below', disabled: !canCutPixels || !hasRasterBelow, onSelect: () => actions?.matchColorToBelow() },
          { label: 'Surface Blur…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'surfaceBlur', 'Surface Blur') },
          denoiseItem,
          { label: 'Retinex (MSRCR)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'retinexImage', 'Retinex (MSRCR)') },
          { label: 'Edge-Preserving Smooth (Anisotropic)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'anisotropicSmooth', 'Edge-Preserving Smooth (Anisotropic)') },
          { label: 'Total Variation Denoise…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'tvDenoise', 'Total Variation Denoise') },
          { label: 'Median Filter…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'medianDenoise', 'Median Filter') },
          { label: 'Equalize', ...bakedFilterAvailability, onSelect: () => actions?.equalizeImage() },
        ],
      },
      {
        label: 'Artistic',
        children: [
          { label: 'Pixel Sort…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'pixelSortImage', 'Pixel Sort') },
          { label: 'Quantize Colors…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'quantizeColors', 'Quantize Colors') },
          { label: 'Superpixel Mosaic…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'superpixelMosaic', 'Superpixel Mosaic') },
          { label: 'Low Poly…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'lowPolyImage', 'Low Poly') },
          { label: 'Ink Sketch (XDoG)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'inkSketch', 'Ink Sketch (XDoG)') },
          { label: 'Stipple (Weighted Voronoi)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'stippleImage', 'Stipple (Weighted Voronoi)') },
          { label: 'Painterly (Anisotropic Kuwahara)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'oilPaintImage', 'Painterly (Anisotropic Kuwahara)') },
          { label: 'CMYK Halftone…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'halftoneImage', 'CMYK Halftone') },
          { label: 'Crosshatch Sketch…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'crosshatchImage', 'Crosshatch Sketch') },
          { label: 'Pixel Art…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'pixelArtImage', 'Pixel Art') },
          { label: '-' },
          { label: 'Canny Edges…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'cannyEdges', 'Canny Edges') },
          { label: 'Normal Map…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'generateNormalMap', 'Normal Map') },
        ],
      },
      { label: '-' },
      { label: 'Image Size…', opensDialog: true, shortcut: SHORTCUTS.imageSize, disabled: !hasDocument, onSelect: () => setScaleDialogOpen(true) },
      { label: 'Canvas Size…', opensDialog: true, shortcut: SHORTCUTS.canvasSize, disabled: !hasDocument, onSelect: () => setCanvasDialogOpen(true) },
      { label: 'Same in Another Size…', commandId: 'editor.image.same-in-another-size', humanOnly: true, opensDialog: true, sideEffect: 'external', disabled: !hasDocument, onSelect: openAnotherSize },
      { label: 'Update Sizes', commandId: 'editor.image.update-sizes', humanOnly: true, sideEffect: 'reversible-edit', disabled: !hasSizeNews,
        disabledReason: 'Every size is up to date', onSelect: updateSizes },
      { label: 'Content-Aware Scale…', opensDialog: true, disabled: !hasDocument, onSelect: () => setCasDialogOpen(true) },
      {
        label: 'Rotate & Flip',
        children: [
          { label: 'Flip Horizontal', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => flipDocument('horizontal'), actions) },
          { label: 'Flip Vertical', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => flipDocument('vertical'), actions) },
          { label: 'Rotate 90° CW', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => rotateDocument(true), actions) },
          { label: 'Rotate 90° CCW', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => rotateDocument(false), actions) },
          { label: geometryEditRotate180Label, commandId: 'editor.image.rotate-180', sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => rotateDocument('half'), actions) },
          { label: 'Rotate Image by Angle…', commandId: 'editor.image.rotate-by-angle', humanOnly: true, opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => setRotateDialogOpen(true) },
        ],
      },
      { label: '-' },
      { label: 'Crop to Selection', sideEffect: 'destructive', disabled: !hasSelection, onSelect: cropToSelection },
      { label: 'Trim…', opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => setTrimDialogOpen(true) },
      { label: 'Reveal All', commandId: 'editor.image.reveal-all', humanOnly: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => actions?.revealAll?.() },
      { label: '-' },
      { label: 'Flatten Image', sideEffect: 'destructive', disabled: !hasDocument, onSelect: flattenImage },
    ],
    paletteOnly: [
      // Filter ▸ Stylize ▸ Dither is the one Dither row in the menus; the baked Floyd–Steinberg
      // pass keeps its command id for the palette, search and saved recipes.
      { label: 'Dither (Floyd–Steinberg)…', opensDialog: true, ...bakedFilterAvailability, onSelect: menuFilterCommand(actions, openFilterDialog, 'ditherImage', 'Dither (Floyd–Steinberg)') },
    ],
  };
}
