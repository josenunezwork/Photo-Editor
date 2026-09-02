// Thin, feature-detected wrapper around the browser EyeDropper API
// (https://developer.mozilla.org/docs/Web/API/EyeDropper). Chromium-only today, so every
// caller must gate its UI on eyeDropperSupported(). Kept separate + typed because the DOM
// lib does not always ship these definitions and so the picking flow can be unit-tested.

export interface EyeDropperResult {
  /** Picked color as a 7-char sRGB hex string, e.g. "#1a2b3c". */
  sRGBHex: string;
}

interface EyeDropperInstance {
  open: (options?: { signal?: AbortSignal }) => Promise<EyeDropperResult>;
}

type EyeDropperConstructor = new () => EyeDropperInstance;

type MaybeEyeDropperWindow = { EyeDropper?: EyeDropperConstructor };

function resolveWindow(win?: MaybeEyeDropperWindow): MaybeEyeDropperWindow | null {
  if (win) {
    return win;
  }

  return typeof window === 'undefined' ? null : (window as unknown as MaybeEyeDropperWindow);
}

export function eyeDropperSupported(win?: MaybeEyeDropperWindow): boolean {
  const target = resolveWindow(win);

  return Boolean(target && typeof target.EyeDropper === 'function');
}

/** True when the rejection is the user simply dismissing the picker (Esc / click-away). */
export function isEyeDropperAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * Open the native screen color picker and resolve to the picked sRGB hex, or `null` when the
 * API is unavailable. Rejections (including user cancel — check with isEyeDropperAbort) propagate.
 */
export async function pickScreenColor(win?: MaybeEyeDropperWindow): Promise<string | null> {
  const target = resolveWindow(win);

  if (!target || typeof target.EyeDropper !== 'function') {
    return null;
  }

  const instance = new target.EyeDropper();
  const result = await instance.open();

  return result.sRGBHex;
}
