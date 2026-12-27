import type { Point } from '@/model/types';

/** A place in whole pixels of the photo as it is after the command. */
export interface RepairBox { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** `found` counts all it found; what it did to them, and where, stands beside it. */
export type RepairAnswer =
  | { readonly kind: 'done'; readonly found: number; readonly details: Readonly<Record<string, unknown>> }
  | { readonly kind: 'nothing'; readonly found: number; readonly reason: string; readonly details?: Readonly<Record<string, unknown>> }
  | { readonly kind: 'refused'; readonly reason: string };

export const refused = (reason: string): RepairAnswer => ({ kind: 'refused', reason });

/** More places than this tell a program nothing; `found` still counts them all. */
const MOST_BOXES = 100;
export const boxesOf = (boxes: readonly RepairBox[]): { readonly boxes: readonly RepairBox[] } => ({ boxes: boxes.slice(0, MOST_BOXES) });

/** The box round some points, with `margin` beside them, cut to the photo. */
export function boxRound(points: readonly Point[], { width, height }: { readonly width: number; readonly height: number }, margin = 0): RepairBox {
  const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y);
  const x = Math.max(0, Math.floor(Math.min(...xs) - margin)), y = Math.max(0, Math.floor(Math.min(...ys) - margin));
  return { x, y, width: Math.max(0, Math.min(width, Math.ceil(Math.max(...xs) + margin)) - x), height: Math.max(0, Math.min(height, Math.ceil(Math.max(...ys) + margin)) - y) };
}

export const rectPoints = ({ x, y, width, height }: RepairBox): Point[] => [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];

/** The same thing looked for in a selection may lie outside it. */
export const lookEverywhere = (isSelected: boolean): string => (isSelected ? ' Run editor.select.none first to look at the whole photo.' : '');
