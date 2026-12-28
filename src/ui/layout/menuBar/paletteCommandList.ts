import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { READY_SHAPE_KEYS, READY_SHAPE_NAMES } from '@/lib/vector/readyShapeNames';
import { armReadyShape } from '@/ui/layout/readyShapeArm';
import { isSupportedOpPresetNode, OP_PRESETS } from '@/engine/ops/presets';
import { editorCommandAutomationMeta } from '@/lib/automation/recipe/editorCommands';
import { commandPaletteToolTitle, joinCommandKeywords, type PaletteCommand } from '@/lib/command/commandPaletteCore';
import { cropPresetCommands } from '@/lib/command/cropPresetCommands';
import { canDragFileOut, pointAtDragOut } from '@/lib/export/dragOut';
import { APPEARANCE_COPY } from '@/lib/platform/appearanceCopy';
import { lookStepWitness } from '@/lib/automation/recipe/lookStep';
import { APP_NAME } from '@/lib/brand';
import { effectPresetSaveMeta } from '@/lib/effect/effectMeta';
import { effectsSeenOn } from '@/lib/effect/lookOnLayer';
import { putLookOn } from '@/lib/effect/putLookOn';
import { HISTOGRAM_COPY } from '@/lib/shell/autoEnhanceCopy';
import { TOOL_LABELS, TOOL_SHORTCUTS } from '@/lib/shell/keymap';
import { menuItemRequiresInput } from '@/lib/shell/menuCommands';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { layerStylePresetPaletteCommandMeta, lookPresetPaletteCommandMeta, textStylePresetPaletteCommandMeta } from '@/lib/shell/presetPaletteCommands';
import { TEXT_STYLE_PRESETS } from '@/lib/text/textStylePresets';
import type { Document } from '@/model/Document';
import type { ToolId } from '@/model/EditorValueTypes';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { CORNER_RADIUS_LABEL, focusToolOption } from '@/ui/layout/focusToolOption';
import { arrangePaletteCommands } from '@/ui/layout/menuBar/arrangePaletteCommands';
import { darkenPaletteCommands } from '@/ui/layout/menuBar/darkenPaletteCommands';
import { quickPhotoEditCommands } from '@/ui/layout/menuBar/quickPhotoEditCommands';
import { steadyPaletteCommands } from '@/ui/canvas/hand/steadyOptions';
import { menuCommandTitle, menuLeafPaletteId } from '@/ui/layout/menuBar/menuCommandTitle';
import { plainRowOriginalLabel, type WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

export type CommandAliasLookup = (title: string) => string | undefined;

const visibleDialogCommandTitles = new Set([
  `About ${APP_NAME}`,
  'Apply Layer Mask',
  'Clear History',
  'Crop to Selection',
  'Delete Layer',
  'Delete Layer Mask',
  'Flatten Image',
  'Keyboard Shortcuts',
  'Merge Down',
  'Reset Workspace',
]);

function forEachDropdownLeaf(items: DropdownItem[], visit: (item: DropdownItem, path: string) => void, path = ''): void {
  for (const item of items) {
    if (item.children?.length) {
      forEachDropdownLeaf(item.children, visit, path + ' › ' + item.label);
      continue;
    }

    visit(item, path);
  }
}

const pickerPaletteOptions = [
  { id: 'target-foreground', title: 'Color Picker: Sample Foreground', options: { pickerTarget: 'foreground' } },
  { id: 'target-background', title: 'Color Picker: Sample Background', options: { pickerTarget: 'background' } },
  { id: 'source-merged', title: 'Color Picker: Source Merged', options: { pickerSampleMerged: true } },
  { id: 'source-layer', title: 'Color Picker: Source Layer', options: { pickerSampleMerged: false } },
  { id: 'sample-point', title: 'Color Picker: Point Sample', options: { pickerSampleSize: 1 } },
  { id: 'sample-3x3', title: 'Color Picker: 3×3 Average', options: { pickerSampleSize: 3 } },
  { id: 'sample-5x5', title: 'Color Picker: 5×5 Average', options: { pickerSampleSize: 5 } },
] as const;

/** Returns why Save Look is unavailable, or null when the active layer has saveable adjustments. */
export function saveLookDisabledReason(document: Document | null, hasActiveLayer: boolean): string | null {
  if (!document) return menuCommandsCopy.openOrCreateDocument;
  const activeLayer = activeLayerOf(document);
  if (!hasActiveLayer || !activeLayer) return 'Select a layer to save a look';
  const seen = effectsSeenOn(document, activeLayer.id);
  const meta = effectPresetSaveMeta(seen.length, seen.filter(isSupportedOpPresetNode).length, activeLayer.type === 'group');
  return meta.disabled ? meta.tooltip : null;
}

export interface PaletteCommandListContext extends Pick<EditorState,
  'applyTextStylePreset' | 'customLayerStylePresets' | 'customPresets' | 'customTextStylePresets' |
  'setActiveTool' | 'updateToolOptions'
> {
  actions: CanvasActions | null;
  applyLayerStylePreset: (presetId: string) => void;
  canApplyLayerStylePreset: boolean;
  canApplyLookPreset: boolean;
  canApplyTextStylePreset: boolean;
  commandAliasKeywords: CommandAliasLookup | null;
  hasActiveLayer: boolean;
  hasDocument: boolean;
  layerStylePresetRefusal: string | null;
  menusWithDisabledReasons: readonly WorkspaceMenu[];
  openHistogram: () => void;
  openLooks: () => void;
  openSaveLook: () => void;
  saveLookDisabledReason: string | null;
}

/** The commands Search Commands and Ask read, in the order they list them. */
export function paletteCommandList(context: PaletteCommandListContext): PaletteCommand[] {
  const {
    actions, applyLayerStylePreset, applyTextStylePreset, canApplyLayerStylePreset, canApplyLookPreset,
    canApplyTextStylePreset, commandAliasKeywords, customLayerStylePresets, customPresets, customTextStylePresets,
    hasActiveLayer, hasDocument, layerStylePresetRefusal, menusWithDisabledReasons, openHistogram, openLooks,
    openSaveLook, saveLookDisabledReason: saveLookRefusal, setActiveTool, updateToolOptions,
  } = context;
  const paletteCommands: PaletteCommand[] = [];
  const { runEdit } = inlineTextDraftAdmission(actions);

  // Cross-menu places keyed by explicit command id: a command that moved visually to another menu (e.g. Image → Filter)
  // keeps its registered group/id in its origin menu's paletteOnly list while reporting its new visual menuPath here.
  const placesById = new Map<string, string>();
  for (const menu of menusWithDisabledReasons) {
    forEachDropdownLeaf(menu.items, (item, path) => {
      if (item.label === '-' || !item.commandId) return;
      if (!placesById.has(item.commandId)) placesById.set(item.commandId, menu.label + path);
    });
  }

  for (const menu of menusWithDisabledReasons) {
    // A plain-label row is `menuOnly` and its command sits in `paletteOnly`, so the place comes from the row and is read by title.
    const places = new Map<string, string>();
    forEachDropdownLeaf(menu.items, (item, path) => {
      if (item.label === '-') return;
      const place = menu.label + path;
      places.set(menuCommandTitle(item), place);
      const original = item.menuOnly ? (item.originalLabel ?? plainRowOriginalLabel(item.label)) : undefined;
      if (original) places.set(menuCommandTitle({ ...item, label: original }), place);
    });
    const paletteOnlyByLabel = new Map<string, DropdownItem[]>();
    forEachDropdownLeaf(menu.paletteOnly ?? [], (item) => {
      if (item.label === '-' || !item.onSelect) return;
      const list = paletteOnlyByLabel.get(item.label) ?? [];
      list.push(item);
      paletteOnlyByLabel.set(item.label, list);
    });
    const emittedInPlace = new Set<DropdownItem>();
    const orderedLeaves: DropdownItem[] = [];
    forEachDropdownLeaf(menu.items, (item) => {
      if (item.label === '-') return;
      if (item.menuOnly) {
        const original = item.originalLabel ?? plainRowOriginalLabel(item.label);
        const match = original ? paletteOnlyByLabel.get(original)?.shift() : undefined;
        if (match) {
          emittedInPlace.add(match);
          orderedLeaves.push(match);
        }
        return;
      }
      if (item.onSelect) orderedLeaves.push(item);
    });
    forEachDropdownLeaf(menu.paletteOnly ?? [], (item) => {
      if (item.label !== '-' && item.onSelect && !item.menuOnly && !emittedInPlace.has(item)) orderedLeaves.push(item);
    });
    for (const item of orderedLeaves) {
      const onSelect = item.onSelect!;

      const title = menuCommandTitle(item);

      const automation = item.humanOnly ? undefined : editorCommandAutomationMeta(menu.label, title, {
        id: item.commandId,
        requiresInput: Boolean(item.requiresInput) || menuItemRequiresInput(item.opensDialog, title, visibleDialogCommandTitles),
        // Declared at the definition site above when the command is destructive
        // or externally visible; undeclared items fall back to title inference.
        ...(item.sideEffect ? { sideEffect: item.sideEffect } : {}),
      });

      const id = menuLeafPaletteId(menu.label, item, automation?.id);
      const menuPath = places.get(title) ?? placesById.get(id);
      const appearanceInUse = item.actionKey?.startsWith('appearance:') === true && item.checked === true;

      paletteCommands.push({
        ...(automation ? { automation } : {}),
        ...(item.humanOnly ? { humanOnly: true, ...(item.opensDialog ? { opensWindow: true as const } : {}) } : {}),
        ...(item.managesFocusOnClose ? { managesFocusOnClose: true } : {}),
        id,
        title,
        ...(menu.label === 'Edit' && title === 'Free Transform' ? { actionKey: 'tool:transform' } : item.actionKey ? { actionKey: item.actionKey } : {}),
        group: menu.label,
        ...(menuPath ? { menuPath } : {}),
        shortcut: item.shortcut,
        keywords: joinCommandKeywords(
          item.commandId === 'editor.window.agent-run' ? 'agent run local automation ai assistant prompt engine'
            : item.commandId === 'editor.view.toggle-theme' ? 'dark mode light mode theme appearance'
            : item.actionKey?.startsWith('appearance:') ? 'theme appearance mode color scheme'
            : item.commandId === 'editor.file.review-recovery-checkpoints' ? 'recovery autosave crash restore checkpoints'
            : item.commandAliasTitle ? commandAliasKeywords?.(item.commandAliasTitle) : undefined,
          commandAliasKeywords?.(title),
        ),
        enabled: !item.disabled && !appearanceInUse,
        ...(appearanceInUse ? { disabledReason: APPEARANCE_COPY.alreadyOn } : item.disabledReason ? { disabledReason: item.disabledReason } : {}),
        ...(item.alreadySatisfied ? { alreadySatisfied: true } : {}),
        run: onSelect,
      });
    }
  }

  paletteCommands.push({
    id: 'human:inspector:histogram',
    title: HISTOGRAM_COPY.title,
    group: 'View',
    keywords: 'tone readout',
    humanOnly: true,
    managesFocusOnClose: true,
    enabled: hasActiveLayer,
    ...(hasActiveLayer ? {} : { disabledReason: hasDocument ? HISTOGRAM_COPY.needsLayer : menuCommandsCopy.openOrCreateDocument }),
    run: openHistogram,
  });

  paletteCommands.push({
    id: 'human:inspector:looks',
    title: 'Browse Looks',
    group: 'Looks',
    keywords: 'looks effect presets styles filter gallery preview audition',
    humanOnly: true,
    managesFocusOnClose: true,
    enabled: hasActiveLayer,
    ...(hasActiveLayer ? {} : { disabledReason: hasDocument ? 'Select a layer to browse looks' : menuCommandsCopy.openOrCreateDocument }),
    run: openLooks,
  });

  paletteCommands.push({
    id: 'human:inspector:save-look',
    title: 'Save Look',
    group: 'Looks',
    keywords: 'save look save preset save style save effects custom look reusable look',
    humanOnly: true,
    managesFocusOnClose: true,
    enabled: saveLookRefusal === null,
    ...(saveLookRefusal === null ? {} : { disabledReason: saveLookRefusal }),
    run: openSaveLook,
  });

  if (canDragFileOut()) {
    paletteCommands.push({
      id: 'human:file:drag-photo-out',
      title: 'Drag Your Photo Out',
      group: 'File',
      keywords: 'drag drop desktop finder folder mail email picture file export layer png',
      humanOnly: true,
      enabled: hasDocument,
      ...(hasDocument ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
      run: pointAtDragOut,
    });
  }

  for (const toolId of Object.keys(TOOL_LABELS) as ToolId[]) {
    paletteCommands.push({
      id: `tool:${toolId}`,
      actionKey: `tool:${toolId}`,
      title: commandPaletteToolTitle(toolId, TOOL_LABELS[toolId]),
      group: 'Tools',
      shortcut: TOOL_SHORTCUTS[toolId],
      keywords: joinCommandKeywords('tool select', commandAliasKeywords?.(TOOL_LABELS[toolId])),
      enabled: true,
      run: () => setActiveTool(toolId),
    });
  }

  paletteCommands.push({
    id: 'human:tool-options:corner-radius',
    title: 'Rounded Corners',
    group: 'Tool Options',
    keywords: 'corner radius round rounding rounded rectangle square shape',
    humanOnly: true,
    managesFocusOnClose: true,
    enabled: hasDocument,
    ...(hasDocument ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
    run: () => {
      setActiveTool('shape');
      armReadyShape(null);
      // A chosen rectangle shows its own radius whatever this says; otherwise it is the next one drawn that gets it.
      updateToolOptions({ shapeKind: 'rect' });
      focusToolOption(CORNER_RADIUS_LABEL);
    },
  });

  paletteCommands.push({
    id: 'human:tool-options:line',
    title: 'Draw Line',
    group: 'Tool Options',
    keywords: 'line straight line rule divider draw line segment shape',
    humanOnly: true,
    enabled: hasDocument,
    ...(hasDocument ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
    run: () => {
      setActiveTool('shape');
      armReadyShape(null);
      updateToolOptions({ shapeKind: 'line', shapeLineHeads: 'none' });
    },
  });

  paletteCommands.push({
    id: 'tool-options:arrow',
    title: 'Draw Arrow',
    group: 'Tool Options',
    keywords: 'arrow add arrow pointer arrowhead line callout point at shape',
    enabled: hasDocument,
    ...(hasDocument ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
    run: () => {
      setActiveTool('shape');
      armReadyShape(null);
      updateToolOptions({ shapeKind: 'line', shapeLineHeads: 'end' });
    },
  });

  // Each ready shape by its everyday name; the drawings load only when one is chosen.
  for (const key of READY_SHAPE_KEYS) {
    const [name, , words] = READY_SHAPE_NAMES[key];
    const title = `Draw ${name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())}`;
    paletteCommands.push({
      id: `human:tool-options:ready-shape:${key}`,
      title,
      group: 'Tool Options',
      keywords: `${words} ready shape`,
      humanOnly: true,
      enabled: hasDocument,
      ...(hasDocument ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
      run: () => {
        setActiveTool('shape');
        void import('@/ui/layout/ReadyShapesMenu').then(({ pickReadyShapeByKey }) => pickReadyShapeByKey(key),
          () => actions?.showToast(`${title} did not load. Check your connection, then try again.`, 'error'));
      },
    });
  }

  paletteCommands.push(...arrangePaletteCommands(actions), ...darkenPaletteCommands(actions), ...quickPhotoEditCommands(actions), ...steadyPaletteCommands(useEditorStore.getState()));

  paletteCommands.push(...cropPresetCommands(actions?.startCropPreview, hasDocument, commandAliasKeywords ?? undefined));

  for (const option of pickerPaletteOptions) {
    paletteCommands.push({
      id: `tool-options:picker:${option.id}`,
      title: option.title,
      group: 'Tool Options',
      keywords: commandAliasKeywords?.(option.title),
      enabled: true,
      run: () => {
        setActiveTool('picker');
        updateToolOptions(option.options);
      },
    });
  }

  for (const preset of [...OP_PRESETS, ...customPresets]) {
    const meta = lookPresetPaletteCommandMeta(preset, canApplyLookPreset);

    paletteCommands.push({
      ...meta,
      run: () => {
        const refusal = putLookOn(preset, 1, undefined, actions?.smallPhotoSource, lookStepWitness);
        if (refusal) actions?.showToast(refusal, 'refused');
      },
    });
  }

  for (const preset of [...LAYER_STYLE_PRESETS, ...customLayerStylePresets]) {
    const meta = layerStylePresetPaletteCommandMeta(preset, canApplyLayerStylePreset);

    paletteCommands.push({
      ...meta,
      disabledReason: layerStylePresetRefusal ?? meta.disabledReason,
      run: () => runEdit(() => applyLayerStylePreset(preset.id)),
    });
  }

  for (const preset of [...TEXT_STYLE_PRESETS, ...customTextStylePresets]) {
    const meta = textStylePresetPaletteCommandMeta(preset, canApplyTextStylePreset);

    paletteCommands.push({
      ...meta,
      run: () => runEdit(() => {
        const { document } = useEditorStore.getState();
        if (!document) { applyTextStylePreset(preset.id); return; }
        void import('@/state/photoUnderWords').then(({ photoUnderWords }) => {
          if (useEditorStore.getState().document === document) applyTextStylePreset(preset.id, undefined, photoUnderWords(document, document.activeLayerId, actions?.smallPhotoSource?.()));
        }, () => undefined);
      }),
    });
  }

  // Menu rows write their reason unconditionally beside `disabled`. A command that can run has none: every
  // reader (palette, Ask's tool buttons, the automation descriptor) may then show a reason whenever it has one.
  return paletteCommands.map((command): PaletteCommand => {
    if (!command.enabled || command.disabledReason === undefined) return command;
    const { disabledReason: _unused, ...runnable } = command;
    return runnable;
  });
}
