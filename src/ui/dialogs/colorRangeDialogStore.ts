import { create } from 'zustand';

import {
  clampColorRangeFeather,
  clampColorRangeThreshold,
  colorRangeReference,
  type ColorRangeSettings,
} from '@/lib/color/colorRange';
import type { PixelBuffer } from '@/lib/export/encode';
import { applyFeatherRadius, type Selection, type SelectionBounds } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { selectByColor } from '@/tools/select/fuzzy';

const DEFAULT_COLOR_RANGE_SETTINGS: ColorRangeSettings = {
  antialias: true,
  color: '#808080',
  criterion: 'composite',
  feather: 0,
  mode: 'replace',
  threshold: 15,
};

interface ColorRangeDialogStore {
  open: boolean;
  previewBounds: SelectionBounds | null;
  session: number;
  settings: ColorRangeSettings;
  closeDialog(): void;
  openDialog(settings: ColorRangeSettings): void;
  setPreviewBounds(bounds: SelectionBounds | null): void;
  setOpen(open: boolean): void;
  updateSettings(patch: Partial<ColorRangeSettings>): void;
}

/**
 * Tiny eager state seam for the lazy Color Range surface. MenuBar can request
 * the dialog without importing its presentation or sampling lifecycle.
 */
export const useColorRangeDialogStore = create<ColorRangeDialogStore>((set) => ({
  open: false,
  previewBounds: null,
  session: 0,
  settings: DEFAULT_COLOR_RANGE_SETTINGS,
  closeDialog: () => set({ open: false, previewBounds: null }),
  openDialog: (settings) => set((state) => ({
    open: true,
    previewBounds: null,
    session: state.session + 1,
    settings,
  })),
  setPreviewBounds: (previewBounds) => set({ previewBounds }),
  setOpen: (open) => set(open ? { open: true } : { open: false, previewBounds: null }),
  updateSettings: (patch) => set((state) => ({ settings: { ...state.settings, ...patch } })),
}));

/** Opens Select ▸ Color Range with the current selection-tool defaults. */
export function openColorRangeDialog(): boolean {
  const state = useEditorStore.getState();

  if (!state.document) {
    return false;
  }

  useColorRangeDialogStore.getState().openDialog({
    antialias: state.toolOptions.wandAntialias,
    color: state.foregroundColor,
    criterion: state.toolOptions.wandCriterion,
    feather: state.toolOptions.featherRadius,
    mode: state.toolOptions.selectionMode,
    threshold: state.toolOptions.wandThreshold,
  });
  return true;
}

/**
 * The shared GIMP-style Color Range math used by both the reviewed dialog and
 * MenuBar's parameterized headless command path.
 */
export function colorRangeSelectionFromPixels(
  pixels: PixelBuffer,
  settings: ColorRangeSettings,
): Selection {
  const selection = selectByColor(pixels, colorRangeReference(settings.color), {
    antialias: settings.antialias,
    criterion: settings.criterion,
    threshold: clampColorRangeThreshold(settings.threshold),
  });

  return applyFeatherRadius(selection, clampColorRangeFeather(settings.feather), true);
}
