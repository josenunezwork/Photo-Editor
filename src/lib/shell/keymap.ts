import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { requestLayerDuplicate } from '@/lib/layer/layerDuplicateRequest';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { useEffect, useRef } from 'react';

import { normalizeLayerOperationIds, useEditorStore, type EditorState } from '@/state/editorStore';
import { blendModeForLetter, createToolDigits, singleDigitPercent } from './photoshopKeys';
import { toggleTwoUp } from '@/state/twoUpStore';
import { blendModeOptionGroupsForLayerType } from './blendModeOptions';
import type { BlendMode } from '@/model/types';
import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import type { Document } from '@/model/Document';
import { activeLayerOf, findLayerById, type Layer } from '@/model/Layer';
import { canLayerClipToBelow } from '@/model/LayerClipping';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { isSelectionTool } from '@/lib/selection/selectionInteraction';
import { glideViewportChange } from './viewportGlide';
import { stepViewportZoomAtCenter } from './viewportZoomNavigation';
import { commandForKey, isExportAsKey } from './commandKeys';
import { toggleSelectionEdges } from './selectionEdges';
import { SHORTCUTS, shortcutGlyphLabel } from './shortcutLabels';
import { openToneAdjustmentOfType } from './toneAdjustmentEntry';
import { listenForHeldCommandMove } from './heldCommandMove';
import { listenForHeldToolKey, pickToolByKey } from './heldToolKey';
import { repeatLastFilter } from './repeatLastFilter';
import { effectComparisonOwnsEscape } from '@/lib/effect/effectComparison';
import { effectSoloOwnsEscape, type EffectSoloTarget } from '@/lib/effect/effectSoloPreview';
import { openProjectHub } from '@/lib/shell/projectHub';
import { canvasPathIsOpen, redoCanvasDraft, undoCanvasDraft } from './canvasDraftUndo';
import { HUB_KEEP_WAIT, hubKeepRunning } from './agentWorkspaceLayout';
import { toolDefinition, toolHasFamily, toolIdForKey, toolRailSlots } from '@/model/toolRegistry';
import { HEAL_HARDNESS_MAX, HEAL_HARDNESS_MIN_AUTOMATIC, healEffectiveDiameter, healEffectiveHardness, healMaxDiameter } from '@/lib/shell/healReadout';
import { BRUSH_SIZE_MAX, BRUSH_SIZE_MIN, brushHasHardness, ownBrushSize } from '@/lib/shell/toolSizeLimits';
import {
  commandChordSurvivesBoundary,
  documentHistoryShortcut,
  editorKeymapAllowedInHub,
  historyChordSurvivesPopover,
  isCommandPaletteChord,
  isCommandPaletteShortcut,
  isDocumentNavigationBoundary,
  isGridNavigationBoundary,
  isClosedSelectTrigger,
  isLocalShortcutBoundary,
  isSaveChord,
  isStandardEditableTarget,
  leaveFieldForKey,
  shouldIgnoreGlobalEditorKeymapEvent,
} from './shortcutBoundaries';
import { leaveMenuForSearch } from './searchFromMenu';

// The global editor keymap: one window listener and its ordered dispatch, plus the tool, layer
// and brush key helpers it calls. The strings it publishes live in `shortcutLabels.ts`, a
// chord's accessible spelling in `shortcutAria.ts` and the focus and scope rules in
// `shortcutBoundaries.ts`; their public names are re-exported here. The shortcuts sheet
// (`shortcutHelp.ts`) is not: it loads only when opened, and an edge from here makes it start-up code.
// Readers that parse this file as text: none.
export {
  SHORTCUTS,
  TOOL_SHORTCUTS,
  currentPlatformLabel,
  shortcutDisplayLabel,
  shortcutGlyphLabel,
  shortcutPlatform,
  type ShortcutPlatform,
} from './shortcutLabels';
export { ariaKeyShortcut, shortcutAccessibleLabel } from './shortcutAria';
export {
  AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE,
  CREATIVE_STUDIO_WORKSPACE_BOUNDARY_ATTRIBUTE,
  editorKeymapAllowedInHub,
  editorSurfaceKeysSuspended,
  isAutomationWorkspaceTarget,
  isCommandPaletteShortcut,
  isEditableTarget,
  isGridNavigationBoundary,
  isLocalShortcutBoundary,
  isTextEntryTarget,
  shouldIgnoreGlobalEditorKeymapEvent,
  type HubKeymapEvent,
} from './shortcutBoundaries';

/**
 * Canonical, user-facing tool names shared by the toolbar and command palette. The registry owns
 * them; this re-export exists only so the long-standing `@/lib/shell/keymap` import path keeps working.
 */
export { TOOL_LABELS } from '@/model/toolRegistry';

/**
 * The small canvas capability set the global keymap needs. Keeping this
 * structural interface in lib prevents a lib → ui dependency while allowing
 * CanvasActions to remain the richer UI-owned action surface.
 */
export interface GlobalKeymapActions {
  previewEffectSolo: (target: EffectSoloTarget | null) => boolean;
  openFilePicker: () => Promise<void>;
  saveProject: () => Promise<boolean>;
  canSaveCurrentDocumentInHub?: () => boolean;
  saveCurrentDocument?: () => Promise<boolean>;
  leaveEditorForProjectHub?: () => Promise<void>;
  copyCompositeToClipboard: (scale?: undefined, scope?: 'layers') => Promise<void>;
  cutPixelsToClipboard: () => Promise<void>;
  showToast?: (message: string, tone: 'info') => void;
  fitToWindow: () => void;
  actualSize: () => void;
}

interface KeymapDialogs {
  toggleCommandPalette: () => void;
  toggleShortcuts: () => void;
  openAsk?: () => void;
  openPreferences?: () => void;
  openNewDocument: () => void;
  openNewLayer: () => void;
  openExport: () => void;
  openPrint?: () => void;
  /** Runs a menu command by its id, or says why it cannot run. */
  runCommand?: (id: string) => void;
  /** Fills with the foreground or background color and keeps the layer's transparency. */
  fillKeepingTransparency?: (color: 'background' | 'foreground') => void;
  openMergeDown: () => void;
  openFill?: () => void;
  cutToNewLayer?: () => void;
  openUngroupLayer?: () => void;
  openImageSize?: () => void;
  openCanvasSize?: () => void;
  copyEditorHandoffPack: () => void;
  copyAdjustments?: () => void;
  pasteAdjustments?: () => void;
}

export const NO_ADJUSTMENT_MASK_INVERT_NOTICE = 'This adjustment layer has no mask to invert.';

