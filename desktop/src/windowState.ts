// Where the app window was, so it reopens there: one small JSON file in the app's data folder.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface WindowState { readonly bounds: Rect; readonly maximized: boolean; readonly fullScreen: boolean }

export const DEFAULT_SIZE = { width: 1440, height: 900 } as const;
export const MIN_SIZE = { width: 960, height: 600 } as const;
/** How much of the top row must be on a screen for a hand to drag the window back. */
const GRAB = { width: 160, height: 24 } as const;
const SAVE_DELAY_MS = 400;

const overlap = (startA: number, sizeA: number, startB: number, sizeB: number) =>
  Math.min(startA + sizeA, startB + sizeB) - Math.max(startA, startB);

/**
 * The bounds to open with. A window whose top row is no longer on any screen (a display was unplugged) keeps its
 * size, as far as it fits, and is centred on the main screen. `workAreas[0]` is the main screen.
 */
export function placeWindow(saved: Rect | null, workAreas: readonly Rect[]): Rect | typeof DEFAULT_SIZE {
  const main = workAreas[0];
  if (main === undefined) return DEFAULT_SIZE;
  if (saved !== null && workAreas.some(area =>
    overlap(saved.x, saved.width, area.x, area.width) >= GRAB.width
    && saved.y >= area.y - 1 && area.y + area.height - saved.y >= GRAB.height)) return saved;
  const width = Math.min(saved?.width ?? DEFAULT_SIZE.width, main.width);
  const height = Math.min(saved?.height ?? DEFAULT_SIZE.height, main.height);
  return { x: Math.round(main.x + (main.width - width) / 2), y: Math.round(main.y + (main.height - height) / 2), width, height };
}

/** A missing, damaged or hand-edited file is the same as none. */
export function readWindowState(path: string): WindowState | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<WindowState> | null;
    const bounds = value?.bounds;
    if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return null;
    return {
      bounds: {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.max(MIN_SIZE.width, Math.round(bounds.width)),
        height: Math.max(MIN_SIZE.height, Math.round(bounds.height)),
      },
      maximized: value.maximized === true,
      fullScreen: value.fullScreen === true,
    };
  } catch {
    return null;
  }
}

export interface RememberedWindow {
  on(event: 'resize' | 'move' | 'close' | 'enter-full-screen' | 'leave-full-screen', listener: () => void): unknown;
  isDestroyed(): boolean;
  isMaximized(): boolean;
  isFullScreen(): boolean;
  getNormalBounds(): Rect;
}

/** Writes the place shortly after the last move or resize, and at once on a close. */
export function rememberWindow(window: RememberedWindow, path: string): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    if (window.isDestroyed()) return;
    const state: WindowState = { bounds: window.getNormalBounds(), maximized: window.isMaximized(), fullScreen: window.isFullScreen() };
    try {
      writeFileSync(`${path}.tmp`, JSON.stringify(state));
      renameSync(`${path}.tmp`, path);
    } catch {
      // The window opens at its default place next time.
    }
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, SAVE_DELAY_MS); };
  window.on('resize', later);
  window.on('move', later);
  window.on('enter-full-screen', later);
  window.on('leave-full-screen', later);
  window.on('close', save);
}
