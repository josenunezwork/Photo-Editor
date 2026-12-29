import { normalizeHexColor } from '@/lib/color/color';
import {
  appendPinnedColorSampler,
  createPinnedColorSampler,
  refreshPinnedColorSampler as refreshPinnedColorSamplerRecord,
  removePinnedColorSampler,
  renamePinnedColorSampler as renamePinnedColorSamplerRecord,
  type ColorSamplerDocumentContext,
  type PinnedColorSampler,
} from '@/lib/color/colorSamplers';
import { loadPinnedColorSamplers, persistPinnedColorSamplers } from '@/lib/shell/pinnedColorSamplers';
import type { Document } from '@/model/Document';
import type { PickedColorReadout } from '@/model/EditorValueTypes';

type SetState<State> = (
  partial: Partial<ColorSamplerSliceState> | ((state: State) => Partial<ColorSamplerSliceState>),
) => void;

export interface ColorSamplerSliceState {
  document: Document | null;
  lastPickedColor: PickedColorReadout | null;
  lastPickedColorContext: ColorSamplerDocumentContext | null;
  pinnedColorSamplers: PinnedColorSampler[];
}

export interface ColorSamplerSlice {
  lastPickedColor: PickedColorReadout | null;
  lastPickedColorContext: ColorSamplerDocumentContext | null;
  pinnedColorSamplers: PinnedColorSampler[];
  recordPickedColor: (readout: PickedColorReadout) => void;
  pinLastPickedColor: (name?: string) => string | null;
  renamePinnedColorSampler: (id: string, name: string) => void;
  deletePinnedColorSampler: (id: string) => void;
  clearPinnedColorSamplers: () => void;
  refreshPinnedColorSampler: (id: string) => boolean;
}

export interface ColorSamplerSlicePorts<State extends ColorSamplerSliceState> {
  set: SetState<State>;
  get: () => State;
  assertWorkspaceMutationAllowed(): void;
  /**
   * The store's document-context capture for a readout (active-layer aware);
   * injected because it reads the store's active-layer resolution.
   */
  colorSamplerContext(document: Document | null, readout: PickedColorReadout): ColorSamplerDocumentContext;
}

function nextPinnedColorSamplerName(records: readonly PinnedColorSampler[]): string {
  const names = new Set(records.map((record) => record.name));

  for (let index = 1; index <= records.length + 1; index += 1) {
    const name = `Saved pick ${index}`;

    if (!names.has(name)) {
      return name;
    }
  }

  return 'Saved pick';
}

export function createColorSamplerSlice<State extends ColorSamplerSliceState>(
  ports: ColorSamplerSlicePorts<State>,
): ColorSamplerSlice {
  const { set, get, assertWorkspaceMutationAllowed, colorSamplerContext } = ports;

  return {
    lastPickedColor: null,
    lastPickedColorContext: null,
    pinnedColorSamplers: loadPinnedColorSamplers(),
    recordPickedColor: (readout) => { assertWorkspaceMutationAllowed(); return set((state) => {
      const normalized = normalizeHexColor(readout.hex);

      if (!normalized) {
        return {};
      }

      const lastPickedColor = { ...readout, hex: normalized };

      return {
        lastPickedColor,
        lastPickedColorContext: colorSamplerContext(state.document, lastPickedColor),
      };
    }); },
    pinLastPickedColor: (name) => {
      const state = get();

      if (!state.lastPickedColor) {
        return null;
      }

      const record = createPinnedColorSampler(
        state.lastPickedColor,
        state.lastPickedColorContext ?? colorSamplerContext(state.document, state.lastPickedColor),
        { name: name ?? nextPinnedColorSamplerName(state.pinnedColorSamplers) },
      );

      if (!record) {
        return null;
      }

      const pinnedColorSamplers = appendPinnedColorSampler(state.pinnedColorSamplers, record);
      persistPinnedColorSamplers(pinnedColorSamplers, state.pinnedColorSamplers);
      set({ pinnedColorSamplers });
      return record.id;
    },
    renamePinnedColorSampler: (id, name) => set((state) => {
      const existing = state.pinnedColorSamplers.find((record) => record.id === id);
      const normalizedName = name.trim().slice(0, 80);

      if (!existing || normalizedName.length === 0 || normalizedName === existing.name) {
        return {};
      }

      const pinnedColorSamplers = renamePinnedColorSamplerRecord(state.pinnedColorSamplers, id, normalizedName);
      persistPinnedColorSamplers(pinnedColorSamplers, state.pinnedColorSamplers);
      return { pinnedColorSamplers };
    }),
    deletePinnedColorSampler: (id) => set((state) => {
      if (!state.pinnedColorSamplers.some((record) => record.id === id)) {
        return {};
      }

      const pinnedColorSamplers = removePinnedColorSampler(state.pinnedColorSamplers, id);
      persistPinnedColorSamplers(pinnedColorSamplers, state.pinnedColorSamplers);
      return { pinnedColorSamplers };
    }),
    clearPinnedColorSamplers: () => set((state) => {
      if (state.pinnedColorSamplers.length === 0) {
        return {};
      }

      persistPinnedColorSamplers([], state.pinnedColorSamplers);
      return { pinnedColorSamplers: [] };
    }),
    refreshPinnedColorSampler: (id) => {
      const state = get();

      if (!state.lastPickedColor || !state.pinnedColorSamplers.some((record) => record.id === id)) {
        return false;
      }

      const pinnedColorSamplers = refreshPinnedColorSamplerRecord(
        state.pinnedColorSamplers,
        id,
        state.lastPickedColor,
        state.lastPickedColorContext ?? colorSamplerContext(state.document, state.lastPickedColor),
      );
      persistPinnedColorSamplers(pinnedColorSamplers, state.pinnedColorSamplers);
      set({ pinnedColorSamplers });
      return true;
    },
  };
}
