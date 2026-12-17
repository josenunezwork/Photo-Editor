import { create } from 'zustand';

/**
 * Opt-in browser preference for local learned inpainting (MI-GAN on WebGPU).
 * Defaults off: missing, malformed, or unreadable storage always reads `false`, so no model code
 * or weights ever load until the person explicitly turns the setting on.
 */
export const LOCAL_LEARNED_INPAINT_STORAGE_KEY = 'gimpshop:localLearnedInpaint';

export type LocalInpaintPreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function readLocalLearnedInpaintPreference(
  storage?: Pick<Storage, 'getItem'> | null,
): boolean {
  try {
    const store = storage === undefined
      ? (typeof localStorage === 'undefined' ? null : localStorage)
      : storage;
    return store?.getItem(LOCAL_LEARNED_INPAINT_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

interface LocalInpaintPreferenceState {
  readonly enabled: boolean;
  readonly setEnabled: (enabled: boolean) => void;
}

export const useLocalInpaintPreference = create<LocalInpaintPreferenceState>(set => ({
  enabled: readLocalLearnedInpaintPreference(),
  setEnabled: enabled => {
    const next = enabled === true;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LOCAL_LEARNED_INPAINT_STORAGE_KEY, String(next));
      }
    } catch {
      /* The current page still honors the choice. */
    }
    set({ enabled: next });
  },
}));

/** Synchronous check used by the draft source before touching any lazy model loader. */
export function isLocalLearnedInpaintEnabled(): boolean {
  return useLocalInpaintPreference.getState().enabled === true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === LOCAL_LEARNED_INPAINT_STORAGE_KEY || event.key === null) {
      useLocalInpaintPreference.setState({ enabled: readLocalLearnedInpaintPreference() });
    }
  });
}
