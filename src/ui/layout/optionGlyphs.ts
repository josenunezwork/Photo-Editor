import { createElement, type ReactNode } from 'react';

import type { ShapeKind } from '@/model/EditorValueTypes';
import type { SelectionCombineMode } from '@/model/Selection';
import { SOLID, createIcon } from '@/ui/icons/createIcon';

const BACK = 'M2.25 2.25H9.75V9.75H2.25Z';
const FRONT = 'M6.25 6.25H13.75V13.75H6.25Z';
/** The square a drag draws, where the result keeps none of it. */
const GHOST = { fill: 'none', strokeWidth: 1, strokeOpacity: 0.6 } as const;

/** How a new selection meets the old one: the solid part is what stays selected. */
const CombineNew = createIcon('combine-new', [['path', { d: 'M3.5 3.5H12.5V12.5H3.5Z', ...SOLID }]]);
const CombineAdd = createIcon('combine-add', [
  ['path', { d: 'M2 2H10V6H14V14H6V10H2Z', ...SOLID }],
]);
const CombineSubtract = createIcon('combine-subtract', [
  ['path', { d: 'M2 2H10V6H6V10H2Z', ...SOLID }],
  ['path', { d: FRONT, ...GHOST }],
]);
const CombineIntersect = createIcon('combine-intersect', [
  ['path', { d: BACK, ...GHOST }],
  ['path', { d: FRONT, ...GHOST }],
  ['path', { d: 'M6 6H10V10H6Z', ...SOLID }],
]);

const ShapeRectangle = createIcon('shape-rectangle', [['rect', { x: 2, y: 3.5, width: 12, height: 9, rx: 1 }]]);
const ShapeEllipse = createIcon('shape-ellipse', [['circle', { cx: 8, cy: 8, r: 5.75 }]]);
const ShapeLine = createIcon('shape-line', [['path', { d: 'M3 13L13 3' }]]);
const ShapePolygon = createIcon('shape-polygon', [['path', { d: 'M8 2L14 6.4L11.7 13.4H4.3L2 6.4Z' }]]);
const ShapeStar = createIcon('shape-star', [
  ['path', { d: 'M8 1.9L9.85 5.75L14.1 6.3L11 9.2L11.75 13.4L8 11.35L4.25 13.4L5 9.2L1.9 6.3L6.15 5.75Z' }],
]);

export const COMBINE_ICONS: Record<SelectionCombineMode, ReactNode> = {
  replace: createElement(CombineNew, { size: 16 }),
  add: createElement(CombineAdd, { size: 16 }),
  subtract: createElement(CombineSubtract, { size: 16 }),
  intersect: createElement(CombineIntersect, { size: 16 }),
};
export const SHAPE_ICONS: Record<ShapeKind, ReactNode> = {
  rect: createElement(ShapeRectangle, { size: 16 }),
  ellipse: createElement(ShapeEllipse, { size: 16 }),
  line: createElement(ShapeLine, { size: 16 }),
  polygon: createElement(ShapePolygon, { size: 16 }),
  star: createElement(ShapeStar, { size: 16 }),
};
