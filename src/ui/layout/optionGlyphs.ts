import type { LucideIcon } from 'lucide-react';

import type { ShapeKind } from '@/model/EditorValueTypes';
import type { SelectionCombineMode } from '@/model/Selection';
import { SOLID, createIcon } from '@/ui/icons/createIcon';
import { Desaturate, Saturate } from '@/ui/icons/glyphs/correct';
import {
  AlignedSource, Blur, DistortFrame, GrowPixels, HealSampled, HealSpot, PerspectiveFrame, PushPixels, SameSpotSource, ScaleFrame, ShrinkPixels, ToBackground, ToForeground, TwirlPixels,
} from '@/ui/icons/glyphs/extra-slim-options';
import { AllLayers, ThisLayer } from '@/ui/icons/glyphs/layer';
import {
  CornerPoint, Darken, Everywhere, Highlights, Lighten, Midtones, PickGroup, PickLayer, Shadows, Sharpen, SmoothPoint, SpreadByCorners, SpreadByEdges, TouchingOnly,
} from '@/ui/icons/glyphs/option';
import { LassoFree, LassoPolygon, Selection, SelectionEllipse, ToSelection } from '@/ui/icons/glyphs/selection';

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
const ShapeArrow = createIcon('shape-arrow', [['path', { d: 'M3 13L10 6' }], ['path', { d: 'M13.75 2.25L11.6 8.9L7.1 4.4Z', ...SOLID }]]);
const ShapePolygon = createIcon('shape-polygon', [['path', { d: 'M8 2L14 6.4L11.7 13.4H4.3L2 6.4Z' }]]);
const ShapeStar = createIcon('shape-star', [
  ['path', { d: 'M8 1.9L9.85 5.75L14.1 6.3L11 9.2L11.75 13.4L8 11.35L4.25 13.4L5 9.2L1.9 6.3L6.15 5.75Z' }],
]);

export const COMBINE_ICONS: Record<SelectionCombineMode, LucideIcon> = {
  replace: CombineNew,
  add: CombineAdd,
  subtract: CombineSubtract,
  intersect: CombineIntersect,
};
export const SHAPE_ICONS: Record<ShapeKind | 'arrow', LucideIcon> = {
  rect: ShapeRectangle,
  ellipse: ShapeEllipse,
  line: ShapeLine,
  arrow: ShapeArrow,
  polygon: ShapePolygon,
  star: ShapeStar,
};

/** The values are the ones each control stores, so a glyph is found by the choice it stands for. */
export const MARQUEE_GLYPHS = { rectangle: Selection, ellipse: SelectionEllipse };
export const LASSO_GLYPHS = { freehand: LassoFree, polygon: LassoPolygon, 'ring-assist': ToSelection };
export const SPREAD_GLYPHS = { on: TouchingOnly, off: Everywhere };
export const CONNECTIVITY_GLYPHS = { orthogonal: SpreadByEdges, diagonal: SpreadByCorners };
/** Which layers a tool reads; the tools store the answer as on/off or by name. */
export const SAMPLE_GLYPHS = { on: AllLayers, merged: AllLayers, off: ThisLayer, layer: ThisLayer };
export const AUTO_SELECT_GLYPHS = { layer: PickLayer, group: PickGroup };
export const DODGE_BURN_GLYPHS = { dodge: Lighten, burn: Darken };
export const TONE_GLYPHS = { shadows: Shadows, midtones: Midtones, highlights: Highlights };
export const SPONGE_GLYPHS = { saturate: Saturate, desaturate: Desaturate };
export const BLUR_SHARPEN_GLYPHS = { blur: Blur, sharpen: Sharpen };
export const LIQUIFY_GLYPHS = { push: PushPixels, grow: GrowPixels, shrink: ShrinkPixels, twirl: TwirlPixels };
export const HEAL_GLYPHS = { automatic: HealSpot, sampled: HealSampled };
export const SOURCE_GLYPHS = { fixed: SameSpotSource, aligned: AlignedSource };
export const PICK_TARGET_GLYPHS = { foreground: ToForeground, background: ToBackground };
export const TRANSFORM_GLYPHS = { scale: ScaleFrame, distort: DistortFrame, perspective: PerspectiveFrame };
export const ANCHOR_GLYPHS = { corner: CornerPoint, smooth: SmoothPoint };
