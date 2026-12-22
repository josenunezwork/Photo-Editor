import { create } from 'zustand';

/** What Quick Mask and a mask's Overlay view color the hidden areas with. Paint over the photo, so not theme colors. */
export const MASK_TINTS = [
  { id: 'red', label: 'Red', rgb: [255, 0, 0] },
  { id: 'yellow', label: 'Yellow', rgb: [255, 214, 0] },
  { id: 'green', label: 'Green', rgb: [0, 200, 80] },
  { id: 'blue', label: 'Blue', rgb: [0, 96, 255] },
] as const;

export type MaskTint = (typeof MASK_TINTS)[number];

const STORAGE_KEY = 'gimpshop:maskTint:v1';

function storedTint(): MaskTint {
  try {
    const id = globalThis.localStorage.getItem(STORAGE_KEY);
    return MASK_TINTS.find((tint) => tint.id === id) ?? MASK_TINTS[0];
  } catch {
    return MASK_TINTS[0];
  }
}

export const useMaskTintStore = create<{ readonly tint: MaskTint }>(() => ({ tint: storedTint() }));

export function chooseMaskTint(tint: MaskTint): void {
  useMaskTintStore.setState({ tint });
  // A browser that refuses storage still shows the choice until the page closes.
  try { globalThis.localStorage.setItem(STORAGE_KEY, tint.id); } catch { /* private window */ }
}
