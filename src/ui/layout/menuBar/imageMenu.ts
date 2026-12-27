import { openAnotherSize, updateSizes } from '@/lib/shell/anotherSizeState';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { openScreenshotStudio } from '@/lib/shell/screenshotState';
import { requestShopReady } from '@/lib/shell/shopReadyState';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { geometryEditNotReadyMessage, geometryEditRotate180Label } from '@/ui/canvas/geometryEditCopy';
import { lookCommand } from '@/ui/layout/menuBar/lookCommand';
import { canvasCommandWithValues } from '@/ui/layout/menuBar/canvasCommandWithValues';
import { cropGeometryCommand, openCropFrameForPerson } from '@/ui/layout/menuBar/cropGeometryCommand';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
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
function runDocumentGeometryEdit(apply: () => unknown, actions: CanvasActions | null): unknown {
  if (useEditorStore.getState().resourceBridge?.executeManualDocumentGeometry) return apply();
  actions?.showToast(geometryEditNotReadyMessage, 'refused');
}

export interface ImageMenuContext extends Pick<EditorState, 'flipDocument' | 'rotateDocument'> {
  actions: CanvasActions | null;
  cropToSelection: () => void;
  flattenImage: () => void;
  hasDocument: boolean;
  hasSelection: boolean;
  hasSizeNews: boolean;
  imageLookPaletteOnly: DropdownItem[];
  openFilterLight: () => void;
  setCanvasDialogOpen: (open: boolean) => void;
  setCasDialogOpen: (open: boolean) => void;
  setRotateDialogOpen: (open: boolean) => void;
  setScaleDialogOpen: (open: boolean) => void;
  setTrimDialogOpen: (open: boolean) => void;
}

/**
 * The Image menu's rows: size, frame, direction and flattening. Everything that changes the photo's look now lives in
 * Filter while keeping its registered Image command id in `paletteOnly`.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
export function imageMenu(context: ImageMenuContext): WorkspaceMenu {
  const {
    actions, cropToSelection, flattenImage, flipDocument, hasDocument, hasSelection, hasSizeNews,
    imageLookPaletteOnly, openFilterLight, rotateDocument, setCanvasDialogOpen, setCasDialogOpen, setRotateDialogOpen,
    setScaleDialogOpen, setTrimDialogOpen,
  } = context;

  return {
    label: 'Image',
    items: [
      { label: 'Make Shop-Ready', commandId: 'editor.image.make-shop-ready', humanOnly: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: requestShopReady },
      { label: 'Screenshot…', commandId: 'editor.image.screenshot', opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, disabledReason: menuCommandsCopy.openOrCreateDocument, onSelect: lookCommand('screenshot', actions, openScreenshotStudio) },
      { label: '-' },
      { label: 'Image Size…', opensDialog: true, shortcut: SHORTCUTS.imageSize, disabled: !hasDocument, onSelect: canvasCommandWithValues('image-size', actions, () => setScaleDialogOpen(true)) },
      { label: 'Canvas Size…', opensDialog: true, shortcut: SHORTCUTS.canvasSize, disabled: !hasDocument, onSelect: canvasCommandWithValues('canvas-size', actions, () => setCanvasDialogOpen(true)) },
      { label: 'Same in Another Size…', commandId: 'editor.image.same-in-another-size', humanOnly: true, opensDialog: true, sideEffect: 'external', disabled: !hasDocument, onSelect: openAnotherSize },
      { label: 'Update Sizes', commandId: 'editor.image.update-sizes', humanOnly: true, sideEffect: 'reversible-edit', disabled: !hasSizeNews,
        disabledReason: 'Every size is up to date', onSelect: updateSizes },
      { label: 'Content-Aware Scale…', opensDialog: true, disabled: !hasDocument, onSelect: canvasCommandWithValues('content-aware-scale', actions, () => setCasDialogOpen(true)) },
      { label: '-' },
      {
        label: 'Rotate & Flip',
        children: [
          { label: 'Flip Horizontal', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => flipDocument('horizontal'), actions) },
          { label: 'Flip Vertical', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => flipDocument('vertical'), actions) },
          { label: 'Rotate 90° CW', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => rotateDocument(true), actions) },
          { label: 'Rotate 90° CCW', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => rotateDocument(false), actions) },
          { label: geometryEditRotate180Label, commandId: 'editor.image.rotate-180', sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => runDocumentGeometryEdit(() => rotateDocument('half'), actions) },
          { label: 'Rotate Image by Angle…', commandId: 'editor.image.rotate-by-angle', opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: cropGeometryCommand('rotate-by-angle', () => setRotateDialogOpen(true)) },
        ],
      },
      { label: '-' },
      { label: 'Crop to Selection', sideEffect: 'destructive', disabled: !hasSelection, onSelect: cropToSelection },
      { label: 'Trim…', opensDialog: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: canvasCommandWithValues('trim', actions, () => setTrimDialogOpen(true)) },
      { label: 'Reveal All', commandId: 'editor.image.reveal-all', humanOnly: true, sideEffect: 'reversible-edit', disabled: !hasDocument, onSelect: () => actions?.revealAll?.() },
      { label: '-' },
      { label: 'Flatten Image', sideEffect: 'destructive', disabled: !hasDocument, onSelect: flattenImage },
      { label: '-' },
      {
        label: 'Light and Color…',
        menuOnly: true,
        sideEffect: 'view',
        managesFocusOnClose: true,
        onSelect: openFilterLight,
      },
    ],
    paletteOnly: [
      ...imageLookPaletteOnly,
      { label: 'Crop to Shape', commandId: 'editor.image.crop-to-shape', opensDialog: true, managesFocusOnClose: true, sideEffect: 'reversible-edit', disabled: !hasDocument, disabledReason: menuCommandsCopy.openOrCreateDocument, onSelect: cropGeometryCommand('crop-to-shape', () => openCropFrameForPerson(actions)) },
      { label: 'Crop to Box', commandId: 'editor.image.crop-to-box', opensDialog: true, managesFocusOnClose: true, sideEffect: 'reversible-edit', disabled: !hasDocument, disabledReason: menuCommandsCopy.openOrCreateDocument, onSelect: cropGeometryCommand('crop-to-box', () => openCropFrameForPerson(actions, true)) },
    ],
  };
}
