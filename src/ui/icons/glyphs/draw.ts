import type { LucideIcon } from 'lucide-react';

import { SOLID, createIcon, type IconNode } from '@/ui/icons/createIcon';

/**
 * The parts every glyph is built from, so a layer, a mask or a selection is the same drawing wherever it appears.
 * Line centers sit on quarter units (2.25, 13.75): a 1.5 line then has crisp edges on a 2x screen. Lines keep
 * about 3 units between centers, because the line does not get thinner when the glyph is drawn at 14 px.
 */
export /*#__NO_SIDE_EFFECTS__*/ function glyph(name: string, lines: string, solid = ''): LucideIcon {
  const nodes: IconNode[number][] = [];
  if (solid) nodes.push(['path', { d: solid, fillRule: 'evenodd', ...SOLID }]);
  if (lines) nodes.push(['path', { d: lines }]);
  return createIcon(name, nodes);
}

/** The same drawing facing the other way. */
export /*#__NO_SIDE_EFFECTS__*/ function mirrored(name: string, lines: string): LucideIcon {
  return createIcon(name, [['path', { d: lines, transform: 'matrix(-1 0 0 1 16 0)' }]]);
}

export const disc = /*#__NO_SIDE_EFFECTS__*/ (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
export const box = /*#__NO_SIDE_EFFECTS__*/ (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`;

/** A sheet, a canvas, a photo: anything with four edges. */
export const FRAME = box(2.25, 2.25, 11.5, 11.5, 2);
/** Four corners alone: the edges of the view or the canvas. */
export const CORNERS = 'M2.25 5V4.25A2 2 0 0 1 4.25 2.25H5M11 2.25H11.75A2 2 0 0 1 13.75 4.25V5M13.75 11V11.75A2 2 0 0 1 11.75 13.75H11M5 13.75H4.25A2 2 0 0 1 2.25 11.75V11';
/** Corners and dashes: a selection. */
export const DASHED = CORNERS + 'M7.5 2.25H8.5M7.5 13.75H8.5M2.25 7.5V8.5M13.75 7.5V8.5';
/** A sheet with its lower right corner left free for a mark. */
export const OPEN_FRAME = 'M13.75 7V4.25A2 2 0 0 0 11.75 2.25H4.25A2 2 0 0 0 2.25 4.25V11.75A2 2 0 0 0 4.25 13.75H7';
/** The marks that sit in that corner. */
export const PLUS = 'M12 9.75V14.25M9.75 12H14.25';
export const TICK = 'M9.75 12.25L11.5 14L14.5 10.25';
export const MINUS = 'M9.75 12H14.25';
/** Across the whole glyph: off. */
export const SLASH = 'M2.25 13.75L13.75 2.25';
/** A layer lying in the stack, seen from the side, centered on `y`. */
export const sheet = /*#__NO_SIDE_EFFECTS__*/ (y: number) => `M8 ${y - 3}L13.75 ${y}L8 ${y + 3}L2.25 ${y}Z`;
/** The front edge of a layer that lies under another. */
export const under = /*#__NO_SIDE_EFFECTS__*/ (y: number) => `M2.25 ${y}L8 ${y + 3}L13.75 ${y}`;
export const FOLDER = 'M2.25 11.5V4.25A1.5 1.5 0 0 1 3.75 2.75H5.75L7.5 4.75H12.25A1.5 1.5 0 0 1 13.75 6.25V11.5A1.75 1.75 0 0 1 12 13.25H4A1.75 1.75 0 0 1 2.25 11.5Z';
export const OPEN_FOLDER = 'M13.75 7V6.25A1.5 1.5 0 0 0 12.25 4.75H7.5L5.75 2.75H3.75A1.5 1.5 0 0 0 2.25 4.25V11.5A1.75 1.75 0 0 0 4 13.25H7';
/** Head and shoulders, for the person or thing in the photo. */
export const FIGURE = disc(8, 6, 1.75) + 'M4.75 11.75a3.25 3.25 0 0 1 6.5 0Z';
export const DROP = 'M8 1.9c2.4 2.5 4.5 4.7 4.5 7.35a4.5 4.5 0 0 1-9 0C3.5 6.6 5.6 4.4 8 1.9Z';
