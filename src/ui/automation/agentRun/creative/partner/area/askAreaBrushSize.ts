import { useEffect, useSyncExternalStore } from 'react';

/** The Brush ring's screen radii, smallest first; `[` and `]` step through them. */
export const ASK_AREA_BRUSH_SIZES: readonly number[] = Object.freeze([10, 14, 22, 32, 48]);
export const ASK_AREA_BRUSH_DEFAULT_PX = 22;
/** The smaller ring a waiting request starts with, until the person picks a size of their own. */
export const ASK_AREA_BRUSH_PENDING_PX = 15;

/** The size the person chose this session; null until a bracket key is pressed. Not stored anywhere. */
let chosenPx: number | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const chosen = (): number | null => chosenPx;

/** The Brush ring's screen radius now: the chosen size, else the default for a waiting request or a free mark. */
export function askAreaBrushScreenRadius(pending: boolean): number {
  return chosenPx ?? (pending ? ASK_AREA_BRUSH_PENDING_PX : ASK_AREA_BRUSH_DEFAULT_PX);
}

/** One step up or down the size list from the radius shown now; stays at the end it has reached. */
export function stepAskAreaBrushSize(direction: 1 | -1, pending: boolean): number {
  const current = askAreaBrushScreenRadius(pending);
  const next = direction > 0
    ? ASK_AREA_BRUSH_SIZES.find(size => size > current)
    : [...ASK_AREA_BRUSH_SIZES].reverse().find(size => size < current);
  if (next === undefined) return current;
  chosenPx = next;
  for (const listener of [...listeners]) listener();
  return next;
}

export function resetAskAreaBrushSizeForTests(): void {
  chosenPx = null;
  for (const listener of [...listeners]) listener();
}

type BrushSizeKey = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'isComposing' | 'keyCode' | 'target'>;

const typingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
  || (target instanceof HTMLElement && (target.isContentEditable || target.closest('[contenteditable]:not([contenteditable="false"])') !== null));

/**
 * Which way a key press resizes the Brush ring, or null when the press is not Ask's: a chord, Shift (the editor's
 * hardness keys), text being composed, or a key typed into a field. Alt is allowed, since it is held to take away.
 */
export function askAreaBrushSizeKeyDirection(event: BrushSizeKey): 1 | -1 | null {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.isComposing || event.keyCode === 229) return null;
  if (typingTarget(event.target)) return null;
  if (event.code === 'BracketLeft' || event.key === '[') return -1;
  if (event.code === 'BracketRight' || event.key === ']') return 1;
  return null;
}

/** The photo's workspace, where the marking surface lives. */
const onPhoto = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('#canvas-workspace') !== null;

/**
 * The Brush ring's screen radius, with `[` and `]` resizing it while Brush is the tool and the person is on the
 * photo: keyboard focus inside the photo's workspace, or the pointer over it. Anywhere else (the composer, a panel,
 * any field) the keys keep their usual meaning, so drafts still step from the Ask box. The keys are taken in the
 * capture phase and stopped there: the editor's own bracket keys (paint brush size) and Ask's draft keys listen later
 * on the same press and would otherwise act on it too. With Brush off the radius is the default and no key is taken.
 */
export function useAskAreaBrushScreenRadius(brushActive: boolean, pending: boolean): number {
  const picked = useSyncExternalStore(subscribe, chosen, chosen);
  useEffect(() => {
    if (!brushActive) return undefined;
    let pointerOnPhoto = false;
    const onPointerOver = (event: PointerEvent) => { pointerOnPhoto = onPhoto(event.target); };
    const onPointerOut = (event: PointerEvent) => { if (event.relatedTarget === null) pointerOnPhoto = false; };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!onPhoto(event.target) && !pointerOnPhoto) return;
      const direction = askAreaBrushSizeKeyDirection(event);
      if (direction === null) return;
      event.preventDefault();
      event.stopPropagation();
      stepAskAreaBrushSize(direction, pending);
    };
    window.addEventListener('pointerover', onPointerOver, true);
    window.addEventListener('pointerout', onPointerOut, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerover', onPointerOver, true);
      window.removeEventListener('pointerout', onPointerOut, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [brushActive, pending]);
  const fallback = pending ? ASK_AREA_BRUSH_PENDING_PX : ASK_AREA_BRUSH_DEFAULT_PX;
  return brushActive ? picked ?? fallback : fallback;
}