/** True when Invert (⌘I or Filter ▸ Color ▸ Invert) targets the active mask rather than color Invert. */
export function invertTargetsMask(
  layer: Layer | null | undefined,
  activeEditTarget: EditorState['activeEditTarget'],
): boolean {
  if (!layer) return false;
  const editingMask = Boolean(layer.hasMask && activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === layer.id);
  return editingMask || layer.type === 'adjustment';
}

/** Inverts the active mask on a mask target or adjustment layer, or adds color Invert on a photo layer. */
export function invertActiveTarget(
  store: Pick<EditorState, 'document' | 'activeEditTarget' | 'addEffectToActiveLayer' | 'setLayerMaskProperties'>,
  showToast?: (message: string, tone: 'info') => void,
): void {
  const layer = activeLayerOf(store.document);
  if (invertTargetsMask(layer, store.activeEditTarget) && layer) {
    if (!layer.hasMask) {
      showToast?.(NO_ADJUSTMENT_MASK_INVERT_NOTICE, 'info');
    } else if (!layer.locked) {
      store.setLayerMaskProperties(layer.id, { inverted: !layer.maskProperties?.inverted });
    }
    return;
  }
  store.addEffectToActiveLayer('invert-perceptual');
}

export function useGlobalKeymap(actions: GlobalKeymapActions | null, dialogs: KeymapDialogs): void {
  // On its own: the listeners below are replaced when their callbacks change, which may be in the middle of a drag.
  useEffect(listenForHeldCommandMove, []);
  const draftTookHoldRef = useRef(false);
  // A ref, as what the first press does replaces the listeners below while the key is still down.
  const heldCommandRef = useRef<string | null>(null);

  // Canvas gateway updates replace the callbacks while a key can still be held.
  // Only leaving the keymap, not refreshing its listeners, ends that hold.
  useEffect(() => () => {
    const store = useEditorStore.getState();
    if (store.compareEffectsPeek) store.setCompareEffectsPeek(false);
  }, []);

  useEffect(() => {
    const opacityChord = { current: null as OpacityDigitChord | null, repeat: false };
    const toolDigits = createToolDigits();
    const onKeyDown = (event: KeyboardEvent) => {
      // Any key other than a bare digit ends a pending two-digit layer opacity.
      if (!/^[0-9]$/.test(event.key) || (event.shiftKey && !shiftTypesDigit(event)) || event.metaKey || event.ctrlKey || event.altKey) {
        opacityChord.current = null;
      }

      // Keep isolated and local shortcuts behind their automation boundary.
      if (shouldIgnoreGlobalEditorKeymapEvent(event)) {
        // A dialog keeps its keys, but the browser must not offer to save its own page over it.
        if (isSaveChord(event)) event.preventDefault();
        return;
      }

      if ((event.defaultPrevented && !isClosedSelectTrigger(event.target)) || event.isComposing || event.keyCode === 229) {
        return;
      }

      // The open photo behind the page is the one Ask is saving: commands on it wait.
      const refusedDuringKeep = () => {
        if (!useEditorStore.getState().hubOpen || !hubKeepRunning()) return false;
        event.preventDefault();
        actions?.showToast?.(HUB_KEEP_WAIT, 'info');
        return true;
      };
      if (isCommandPaletteChord(event) && (isCommandPaletteShortcut(event) || leaveMenuForSearch(event) || leaveFieldForKey(event))) {
        if (refusedDuringKeep()) return;
        dialogs.toggleCommandPalette();
        event.preventDefault();
        return;
      }

      const store = useEditorStore.getState();

      // In Project Hub mode only a small allowlist of global chords stays live,
      // so hub-focused keys can't mutate the editor
      // behind the hub (zen/colors/tools/opacity). Cmd/Ctrl+K is handled above and
      // is redundantly allowed by the predicate for testability.
      if (store.hubOpen && !editorKeymapAllowedInHub(event, actions?.canSaveCurrentDocumentInHub?.())) {
        if (isSaveChord(event)) event.preventDefault();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && ['n', 'o', 's'].includes(event.key.toLowerCase()) && refusedDuringKeep()) return;

      if (
        effectSoloOwnsEscape(event.key, store.effectSoloTarget)
        && !isLocalShortcutBoundary(event.target)
      ) {
        if (actions) {
          actions.previewEffectSolo(null);
        } else {
          store.setEffectSoloTarget(null);
        }
        event.preventDefault();
        return;
      }

      if (
        (isStandardEditableTarget(event.target) && !commandChordSurvivesBoundary(event) && !historyChordSurvivesPopover(event)
          && !leaveFieldForKey(event)
          && !(event.code === 'Backslash' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
            && store.activeEditTarget?.kind === 'mask' && isGridNavigationBoundary(event.target)))
        || event.repeat && event.code === 'Space'
      ) {
        // Layers handles its keys before this window listener. Route only tool
        // bindings here so unclaimed keys cannot change opacity or edit the canvas.
        if (!event.defaultPrevented && !event.isComposing && event.keyCode !== 229
          && !event.metaKey && !event.ctrlKey && !event.altKey
          && isDocumentNavigationBoundary(event.target, '[role="treegrid"]')) {
          const tool = toolForKey(event.key.toLowerCase(), event.shiftKey, store.activeTool);
          if (tool) {
            pickToolByKey(event, tool);
            event.preventDefault();
          }
        }
        return;
      }

      // "?" (Shift+/) or F1 opens the searchable keyboard-shortcuts cheat-sheet.
      if ((event.key === '?' || event.key === 'F1') && !event.metaKey && !event.ctrlKey && !event.altKey) {
        dialogs.toggleShortcuts();
        event.preventDefault();
        return;
      }

      // F10 (without Shift, which opens local context menus) moves focus straight to the menu bar.
      if (event.key === 'F10' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const menubar = document.querySelector<HTMLElement>('[role="menubar"]');
        const target = menubar?.querySelector<HTMLElement>('[role="menuitem"][tabindex="0"]')
          ?? menubar?.querySelector<HTMLElement>('[role="menuitem"]');
        if (target && target.getClientRects().length > 0 && !target.closest('[inert], [hidden], [aria-hidden="true"]')) {
          target.focus();
          event.preventDefault();
        }
        return;
      }

      const key = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      const hasDocument = store.document !== null;
      const admitEdit = () => {
        const reason = fullResolutionBlockReason(store.document?.id);
        if (!reason) return true;
        actions?.showToast?.(reason, 'info');
        return false;
      };

      const historyShortcut = documentHistoryShortcut(event);
      if (historyShortcut) {
        // Undo takes back the newest thing done, a draft step or a document edit, and Redo returns it. A hold that began on a draft
        // stops there; only a new press reaches the document's own history.
        if (!event.repeat) draftTookHoldRef.current = false;
        if (historyShortcut === 'undo' ? undoCanvasDraft() : redoCanvasDraft()) draftTookHoldRef.current = true;
        else if (!draftTookHoldRef.current && admitEdit()) store[historyShortcut]('press');
        event.preventDefault();
        return;
      }

      // Solo is handled first above. Comparison is the next local canvas view,
      // so a later Escape leaves it before it leaves Zen.
      if (effectComparisonOwnsEscape(event.key, store.compareEffectsEnabled, store.compareEffectsPeek)) {
        store.setCompareEffectsPeek(false);
        store.setCompareEffectsEnabled(false);
        event.preventDefault();
        return;
      }

      // Mask View sits behind Solo and Compare so Escape leaves it before Zen. Canvas gestures
      // (crop, transform, marquee) cancel on the same key from their own window listener, and
      // which listener runs first changes whenever they re-register. So leave Mask View after
      // the event has finished, and only if no gesture claimed it.
      const maskView = useMaskViewStore.getState();
      if (
        event.key === 'Escape'
        && !event.defaultPrevented
        && !isLocalShortcutBoundary(event.target)
        && maskView.mode !== null
        && store.document !== null
        && maskView.documentId === store.document.id
        && (!store.document.layers || Boolean(findLayerById(store.document.layers, maskView.layerId)?.hasMask))
      ) {
        const { documentId, layerId, mode } = maskView;
        window.setTimeout(() => {
          if (event.defaultPrevented) return;
          const live = useMaskViewStore.getState();
          if (live.mode === mode && live.documentId === documentId && live.layerId === layerId) live.clear();
        }, 0);
        return;
      }

      // Escape leaves zen (distraction-free) mode; when zen is off it falls
      // through so the canvas tools keep their own Escape handling.
      if (event.key === 'Escape' && store.zenMode) {
        store.setZenMode(false);
        event.preventDefault();
        return;
      }

      // Photoshop's two keys for Edit ▸ Fill. Shift+F5 would reload the page.
      if (event.shiftKey && !(command && event.altKey) && ['Backspace', 'Delete', 'F5'].includes(event.key) && !(event.key === 'F5' && (command || event.altKey))) {
        const fill = () => {
          if (canvasPathIsOpen() || !admitEdit()) return;
          if (command || event.altKey) dialogs.fillKeepingTransparency?.(command ? 'background' : 'foreground');
          else dialogs.openFill?.();
        };
        if (event.key === 'F5') event.preventDefault();
        if (hasDocument && !event.repeat) unlessCanvasTakes(event, fill);
        return;
      }

      const menuCommand = commandForKey(event);
      if (menuCommand) {
        const run = () => dialogs.runCommand?.(menuCommand);
        if (event.key !== 'Enter') event.preventDefault();
        if (hasDocument && !event.repeat) {
          if (event.key === 'Enter') unlessCanvasTakes(event, run);
          else run();
        }
        return;
      }

      if (command) {
        const alt = event.altKey;
        const shift = event.shiftKey;
        const bracket = bracketDirection(event);

        if (alt && !shift) {
          const letter = optionChordLetter(event);

          if (letter === 'i') {
            if (hasDocument && admitEdit()) {
              dialogs.openImageSize?.();
            }
            event.preventDefault();
            return;
          }

          if (letter === 'c') {
            if (hasDocument && admitEdit()) {
              dialogs.openCanvasSize?.();
            }
            event.preventDefault();
            return;
          }

          if (letter === 'g') {
            const activeLayer = activeLayerOf(store.document);
            if (store.document && activeLayer && (activeLayer.clipToBelow || canLayerClipToBelow(store.document.layers, activeLayer.id)) && admitEdit()) {
              store.setLayerClipToBelow(activeLayer.id, !activeLayer.clipToBelow);
            }
            event.preventDefault();
            return;
          }

          // Photoshop's Select All Layers: the active layer stays the active one.
          if (letter === 'a') {
            const active = activeLayerOf(store.document);
            if (store.document && active) store.setLayerSelection(store.document.layers.map((layer) => layer.id), active.id);
            event.preventDefault();
            return;
          }

          return;
        }

        if (shift && !alt) {
          if (key === 'n') {
            if (hasDocument && admitEdit()) {
              dialogs.openNewLayer();
            }
            event.preventDefault();
            return;
          }

          if (key === 'j') {
            if (hasDocument && admitEdit() && !event.repeat) dialogs.cutToNewLayer?.();
            event.preventDefault();
            return;
          }

          if (key === 'h') {
            dialogs.copyEditorHandoffPack();
            event.preventDefault();
            return;
          }

          // Handled even with nothing to paste, so the browser never pastes a picture for this chord.
          if (key === 'c' || key === 'v') {
            if (hasDocument && key === 'c') dialogs.copyAdjustments?.();
            else if (hasDocument && admitEdit()) dialogs.pasteAdjustments?.();
            event.preventDefault();
            return;
          }

          // Cmd+Shift+P leaves the editor for the Project Hub, routing through the
          // same `openProjectHub` facade as the Window▸Project Hub menu command.
          if (key === 'p') {
            if (actions?.leaveEditorForProjectHub) void actions.leaveEditorForProjectHub();
            else openProjectHub();
            event.preventDefault();
            return;
          }

          if (key === 'e') {
            if (hasDocument) {
              dialogs.openExport();
            }
            event.preventDefault();
            return;
          }

          if (key === 'd') {
            if (admitEdit()) store.reselect();
            event.preventDefault();
            return;
          }

          if (key === 'i') {
            if (admitEdit()) store.invertSelection();
            event.preventDefault();
            return;
          }

          if (key === 'g') {
            const activeLayer = activeLayerOf(store.document);
            if (hasDocument && activeLayer?.type === 'group' && admitEdit()) {
              dialogs.openUngroupLayer?.();
            }
            event.preventDefault();
            return;
          }

          if (key === 'u') {
            if (hasDocument && admitEdit()) {
              // Same rule as the Image menu's Desaturate row: an untouched top Desaturate is reopened, not stacked.
              openToneAdjustmentOfType('desaturate', () => store.addEffectToActiveLayer('desaturate'));
            }
            event.preventDefault();
            return;
          }

          if (bracket !== null) {
            if (hasDocument && admitEdit()) {
              store.moveActiveLayerToBoundary(bracket);
            }
            event.preventDefault();
            return;
          }

          if (event.key === '+') {
            glideViewportChange(useEditorStore.getState, () => stepViewportZoomAtCenter(useEditorStore.getState, 'in'));
            event.preventDefault();
            return;
          }

          return;
        }

        if (alt && shift) {
          // Photoshop's Save for Web is Export Image here.
          if (optionChordLetter(event) === 's') {
            if (hasDocument) dialogs.openExport();
            event.preventDefault();
            return;
          }

          // Photoshop's New Layer without its dialog.
          if (optionChordLetter(event) === 'n') {
            if (hasDocument && !event.repeat && admitEdit()) store.addLayer();
            event.preventDefault();
            return;
          }

          return;
        }

        if (key === 'n') {
          dialogs.openNewDocument();
          event.preventDefault();
          return;
        }

        if (key === '/') {
          if (dialogs.openAsk) {
            dialogs.openAsk();
            event.preventDefault();
          }
          return;
        }

        if (key === ',') {
          if (!event.defaultPrevented && dialogs.openPreferences) {
            dialogs.openPreferences();
            event.preventDefault();
          }
          return;
        }

        if (key === 'o') {
          void actions?.openFilePicker();
          event.preventDefault();
          return;
        }

        if (key === 's') {
          void (actions?.saveCurrentDocument ?? actions?.saveProject)?.();
          event.preventDefault();
          return;
        }

        if (key === 'p') {
          if (hasDocument) {
            dialogs.openPrint?.();
          }
          event.preventDefault();
          return;
        }

        if (key === 'c') {
          if (hasDocument) {
            void actions?.copyCompositeToClipboard(undefined, 'layers');
          }

          event.preventDefault();
          return;
        }

        if (key === 'x') {
          if (hasDocument && admitEdit()) {
            void actions?.cutPixelsToClipboard();
          }

          event.preventDefault();
          return;
        }

        if (key === 'e') {
          if (hasDocument && admitEdit()) {
            dialogs.openMergeDown();
          }

          event.preventDefault();
          return;
        }

        if (key === 'r') {
          store.toggleRulers();
          event.preventDefault();
          return;
        }

        if (key === ';') {
          if (hasDocument) {
            store.toggleGuides();
          }

          event.preventDefault();
          return;
        }

        if (key === "'" || event.code === 'Quote') {
          if (hasDocument) {
            store.togglePixelGrid();
          }

          event.preventDefault();
          return;
        }

        // Ctrl+H on every system. With nothing selected Cmd+H stays the desktop app's own Hide, and Ctrl+H still never
        // opens the browser's history.
        if (key === 'h') {
          const selection = store.document?.selection;
          if (selection?.bounds && !event.repeat) toggleSelectionEdges(selection, shortcutGlyphLabel(SHORTCUTS.selectionEdges), actions?.showToast);
          if (selection?.bounds || !event.metaKey) event.preventDefault();
          return;
        }

        // Filter ▸ Repeat. With a document open the chord never reaches the browser's Find bar.
        if (key === 'f') {
          if (hasDocument) {
            if (admitEdit()) repeatLastFilter(actions);
            event.preventDefault();
          }
          return;
        }

        if (key === 'j') {
          requestLayerDuplicate();
          event.preventDefault();
          return;
        }

        if (key === 'g') {
          if (admitEdit()) store.groupActiveLayer();
          event.preventDefault();
          return;
        }

        if (key === 'a') {
          if (admitEdit()) store.selectAll();
          event.preventDefault();
          return;
        }

        if (key === 'd') {
          if (admitEdit()) store.selectNone();
          event.preventDefault();
          return;
        }

        if (key === 't') {
          store.setActiveTool('transform');
          event.preventDefault();
          return;
        }

        if (key === 'l') {
          if (hasDocument && admitEdit()) {
            openToneAdjustmentOfType('levels', () => store.addEffectToActiveLayer('levels'));
          }
          event.preventDefault();
          return;
        }

        if (key === 'm') {
          if (hasDocument && admitEdit()) {
            openToneAdjustmentOfType('curves', () => store.addEffectToActiveLayer('curves'));
          }
          event.preventDefault();
          return;
        }

        if (key === 'u') {
          if (hasDocument && admitEdit()) {
            openToneAdjustmentOfType('hue-saturation', () => store.addEffectToActiveLayer('hue-saturation'));
          }
          event.preventDefault();
          return;
        }

        if (key === 'b') {
          if (hasDocument && admitEdit()) {
            openToneAdjustmentOfType('color-balance', () => store.addEffectToActiveLayer('color-balance'));
          }
          event.preventDefault();
          return;
        }

        if (key === 'i') {
          if (hasDocument && admitEdit()) {
            invertActiveTarget(store, actions?.showToast);
          }
          event.preventDefault();
          return;
        }

        if (bracket !== null) {
          if (hasDocument && admitEdit()) {
            store.moveActiveLayer(bracket);
          }
          event.preventDefault();
          return;
        }

        if (event.key === '0') {
          if (actions) glideViewportChange(useEditorStore.getState, actions.fitToWindow);
          event.preventDefault();
          return;
        }

        if (event.key === '1') {
          if (actions) glideViewportChange(useEditorStore.getState, actions.actualSize);
          event.preventDefault();
          return;
        }

        if (event.key === '+' || event.key === '=') {
          glideViewportChange(useEditorStore.getState, () => stepViewportZoomAtCenter(useEditorStore.getState, 'in'));
          event.preventDefault();
          return;
        }

        if (event.key === '-') {
          glideViewportChange(useEditorStore.getState, () => stepViewportZoomAtCenter(useEditorStore.getState, 'out'));
          event.preventDefault();
          return;
        }

        return;
      }

      if (event.altKey) {
        if (!event.shiftKey) {
          const bracket = bracketDirection(event);
          if (bracket !== null && store.document) {
            const targetId = adjacentLayerId(store.document, bracket);
            if (targetId && admitEdit()) {
              store.setActiveLayer(targetId);
            }
            event.preventDefault();
          }
          // Photoshop's Option+, and Option+. go to the bottom and the top layer.
          const end = event.code === 'Comma' ? 0 : event.code === 'Period' ? -1 : null;
          const last = end === null ? undefined : store.document?.layers.at(end);
          if (last) {
            if (admitEdit()) store.setActiveLayer(last.id);
            event.preventDefault();
          }
        } else if (bracketDirection(event) !== null) {
          if (store.document) extendLayerSelection(store, bracketDirection(event)!);
          event.preventDefault();
        } else {
          const mode = blendModeForLetter(optionChordLetter(event));
          if (mode && !event.repeat && setBlendModeKey(store, mode, admitEdit)) event.preventDefault();
        }
        return;
      }

      // Photoshop's comma and period: the brush tip or the gradient before or after this one, the first or last with Shift.
      if ((event.code === 'Comma' || event.code === 'Period') && /^[,.<>]$/.test(event.key)
        && (store.activeTool === 'brush' || store.activeTool === 'eraser' || store.activeTool === 'gradient')) {
        const direction = event.code === 'Comma' ? -1 : 1;
        if (store.activeTool === 'gradient') stepGradient(direction, event.shiftKey);
        else stepBrushTip(store.activeTool, direction, event.shiftKey);
        event.preventDefault();
        return;
      }

      // Photoshop's slash locks the layer's transparent pixels. Ask is always Cmd/Ctrl+/.
      if (event.key === '/' && !event.shiftKey && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229) {
        if (hasDocument && dialogs.runCommand) {
          if (!event.repeat) dialogs.runCommand('editor.layer.toggle-transparency-lock');
          event.preventDefault();
        }
        return;
      }

      if (key === 'y' && !event.shiftKey) {
        if (event.repeat) {
          return;
        }

        const wasEnabled = store.compareEffectsEnabled;
        store.toggleCompareEffects();

        if (useEditorStore.getState().compareEffectsEnabled !== wasEnabled) {
          event.preventDefault();
        }

        return;
      }

      // Shift+Y sits beside Y (Before and After): two documents rather than two states of one. Zen shows no pane.
      if (key === 'y') {
        if (!event.repeat && !store.zenMode) toggleTwoUp();
        event.preventDefault();
        return;
      }

      if (event.code === 'Backslash' && !event.shiftKey) {
        if (event.repeat) {
          return;
        }

        const layer = activeLayerOf(store.document);
        if (store.document && layer?.hasMask && store.activeEditTarget?.kind === 'mask' && store.activeEditTarget.layerId === layer.id) {
          useMaskViewStore.getState().toggle(store.document.id, layer.id, 'overlay');
          event.preventDefault();
          return;
        }
        store.setCompareEffectsPeek(true);

        if (useEditorStore.getState().compareEffectsPeek) {
          event.preventDefault();
        }

        return;
      }

      // Bare digit keys set the active paint/fill tool's opacity when one is active,
      // or the active layer's opacity otherwise (1–9 → 10–90%, 0 → 100%; two quick digits → 0–99%).
      if (/^[0-9]$/.test(event.key) && (!event.shiftKey || shiftTypesDigit(event))) {
        opacityChord.repeat = event.repeat;
        const toolPercent = (digit: number) => toolDigits(`opacity:${store.activeTool}`, digit, event.repeat);
        if (applyOpacityKey(store, Number(event.key), admitEdit, opacityChord, toolPercent)) {
          event.preventDefault();
        }

        return;
      }

      // Shift+Plus / Shift+Minus step the active layer's blend mode forward or back.
      const blendDirection = blendModeKeyDirection(event);
      if (blendDirection !== null) {
        if (cycleBlendModeKey(store, blendDirection, admitEdit)) {
          event.preventDefault();
        }

        return;
      }

      const brushAdjustment = brushKeyAdjustment(event);

      if (brushAdjustment) {
        const patch = brushKeyPatch(store.activeTool, store.toolOptions, brushAdjustment);

        if (patch) {
          store.updateToolOptions(patch);
        }

        event.preventDefault();
        return;
      }

      // Shift+0–9 sets the paint tool's Flow, as the bare digits set its opacity. Shift changes the
      // character, so this reads the physical digit. Keys that print "?", "+" or a bracket were claimed above; one
      // that prints "/" (German and Spanish Shift+7) stays the Ask key, so it is left alone.
      const flowDigit = event.shiftKey && !event.altKey && event.key !== '/' ? /^Digit([0-9])$/.exec(event.code)?.[1] : undefined;
      if (flowDigit !== undefined && applyFlowKey(store, Number(flowDigit), (digit) => toolDigits(`flow:${store.activeTool}`, digit, event.repeat))) {
        event.preventDefault();
        return;
      }

      if (key === 'x' && !event.shiftKey) {
        store.swapColors();
        event.preventDefault();
        return;
      }

      if (key === 'd' && !event.shiftKey) {
        store.resetColors();
        event.preventDefault();
        return;
      }

      // F toggles zen (distraction-free) mode — a full-bleed canvas with chrome hidden.
      if (key === 'f' && !event.shiftKey) {
        store.toggleZenMode();
        event.preventDefault();
        return;
      }

      // Shift+Q toggles the quick mask (GIMP's own binding): paint the selection
      // as an image with brush/pencil/eraser instead of dragging outlines. Dead
      // while the Project Hub is open because the chord is deliberately absent
      // from `editorKeymapAllowedInHub`.
      if (key === 'q' && event.shiftKey) {
        if (event.repeat) {
          return;
        }

        if (hasDocument && admitEdit()) {
          store.toggleQuickMask();
        }

        event.preventDefault();
        return;
      }

      // Arrow keys nudge the selection outline under a selection tool (Shift: 10 px). The Move
      // tool, crop and a focused guide (which owns Arrow from any tool) keep their canvas nudges.
      const nudge = arrowNudge(event.key, event.shiftKey);
      if (nudge) {
        const selection = store.document?.selection;
        const guideFocused = event.target instanceof Element && event.target.closest('[data-canvas-guide-id]') !== null;
        if (isSelectionTool(store.activeTool) && !store.quickMaskActive && !guideFocused && selection?.bounds) {
          event.preventDefault();
          const delta = clampSelectionNudge(selection, nudge);
          if ((delta.x !== 0 || delta.y !== 0) && admitEdit() && store.document) {
            // Consecutive nudges merge into one entry that undoes to where the run started.
            store.setSelectionDirect(shiftSelection(selection, delta), 'Move selection', {
              coalesceKey: SELECTION_NUDGE_KEY,
              undoDocument: store.document,
            });
          }
        }
        return;
      }

      const tool = toolForKey(key, event.shiftKey, store.activeTool);

      if (tool) {
        pickToolByKey(event, tool);
        event.preventDefault();
      }
    };

    const clearBeforeEffectsPeek = () => {
      const store = useEditorStore.getState();

      if (store.compareEffectsPeek) {
        store.setCompareEffectsPeek(false);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Backslash') {
        clearBeforeEffectsPeek();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        clearBeforeEffectsPeek();
      }
    };

    const stopHeldToolKey = listenForHeldToolKey();
    window.addEventListener('blur', clearBeforeEffectsPeek);
    const onKey = (event: KeyboardEvent) => {
      // The two together are the Mac's own: full screen, Minimize, Look Up. No key of the app has both.
      if (event.metaKey && event.ctrlKey) return;
      const command = event.metaKey || event.ctrlKey;
      // One press is one edit: held a moment too long, Merge Down took one layer after another. The browser gets no repeat either.
      if (event.repeat && command && event.code !== '' && heldCommandRef.current === event.code) {
        event.preventDefault();
        return;
      }
      onKeyDown(event);
      // Also where it does nothing here, over a window or a menu: the browser would close all its windows.
      if (isExportAsKey(event)) event.preventDefault();
      if (!event.repeat) heldCommandRef.current = command && event.defaultPrevented && !goesOnWhileHeld(event) ? event.code : null;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopHeldToolKey();
      window.removeEventListener('blur', clearBeforeEffectsPeek);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [actions, dialogs]);
}

/**
 * The tool a bare key selects. Dispatch itself lives in the registry, which owns every tool's
 * shortcut; this wrapper only adds the one stateful case the registry deliberately keeps out of a
 * pure function — re-pressing M cycles the marquee shape rather than reselecting the tool.
 */
export function toolForKey(key: string, shiftKey: boolean, activeTool: ToolId): ToolId | null {
  const tool = toolIdForKey(key, shiftKey);

  if (!tool) {
    return null;
  }

  const { shortcut } = toolDefinition(tool);

  if (shortcut?.kind === 'key' && shortcut.cyclesOption === 'marqueeShape' && activeTool === tool) {
    return cycleMarqueeShape();
  }

  // Shift with the letter of the tool in hand goes on to the next tool of its place in the rail, as in Photoshop.
  // From Move that is Free Transform, whose own Cmd+T a browser tab never hands over.
  if (shiftKey && activeTool === tool) {
    const slot = toolRailSlots().find((tools) => tools.includes(tool)) ?? [];
    return slot[(slot.indexOf(tool) + 1) % slot.length] ?? tool;
  }

  return tool;
}

/** The chords that go on step by step while held: Undo and Redo, zoom, and moving a layer up or down. */
function goesOnWhileHeld(event: KeyboardEvent): boolean {
  return documentHistoryShortcut(event) !== null || /^[-_=+]$/.test(event.key) || bracketDirection(event) !== null;
}

const SELECTION_NUDGE_KEY = 'keymap-selection-nudge';

/** The document-pixel step an unmodified or Shift-held Arrow key asks for, or null for other keys. */
export function arrowNudge(key: string, shiftKey: boolean): { x: number; y: number } | null {
  const step = shiftKey ? 10 : 1;
  switch (key) {
    case 'ArrowLeft': return { x: -step, y: 0 };
    case 'ArrowRight': return { x: step, y: 0 };
    case 'ArrowUp': return { x: 0, y: -step };
    case 'ArrowDown': return { x: 0, y: step };
    default: return null;
  }
}

// Mirrors the canvas drag's `selectionMoveDelta` (src/ui/canvas/hooks/gestureGeometry.ts), which
// lib/shell cannot import: the outline stops at the canvas edge rather than being cut by it.
function clampSelectionNudge(selection: Selection, delta: { x: number; y: number }): { x: number; y: number } {
  const bounds = selection.bounds;
  if (!bounds) return { x: 0, y: 0 };
  return {
    x: Math.min(Math.max(delta.x, -bounds.x), selection.width - bounds.x - bounds.w),
    y: Math.min(Math.max(delta.y, -bounds.y), selection.height - bounds.y - bounds.h),
  };
}

// The same mask moved by an in-bounds whole-pixel delta; only the bounds rows are copied.
function shiftSelection(selection: Selection, delta: { x: number; y: number }): Selection {
  const bounds = selection.bounds!;
  const data = new Float32Array(selection.width * selection.height);
  for (let row = 0; row < bounds.h; row += 1) {
    const from = (bounds.y + row) * selection.width + bounds.x;
    data.set(selection.data.subarray(from, from + bounds.w), (bounds.y + row + delta.y) * selection.width + bounds.x + delta.x);
  }
  return createSelectionFromNormalizedMask(selection.width, selection.height, data, selection.feather,
    { x: bounds.x + delta.x, y: bounds.y + delta.y, w: bounds.w, h: bounds.h });
}

function cycleMarqueeShape(): ToolId {
  const { toolOptions, updateToolOptions } = useEditorStore.getState();
  updateToolOptions({ marqueeShape: toolOptions.marqueeShape === 'rectangle' ? 'ellipse' : 'rectangle' });
  return 'marquee';
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * The `[`/`]` clamp. Exported with `brushSizeStep` because these two functions
 * are the whole keyboard brush-size path and nothing else can reach it: the
 * handler lives inside `useGlobalKeymap`, which is mounted by MenuBar. The range
 * is `toolStatus`'s, so the keys and the Size slider cannot drift apart again.
 */
export function clampBrushSize(value: number, tool?: ToolId, automatic = false): number {
  return Math.min(tool === 'heal' ? healMaxDiameter(automatic) : BRUSH_SIZE_MAX, Math.max(BRUSH_SIZE_MIN, Math.round(value)));
}

export function brushSizeStep(size: number): number {
  if (size >= 500) return 50;
  if (size >= 200) return 20;
  if (size >= 100) return 10;
  if (size >= 30) return 5;
  if (size >= 10) return 2;
  return 1;
}

/** Lands on whole steps, and steps down by the band below, so `[` always undoes `]`. */
function steppedBrushSize(size: number, direction: 1 | -1): number {
  const step = brushSizeStep(direction > 0 ? size : size - 1);
  return direction > 0 ? (Math.floor(size / step) + 1) * step : (Math.ceil(size / step) - 1) * step;
}

/** What a bracket press asks of the brush: which property, and in which direction. */
export interface BrushKeyAdjustment {
  direction: 1 | -1;
  kind: 'hardness' | 'size';
}

/** Resolve `[` / `]` (physical key or character) to `-1` / `1`, or `null` for non-bracket keys. */
function bracketDirection(event: Pick<KeyboardEvent, 'code' | 'key'>): -1 | 1 | null {
  if (event.code === 'BracketLeft' || event.key === '[') {
    return -1;
  }

  if (event.code === 'BracketRight' || event.key === ']') {
    return 1;
  }

  return null;
}

/**
 * The letter of a chord that includes Option. macOS applies Option to the reported character
 * even while Cmd is held (Option+I is a dead key, Option+C is 'ç', Option+G is '©'), so `key`
 * alone never matched there. A reported ASCII letter wins, so a remapped layout keeps its own
 * letters; only a replaced character falls back to the physical key.
 */
function optionChordLetter(event: Pick<KeyboardEvent, 'code' | 'key'>): string {
  const key = event.key.toLowerCase();
  if (/^[a-z]$/.test(key)) return key;

  return /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase() ?? key;
}

/**
 * Runs once every listener has had the key. An open path takes back a point on Shift+Backspace, a picked guide goes with
 * it, and a frame is applied on Enter; the canvas listens after the key map whenever it registers again.
 */
function unlessCanvasTakes(event: KeyboardEvent, run: () => void): void {
  const claimed = event.key === 'F5' ? () => false : () => event.defaultPrevented;
  window.setTimeout(() => { if (!claimed()) run(); }, 0);
}

/** The brush ring and the options row show the new tip, so nothing is said. */
function stepBrushTip(tool: 'brush' | 'eraser', direction: -1 | 1, toEnd: boolean): void {
  void import('./brushTipChoices').then(async ({ brushTipChoices, chooseBrushTip, readImportedTips, steppedBrushTip }) => {
    await readImportedTips();
    const { customBrushTips, decodedBrushTips, toolOptions, updateToolOptions } = useEditorStore.getState();
    updateToolOptions(chooseBrushTip(steppedBrushTip(brushTipChoices(customBrushTips, decodedBrushTips), toolOptions, tool, direction, toEnd), tool));
  }).catch(() => undefined);
}

/** The options row shows the new colors, and a gradient drawn just now takes them. */
function stepGradient(direction: -1 | 1, toEnd: boolean): void {
  void import('./gradientChoices').then(({ steppedGradient }) => {
    const { toolOptions, updateToolOptions } = useEditorStore.getState();
    updateToolOptions(steppedGradient(toolOptions, direction, toEnd));
  }).catch(() => undefined);
}

/** The next layer with a row of its own: what a closed group hides, or one of `held` holds already, is passed over. */
function nextShownLayer({ layers }: Document, from: number, direction: -1 | 1, held: readonly string[] = []): string | undefined {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const passedOver = (parentId: string | null | undefined): boolean => {
    const parent = parentId ? byId.get(parentId) : undefined;
    return parent !== undefined && (parent.collapsed === true || held.includes(parent.id) || passedOver(parent.parentId));
  };
  let at = from + direction;
  while (layers[at] && passedOver(layers[at]!.parentId)) at += direction;
  return layers[at]?.id;
}

/** Adds the next layer below or above the selected ones to the selection; the active layer stays the active one. */
function extendLayerSelection(store: ReturnType<typeof useEditorStore.getState>, direction: -1 | 1): void {
  const { document, selectedLayerIds } = store;
  if (!document?.activeLayerId) return;
  const ids = document.layers.map((layer) => layer.id);
  const places = [document.activeLayerId, ...selectedLayerIds].map((id) => ids.indexOf(id)).filter((place) => place >= 0);
  const next = nextShownLayer(document, direction > 0 ? Math.max(...places) : Math.min(...places), direction, [document.activeLayerId, ...selectedLayerIds]);
  if (next) store.setLayerSelection([...new Set([document.activeLayerId, ...selectedLayerIds, next])], document.activeLayerId);
}

/** Return the id of the layer one step below (-1) or above (+1) the active layer in stack order. */
export function adjacentLayerId(document: Document, direction: -1 | 1): string | null {
  if (document.layers.length === 0) {
    return null;
  }

  const index = document.layers.findIndex((layer) => layer.id === document.activeLayerId);

  if (index < 0) {
    return null;
  }

  return nextShownLayer(document, index, direction) ?? null;
}

/** How soon a second layer-opacity digit must follow the first to make a two-digit percentage. */
export const OPACITY_DIGIT_CHORD_MS = 500;

/** The first digit of a layer-opacity chord, still waiting for a second. */
export interface OpacityDigitChord {
  readonly documentId: string;
  readonly layerId: string;
  readonly digit: number;
  readonly atMs: number;
  readonly coalesceKey: string;
}

let opacityDigitChordSerial = 0;

/**
 * Apply a bare 0–9 opacity key to the active paint/fill tool, or the active layer otherwise.
 * With `layerChord`, a second digit within {@link OPACITY_DIGIT_CHORD_MS} on the same layer makes a
 * two-digit percentage (`3` `5` → 35%, `0` `0` → 0%) and merges into the first digit's History entry.
 * `toolPercent` reads the digits for paint and fill tools, two quick ones as one figure.
 */
export function applyOpacityKey(
  store: Pick<
    ReturnType<typeof useEditorStore.getState>,
    'activeTool' | 'document' | 'setLayerOpacity' | 'updateToolOptions'
  >,
  digit: number,
  admitLayerEdit: () => boolean = () => true,
  layerChord?: { current: OpacityDigitChord | null; repeat?: boolean; nowMs?: number },
  toolPercent: (digit: number) => number | null = singleDigitPercent,
): boolean {
  const percent = digit === 0 ? 100 : digit * 10;

  if (toolHasFamily(store.activeTool, 'paint-dab') && store.activeTool !== 'smudge') {
    const next = toolPercent(digit);
    if (next !== null) store.updateToolOptions({ brushOpacity: next });
    return true;
  }

  if (store.activeTool === 'bucket' || store.activeTool === 'gradient') {
    const next = toolPercent(digit);
    if (next !== null) store.updateToolOptions({ fillOpacity: next });
    return true;
  }

  const activeLayer = activeLayerOf(store.document);

  if (!activeLayer) {
    return false;
  }

  if (!layerChord || !store.document) {
    if (admitLayerEdit()) store.setLayerOpacity(activeLayer.id, percent / 100);
    return true;
  }

  // A held key repeats: it must not turn `4` into 44%, nor undo a finished chord.
  if (layerChord.repeat) return true;

  const nowMs = layerChord.nowMs ?? Date.now();
  const previous = layerChord.current;
  const combines = previous !== null
    && nowMs - previous.atMs <= OPACITY_DIGIT_CHORD_MS
    && previous.documentId === store.document.id
    && previous.layerId === activeLayer.id;
  const coalesceKey = combines ? previous.coalesceKey : `opacity-digits:${++opacityDigitChordSerial}`;
  layerChord.current = combines
    ? null
    : { documentId: store.document.id, layerId: activeLayer.id, digit, atMs: nowMs, coalesceKey };
  const layerPercent = combines ? previous.digit * 10 + digit : percent;
  if (admitLayerEdit()) store.setLayerOpacity(activeLayer.id, layerPercent / 100, { coalesceKey });
  return true;
}

/** On a French keyboard the number row types digits only with Shift, so there Shift+1 is the plain digit 1. */
function shiftTypesDigit(event: Pick<KeyboardEvent, 'code' | 'key' | 'shiftKey'>): boolean {
  return event.shiftKey && event.code === `Digit${event.key}`;
}

/** Apply a Shift+0–9 key to the paint tools that have a Flow slider: 1–9 are 10–90%, 0 is 100%. */
export function applyFlowKey(
  store: Pick<ReturnType<typeof useEditorStore.getState>, 'activeTool' | 'updateToolOptions'>,
  digit: number,
  toolPercent: (digit: number) => number | null = singleDigitPercent,
): boolean {
  if (!toolHasFamily(store.activeTool, 'paint-dab') || store.activeTool === 'smudge' || store.activeTool === 'heal') return false;
  const next = toolPercent(digit);
  if (next !== null) store.updateToolOptions({ brushFlow: next });
  return true;
}

/** Shift+Plus (`+`, or the Equal key) is `1`, Shift+Minus (`_`, or the Minus key) is `-1`; anything else `null`. */
export function blendModeKeyDirection(
  event: Pick<KeyboardEvent, 'altKey' | 'code' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>,
): 1 | -1 | null {
  if (!event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return null;
  if (event.key === '+' || event.code === 'Equal') return 1;
  if (event.key === '_' || event.code === 'Minus') return -1;
  return null;
}

/** The modes the active layer and the layers selected with it can all take; none when one of them has no choice. */
function blendModesForKeys(store: Pick<ReturnType<typeof useEditorStore.getState>, 'document' | 'selectedLayerIds'>): BlendMode[] {
  const activeLayer = activeLayerOf(store.document);
  if (!store.document || !activeLayer) return [];
  const ids = new Set(normalizeLayerOperationIds(store.document, store.selectedLayerIds, 'property'));
  const targets = store.document.layers.filter((layer) => ids.has(layer.id));
  if (targets.length === 0 || targets.some((layer) => layer.type === 'adjustment')) return [];
  const groupsOnly = targets.every((layer) => layer.type === 'group');
  return blendModeOptionGroupsForLayerType(activeLayer.type)
    .flatMap((group) => group.options.map((option) => option.value as BlendMode))
    .filter((mode) => groupsOnly || mode !== 'pass-through');
}

/** Shift+Option with a letter: Photoshop's own letter for a blend mode, on the same layers as {@link cycleBlendModeKey}. */
function setBlendModeKey(
  store: Pick<ReturnType<typeof useEditorStore.getState>, 'document' | 'selectedLayerIds' | 'setLayerBlendMode'>,
  mode: BlendMode,
  admitLayerEdit: () => boolean,
): boolean {
  const activeLayer = activeLayerOf(store.document);
  if (!activeLayer || !blendModesForKeys(store).includes(mode)) return false;
  if (activeLayer.blendMode !== mode && admitLayerEdit()) store.setLayerBlendMode(activeLayer.id, mode);
  return true;
}

/**
 * Step the active layer (and the layers selected with it) to the next or previous blend mode in the
 * Layers panel's list, wrapping at either end. Adjustment layers have only Normal, so they refuse;
 * Pass Through is in the cycle only when every target is a group, as in the dropdown.
 */
export function cycleBlendModeKey(
  store: Pick<ReturnType<typeof useEditorStore.getState>, 'document' | 'selectedLayerIds' | 'setLayerBlendMode'>,
  direction: 1 | -1,
  admitLayerEdit: () => boolean = () => true,
): boolean {
  const activeLayer = activeLayerOf(store.document);
  const modes = blendModesForKeys(store);
  if (!activeLayer) return false;
  if (modes.length < 2) return false;
  const index = modes.indexOf(activeLayer.blendMode);
  const next = modes[index < 0 ? 0 : (index + direction + modes.length) % modes.length]!;
  if (admitLayerEdit()) store.setLayerBlendMode(activeLayer.id, next);
  return true;
}

/**
 * Resolve a bracket press into a brush adjustment, or `null` when the key is not
 * a bracket at all.
 *
 * `Shift+[` and `Shift+]` are published by the cheat sheet and by both manual
 * pages, and until now they could never fire: on every standard layout
 * Shift+BracketLeft emits `event.key === '{'`, so a handler keyed on the produced
 * CHARACTER never entered the branch that reads `shiftKey`. The physical key is
 * therefore read first — the same code-not-key idiom this file already uses for
 * `Quote` and `Backslash` — and the character stays as the fallback so layouts
 * that put the brackets on some other physical key keep the size path.
 *
 * Exported beside {@link clampBrushSize} and {@link brushSizeStep} for the same
 * reason: the handler lives inside `useGlobalKeymap`, which only MenuBar mounts,
 * so these three functions are the whole testable keyboard brush path.
 */
export function brushKeyAdjustment(
  event: Pick<KeyboardEvent, 'code' | 'key' | 'shiftKey'>,
): BrushKeyAdjustment | null {
  const direction = bracketDirection(event);

  if (direction === null) {
    return null;
  }

  return { direction, kind: event.shiftKey ? 'hardness' : 'size' };
}

/**
 * What a bracket press changes for the tool in hand, or `null` when that tool
 * has no such control. Before 2026-12-20 the handler wrote `brushSize` and
 * `brushHardness` whatever the tool: on Liquify the ring and Size slider stayed
 * frozen while Brush's size moved unseen, and on Move or Text the same.
 */
export function brushKeyPatch(
  activeTool: ToolId,
  options: Pick<ToolOptionsState, 'brushHardness' | 'brushSize' | 'brushTipId' | 'eraserTipId' | 'healAutomatic' | 'healHardness' | 'liquifySize' | 'quickSelectSize'>,
  adjustment: BrushKeyAdjustment,
): Partial<ToolOptionsState> | null {
  // The ring is the registry's `brush-cursor` family; a tool without one has no brush to resize.
  if (!toolHasFamily(activeTool, 'brush-cursor')) {
    return null;
  }
  const { direction } = adjustment;
  if (adjustment.kind === 'hardness') {
    return brushHasHardness(activeTool, options) ? brushHardnessKeyPatch(activeTool, options, direction) : null;
  }
  const own = ownBrushSize(activeTool);
  if (own) {
    const next = steppedBrushSize(options[own.option], direction);
    return { [own.option]: Math.min(own.max, Math.max(own.min, next)) };
  }
  const size = activeTool === 'heal' ? healEffectiveDiameter(options.brushSize, options.healAutomatic === true) : options.brushSize;
  return { brushSize: clampBrushSize(steppedBrushSize(size, direction), activeTool, options.healAutomatic === true) };
}

/**
 * The Shift+[ / Shift+] patch: Heal keeps its own hardness, so with Heal active
 * the step moves `healHardness` from the value its slider shows and stays inside
 * Heal's range; every other tool moves `brushHardness` over 0-100.
 */
export function brushHardnessKeyPatch(
  activeTool: ToolId,
  options: Pick<ToolOptionsState, 'brushHardness' | 'healAutomatic' | 'healHardness'>,
  direction: -1 | 1,
): Pick<Partial<ToolOptionsState>, 'brushHardness' | 'healHardness'> {
  if (activeTool === 'heal') {
    const automatic = options.healAutomatic === true;
    const next = healEffectiveHardness(options.healHardness, automatic) + direction * 5;
    return { healHardness: Math.max(automatic ? HEAL_HARDNESS_MIN_AUTOMATIC : 0, Math.min(HEAL_HARDNESS_MAX, next)) };
  }
  return { brushHardness: clampPercent(options.brushHardness + direction * 5) };
}
