import type { CSSProperties } from 'react';

import { TWO_UP_LEFT_WIDTH_VARIABLE, TWO_UP_WIDTH_VARIABLE } from '@/state/twoUpStore';

/** Room for the canvas's own bottom row, the Jobs capsule beside its zoom bar: it may stand in either half. */
const HALF_MIN = 'min(416px, 45%)';
export const TWO_UP_HALF_MIN_PX = 416;
export const TWO_UP_SPLITTER_PX = 4;
export const TWO_UP_HEADER_PX = 36;

/** Two halves with the splitter between them, a name over each. `share` is the right half's. */
export const twoUpGrid = (share: number): CSSProperties => ({
  gridTemplateColumns: `clamp(${HALF_MIN}, ${((1 - share) * 100).toString()}% - ${(TWO_UP_SPLITTER_PX / 2).toString()}px, 100% - ${TWO_UP_SPLITTER_PX.toString()}px - ${HALF_MIN}) ${TWO_UP_SPLITTER_PX.toString()}px minmax(0, 1fr)`,
  gridTemplateRows: `${TWO_UP_HEADER_PX.toString()}px minmax(0, 1fr)`,
});

export const twoUpColumn = (onRight: boolean): number => (onRight ? 3 : 1);

/** Published like the view bar's width: chrome laid out from the window's edge (Jobs, the suggestion bar) steps over the half without the canvas. */
export function publishTwoUpWidth(half: HTMLElement, onRight = true): () => void {
  const root = document.documentElement;
  const name = onRight ? TWO_UP_WIDTH_VARIABLE : TWO_UP_LEFT_WIDTH_VARIABLE;
  const publish = () => root.style.setProperty(name, `${(half.offsetWidth + TWO_UP_SPLITTER_PX).toString()}px`);
  publish();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
  observer?.observe(half);
  return () => {
    observer?.disconnect();
    root.style.removeProperty(name);
  };
}
