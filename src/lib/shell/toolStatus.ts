import type { DodgeBurnRange, LiquifyMode, ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import { toolHasFamily, toolPaintChipLabel } from '@/model/toolRegistry';
import type { Layer } from '@/model/Layer';
import { isSmartObjectLayer } from '@/model/Layer';
import { textFontLabel } from '@/lib/text/textOptions';
import { HEAL_AUTOMATIC_MAX_DIAMETER, healEffectiveDiameter } from '@/lib/shell/healReadout';
import { CLONE_SOURCE_ROUTES_BRIEF } from '@/lib/shell/cloneSourceRoutes';
import { rasterizeVectorLayerDisabledReason } from '@/lib/shell/propertiesPanelState';
import { vectorLayerKindLabel } from '@/lib/vector/vectorLayer';
import { vectorSelectionSummary, type VectorAnchorRef } from '@/lib/vector/vectorPathEdit';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Option Shapes and Shared Ranges  — The Pick option slices, the shared brush-size range, and every readout meta interface.
//   2. Status Label Vocabularies        — Record tables that give each enum exactly one spelling on screen.
//   3. Control Catalogs                 — Compact number, slider, and toggle-item builders every Tool Options control reads.
//   4. Label Formatters                 — Private rounding, percentage, and phrase helpers shared by the guide text below.
//   5. Paint Status Chips               — The canvas paint chip sentence and the chip label beside it.
//   6. Status Bar Field Density         — Rank, breakpoint, and visibility class for every gated status-bar field.
//   7. Paint and Picker Guides          — Fixed behaviors, the clone and heal pills, and the picker intent and sampling metas.
//   8. Selection, Fill, and Text Guides — Guide text for the selection, wand, bucket, gradient, and text tools.
//   9. Layer Geometry Guides            — The move tool geometry pill and the numeric x, y, and angle controls beside it.
//  10. Vector and Crop Guides           — Shape, pen, Direct Selection, and crop guide text with their toggle catalogs.
// Search for "── N." to jump. Readers that parse this file as text:
// toolStatus.test.ts, which asserts the eager Menu Bar picker seam stays out of
// this module -- so do not name that seam here either.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Option Shapes and Shared Ranges ───────────────────────────────────────

type PaintToolOptions = Pick<
  ToolOptionsState,
  'brushFlow' | 'brushHardness' | 'brushOpacity' | 'brushSize' | 'brushSpacing' | 'cloneAligned' | 'cloneSampleMerged' | 'paintBlendMode'
> & Partial<Pick<
  ToolOptionsState,
  'blurSharpenMode' | 'blurSharpenRate' | 'brushTipAngle' | 'brushTipFollowDirection' | 'brushTipId' | 'dodgeBurnExposure' | 'dodgeBurnMode' | 'dodgeBurnRange' | 'eraserTipAngle' | 'eraserTipFollowDirection' | 'eraserTipId' | 'smudgeRate' | 'spongeMode' | 'spongeRate'
>>;

type PickerToolOptions = Pick<ToolOptionsState, 'pickerSampleMerged' | 'pickerSampleSize' | 'pickerTarget'>;
type SelectionToolOptions = Pick<
  ToolOptionsState,
  'featherRadius' | 'lassoMode' | 'magneticContrast' | 'magneticSampleMerged' | 'marqueeAspectRatio' | 'marqueeFixedHeight' | 'marqueeFixedWidth' | 'marqueeShape' | 'marqueeStyle' | 'selectionMode'
>;
type WandToolOptions = Pick<
  ToolOptionsState,
  'selectionMode' | 'wandAntialias' | 'wandContiguous' | 'wandCriterion' | 'wandDiagonal' | 'wandFeather' | 'wandSampleMerged' | 'wandThreshold'
>;
type BucketToolOptions = Pick<
  ToolOptionsState,
  'bucketAntialias' | 'bucketContiguous' | 'bucketCriterion' | 'bucketDiagonal' | 'bucketSampleMerged' | 'bucketThreshold'
>;
type GradientToolOptions = Pick<
  ToolOptionsState,
  'fillOpacity' | 'gradientBlendSpace' | 'gradientColorMode' | 'gradientDither' | 'gradientReverse' | 'gradientShape'
>;
type TextToolOptions = Pick<ToolOptionsState, 'textAlign' | 'textBold' | 'textFontFamily' | 'textFontSize' | 'textItalic' | 'textLetterSpacing' | 'textLineHeight'>;
type CropToolOptions = Pick<ToolOptionsState, 'cropAspectRatio'>;
type VectorToolOptions = Pick<
  ToolOptionsState,
  'shapeCornerRadius' | 'shapeKind' | 'shapeSides' | 'vectorFillEnabled' | 'vectorStrokeEnabled' | 'vectorStrokeWidth'
>;
type GeometryGuideLayer = {
  locked: boolean;
  name: string;
  offset: { x: number; y: number };
  rotation: number;
  size: { h: number; w: number };
  type: 'adjustment' | 'group' | 'raster';
  /**
   * A Smart Object is a `raster` layer carrying the placed-source marker, so the
   * geometry pill cannot tell one from a plain raster without it. Optional, so
   * every caller that hands over a full `Layer` supplies it for free.
   */
  smartObject?: Layer['smartObject'];
};
type DirectSelectGuideLayer = Pick<Layer, 'locked' | 'name' | 'vector'>;
type SelectCriterion = WandToolOptions['wandCriterion'];

/** Direct Selection's one job, and the head of its guide pill. */
const DIRECT_SELECT_ACTION = 'Edit anchors';

/**
 * The one brush-size range, shared by the `[`/`]` keys and the Size slider.
 *
 * The two used to disagree: the keyboard clamped to 1–512 while the single Size
 * control was built 1–256. Holding `]` — advertised in the hint for every
 * basic-paint and effect-brush tool — walked the store past the slider's end in
 * 10 px steps, so the bar showed a slider pinned at its maximum beside a readout
 * printing a number outside its own range, and one ArrowDown on that readout
 * clamped to 256 and silently halved the brush. 512 is the shared value because
 * it takes no reachable size away, and `MAX_BRUSH_TIP_EDGE` proves the engine
 * accepts it. This module already supplies the slider's meta, and both callers
 * import from here.
 */
export const BRUSH_SIZE_MIN = 1;
export const BRUSH_SIZE_MAX = 512;

export interface PaintToolFixedBehavior {
  label: string;
  tooltip: string;
}

export type CompactToolNumberField =
  | 'bucket-threshold'
  | 'marquee-fixed-height'
  | 'marquee-fixed-width'
  | 'paint-spacing'
  | 'magnetic-contrast'
  | 'selection-feather'
  | 'text-font-size'
  | 'text-letter-spacing'
  | 'text-line-height'
  | 'wand-feather'
  | 'wand-threshold';

export interface CompactToolNumberMeta {
  ariaLabel: string;
  /** Store default, used to power double-click-to-reset on the scrubby readout. */
  defaultValue: number;
  label: string;
  tooltip: string;
}

export type ToolSliderField =
  | 'brush-flow'
  | 'brush-hardness'
  | 'brush-opacity'
  | 'brush-size'
  | 'brush-smoothing'
  | 'fill-opacity';

export interface ToolSliderMeta {
  ariaLabel: string;
  /** Store default, used to power double-click-to-reset on the scrubby readout. */
  defaultValue: number;
  label: string;
  tooltip: string;
}

export type GeometryControlField = 'angle' | 'x' | 'y';

export interface GeometryControlMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface ToolToggleOptionMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
  value: string;
}

export interface PickerIntentSwatchMeta {
  color: string;
  gesture: 'Alt-click' | 'Click';
  label: 'BG' | 'FG';
  target: PickerToolOptions['pickerTarget'];
}

export interface PickerIntentMeta {
  alternate: PickerIntentSwatchMeta;
  ariaLabel: string;
  primary: PickerIntentSwatchMeta;
  tooltip: string;
}

export interface PickerLayerSampleWarningMeta {
  actionAriaLabel: string;
  actionLabel: string;
  actionTooltip: string;
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export type PickerLayerSampleAvailability = 'available' | 'locked' | 'missing';

export type TextStyleToggleField = 'bold' | 'italic' | 'underline' | 'strikethrough';

export interface TextStyleToggleMeta {
  ariaLabel: string;
  tooltip: string;
}

// ── 2. Status Label Vocabularies ─────────────────────────────────────────────

const RAD_TO_DEG = 180 / Math.PI;
const CRITERION_STATUS_LABELS: Record<SelectCriterion, string> = {
  alpha: 'Alpha',
  blue: 'Blue',
  composite: 'Composite',
  green: 'Green',
  hue: 'Hue',
  red: 'Red',
  saturation: 'Sat',
  value: 'Value',
};
const SELECTION_MODE_STATUS_LABELS: Record<SelectionToolOptions['selectionMode'], string> = {
  add: 'Add',
  intersect: 'Intersect',
  replace: 'New',
  subtract: 'Subtract',
};
const MARQUEE_SHAPE_STATUS_LABELS: Record<SelectionToolOptions['marqueeShape'], string> = {
  ellipse: 'Ellipse marquee',
  rectangle: 'Rectangle marquee',
};
const LASSO_MODE_STATUS_LABELS: Record<SelectionToolOptions['lassoMode'], string> = {
  freehand: 'Freehand lasso',
  polygon: 'Polygon lasso',
  'ring-assist': 'Circle Region lasso',
};
const ASPECT_RATIO_STATUS_LABELS: Record<SelectionToolOptions['marqueeAspectRatio'], string> = {
  '1:1': 'Square',
  '16:9': '16:9',
  '3:2': '3:2',
  '4:3': '4:3',
  free: 'Free ratio',
};
const GRADIENT_SHAPE_STATUS_LABELS: Record<GradientToolOptions['gradientShape'], string> = {
  conical: 'Conical',
  linear: 'Linear',
  radial: 'Radial',
  reflected: 'Reflected',
};
const GRADIENT_COLOR_STATUS_LABELS: Record<GradientToolOptions['gradientColorMode'], string> = {
  custom: 'Custom ramp',
  'fg-bg': 'FG to BG',
  'fg-transparent': 'FG to transparent',
};
const GRADIENT_BLEND_SPACE_STATUS_LABELS: Record<GradientToolOptions['gradientBlendSpace'], string> = {
  linear: 'Linear light',
  perceptual: 'sRGB',
};
const TEXT_ALIGN_STATUS_LABELS: Record<TextToolOptions['textAlign'], string> = {
  center: 'Center',
  justify: 'Justify',
  left: 'Left',
  right: 'Right',
};
const LAYER_TYPE_STATUS_LABELS: Record<GeometryGuideLayer['type'], string> = {
  adjustment: 'Adjustment layer',
  group: 'Group layer',
  raster: 'Raster layer',
};
const GEOMETRY_CONTROL_LABELS: Record<GeometryControlField, string> = {
  angle: 'rotation angle',
  x: 'X position',
  y: 'Y position',
};
const COMPACT_TOOL_NUMBER_META: Record<CompactToolNumberField, CompactToolNumberMeta> = {
  'bucket-threshold': {
    ariaLabel: 'Bucket fill threshold',
    defaultValue: 15,
    label: 'Thr',
    tooltip: 'Bucket fill threshold controls how similar clicked pixels must be to receive the fill.',
  },
  'marquee-fixed-height': {
    ariaLabel: 'Fixed size marquee height',
    defaultValue: 200,
    label: 'H',
    tooltip: 'Exact height in pixels for the Fixed Size marquee placed on click.',
  },
  'marquee-fixed-width': {
    ariaLabel: 'Fixed size marquee width',
    defaultValue: 200,
    label: 'W',
    tooltip: 'Exact width in pixels for the Fixed Size marquee placed on click.',
  },
  'paint-spacing': {
    ariaLabel: 'Brush spacing',
    defaultValue: 10,
    label: 'Spc',
    tooltip: 'Brush spacing sets the distance between paint dabs as a percentage of brush size.',
  },
  'magnetic-contrast': {
    ariaLabel: 'Magnetic lasso edge contrast',
    defaultValue: 50,
    label: 'Edge',
    tooltip: 'Edge contrast scales how strongly faint edges attract the magnetic path.',
  },
  'selection-feather': {
    ariaLabel: 'Selection feather radius',
    defaultValue: 0,
    label: 'Fea',
    tooltip: 'Selection feather radius softens marquee and lasso edges in pixels.',
  },
  'text-font-size': {
    ariaLabel: 'Text font size',
    defaultValue: 48,
    label: 'Size',
    tooltip: 'Text font size sets the inserted text size in pixels.',
  },
  'text-letter-spacing': {
    ariaLabel: 'Text tracking',
    defaultValue: 0,
    label: 'Track',
    tooltip: 'Text tracking controls extra space between letters in pixels.',
  },
  'text-line-height': {
    ariaLabel: 'Text line height',
    defaultValue: 1.25,
    label: 'Line',
    tooltip: 'Text line height controls vertical spacing between text lines.',
  },
  'wand-feather': {
    ariaLabel: 'Magic wand feather radius',
    defaultValue: 0,
    label: 'Fea',
    tooltip: 'Magic wand feather radius softens the selected edge after matching pixels.',
  },
  'wand-threshold': {
    ariaLabel: 'Magic wand threshold',
    defaultValue: 15,
    label: 'Thr',
    tooltip: 'Magic wand threshold controls how similar pixels must be to the clicked color.',
  },
};
const TOOL_SLIDER_META: Record<ToolSliderField, ToolSliderMeta> = {
  'brush-flow': {
    ariaLabel: 'Brush flow',
    defaultValue: 35,
    label: 'Flow',
    tooltip: 'Brush flow controls how quickly paint builds up while dragging.',
  },
  'brush-hardness': {
    ariaLabel: 'Brush hardness',
    defaultValue: 80,
    label: 'Hard',
    tooltip: 'Brush hardness controls edge softness; 100% is a crisp edge.',
  },
  'brush-opacity': {
    ariaLabel: 'Brush opacity',
    defaultValue: 100,
    label: 'Opac',
    tooltip: 'Brush opacity controls the maximum transparency of each stroke.',
  },
  'brush-size': {
    ariaLabel: 'Brush size',
    defaultValue: 48,
    label: 'Size',
    tooltip: 'Brush size controls the paint diameter in pixels.',
  },
  'brush-smoothing': {
    ariaLabel: 'Brush smoothing',
    defaultValue: 0,
    label: 'Smooth',
    tooltip: 'Brush smoothing stabilizes shaky strokes by trailing the pointer; higher values lag more.',
  },
  'fill-opacity': {
    ariaLabel: 'Fill opacity',
    defaultValue: 100,
    label: 'Opac',
    tooltip: 'Fill opacity controls transparency for bucket fills and gradients.',
  },
};

// ── 3. Control Catalogs ──────────────────────────────────────────────────────

export function compactToolNumberMeta(field: CompactToolNumberField): CompactToolNumberMeta {
  return COMPACT_TOOL_NUMBER_META[field];
}

export function toolSliderMeta(field: ToolSliderField): ToolSliderMeta {
  return TOOL_SLIDER_META[field];
}

export function pickerTargetToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Sample into foreground swatch',
      label: 'FG',
      tooltip: 'Click samples into the foreground swatch; Alt samples the background swatch.',
      value: 'foreground',
    },
    {
      ariaLabel: 'Sample into background swatch',
      label: 'BG',
      tooltip: 'Click samples into the background swatch; Alt samples the foreground swatch.',
      value: 'background',
    },
  ];
}

export function pickerSourceToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Sample merged composite color',
      label: 'Merged',
      tooltip: 'Sample the visible merged composite at the pointer.',
      value: 'merged',
    },
    {
      ariaLabel: 'Sample active layer color',
      label: 'Layer',
      tooltip: 'Sample only the active raster layer at the pointer.',
      value: 'layer',
    },
  ];
}

export function pickerSampleSizeToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Point color sample',
      label: 'Point',
      tooltip: 'Sample one pixel under the pointer.',
      value: '1',
    },
    {
      ariaLabel: '3 by 3 average color sample',
      label: '3x3',
      tooltip: 'Average a 3 by 3 pixel area around the pointer.',
      value: '3',
    },
    {
      ariaLabel: '5 by 5 average color sample',
      label: '5x5',
      tooltip: 'Average a 5 by 5 pixel area around the pointer.',
      value: '5',
    },
  ];
}

export function selectionModeToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Replace the current selection',
      label: 'New',
      tooltip: 'Start a new selection and replace the current selection mask.',
      value: 'replace',
    },
    {
      ariaLabel: 'Add to the current selection',
      label: 'Add',
      tooltip: 'Add the new shape to the current selection mask.',
      value: 'add',
    },
    {
      ariaLabel: 'Subtract from the current selection',
      label: 'Sub',
      tooltip: 'Remove the new shape from the current selection mask.',
      value: 'subtract',
    },
    {
      ariaLabel: 'Intersect with the current selection',
      label: 'Int',
      tooltip: 'Keep only the overlap between the new shape and current selection mask.',
      value: 'intersect',
    },
  ];
}

export function marqueeShapeToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Rectangle marquee shape',
      label: 'Rect',
      tooltip: 'Draw rectangular selections.',
      value: 'rectangle',
    },
    {
      ariaLabel: 'Ellipse marquee shape',
      label: 'Ellipse',
      tooltip: 'Draw elliptical selections.',
      value: 'ellipse',
    },
  ];
}

export function marqueeStyleToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Normal marquee style',
      label: 'Normal',
      tooltip: 'Drag to draw the selection; the aspect ratio preset constrains the drag.',
      value: 'normal',
    },
    {
      ariaLabel: 'Fixed size marquee style',
      label: 'Fixed',
      tooltip: 'Click to place a selection of the exact width and height set below.',
      value: 'fixed-size',
    },
  ];
}

export function lassoModeToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Freehand lasso mode',
      label: 'Free',
      tooltip: 'Drag to draw a freehand selection outline.',
      value: 'freehand',
    },
    {
      ariaLabel: 'Polygon lasso mode',
      label: 'Poly',
      tooltip: 'Click points to build a straight-edge polygon selection.',
      value: 'polygon',
    },
    /*
      Circle It's ring (cr7 § 3.4, north-star § 11.39). The mode, the gesture,
      the staging rule and the copy shipped one lane earlier with no visible
      way to choose them; this row is that way.

      The label is restated here rather than imported from
      `src/ui/canvas/segmentation-lazy/circleItCopy.ts`, where the same words
      already live as `CIRCLE_IT_RING_OPTION_LABEL`. That module is pinned into
      the `local-segmentation` manual chunk (`vite.config.ts`), so a static
      import from this eager shell module would make the segmentation root a
      boot dependency — the exact boundary the three pins cr7c wrote exist to
      hold. Copy that must cross a chunk fence is restated, never imported.
    */
    {
      ariaLabel: 'Circle Region lasso mode',
      label: 'Circle',
      tooltip: 'Draw a ring around the area to match it locally; the ring is reviewed before it becomes a selection.',
      value: 'ring-assist',
    },
  ];
}

export function wandScopeToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Select only contiguous matching pixels',
      label: 'Contig',
      tooltip: 'Limit the wand to matching pixels connected to the click point.',
      value: 'on',
    },
    {
      ariaLabel: 'Select all matching pixels',
      label: 'All',
      tooltip: 'Select every matching pixel in the sampled source, even if separated.',
      value: 'off',
    },
  ];
}

export function wandConnectivityToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Use 4-way connected neighbors',
      label: '4-way',
      tooltip: 'Match only pixels connected horizontally or vertically.',
      value: 'orthogonal',
    },
    {
      ariaLabel: 'Use 8-way diagonal connectivity',
      label: '8-way',
      tooltip: 'Also treat diagonally touching pixels as connected.',
      value: 'diagonal',
    },
  ];
}

export function wandSampleSourceToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Sample the merged visible image',
      label: 'Merged',
      tooltip: 'Compare against the visible merged composite when finding matching pixels.',
      value: 'on',
    },
    {
      ariaLabel: 'Sample only the active layer',
      label: 'Layer',
      tooltip: 'Compare against pixels from the active layer only.',
      value: 'off',
    },
  ];
}

export function magneticSampleSourceToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Find edges in the merged visible image',
      label: 'Merged',
      tooltip: 'Find edges in the visible merged composite.',
      value: 'on',
    },
    {
      ariaLabel: 'Find edges in the active layer only',
      label: 'Layer',
      tooltip: 'Find edges in the active layer only, ignoring layers above and below.',
      value: 'off',
    },
  ];
}

export function wandEdgeToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Smooth magic wand selection edge',
      label: 'Smooth',
      tooltip: 'Antialias the wand edge for smoother selection boundaries.',
      value: 'on',
    },
    {
      ariaLabel: 'Use hard magic wand selection edge',
      label: 'Hard',
      tooltip: 'Keep the wand edge hard without antialias smoothing.',
      value: 'off',
    },
  ];
}

export function bucketScopeToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Fill only contiguous matching pixels',
      label: 'Contig',
      tooltip: 'Limit the fill to matching pixels connected to the click point.',
      value: 'on',
    },
    {
      ariaLabel: 'Fill all similar pixels',
      label: 'Similar',
      tooltip: 'Fill every matching pixel in the sampled source, even if separated.',
      value: 'off',
    },
  ];
}

export function bucketConnectivityToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Use 4-way connected fill neighbors',
      label: '4-way',
      tooltip: 'Fill only pixels connected horizontally or vertically.',
      value: 'orthogonal',
    },
    {
      ariaLabel: 'Use 8-way diagonal fill connectivity',
      label: '8-way',
      tooltip: 'Also fill diagonally touching matching pixels.',
      value: 'diagonal',
    },
  ];
}

export function bucketSampleSourceToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Sample the merged visible image for fill',
      label: 'Merged',
      tooltip: 'Compare against the visible merged composite when finding pixels to fill.',
      value: 'on',
    },
    {
      ariaLabel: 'Sample only the active layer for fill',
      label: 'Layer',
      tooltip: 'Compare against pixels from the active layer only when filling.',
      value: 'off',
    },
  ];
}

export function bucketEdgeToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Smooth bucket fill edge',
      label: 'Smooth',
      tooltip: 'Antialias the fill edge for smoother boundaries.',
      value: 'on',
    },
    {
      ariaLabel: 'Use hard bucket fill edge',
      label: 'Hard',
      tooltip: 'Keep the fill edge hard without antialias smoothing.',
      value: 'off',
    },
  ];
}

export function gradientBlendSpaceToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Blend gradient colors in sRGB space',
      label: 'sRGB',
      tooltip: 'Interpolate gradient colors in perceptual sRGB space.',
      value: 'perceptual',
    },
    {
      ariaLabel: 'Blend gradient colors in linear light',
      label: 'Linear',
      tooltip: 'Interpolate gradient colors in linear-light RGB for smoother light ramps.',
      value: 'linear',
    },
  ];
}

export function gradientReverseToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Use normal gradient direction',
      label: 'Normal',
      tooltip: 'Use the gradient direction as dragged from start to end.',
      value: 'off',
    },
    {
      ariaLabel: 'Reverse gradient direction',
      label: 'Reverse',
      tooltip: 'Swap the gradient start and end colors for the next drag.',
      value: 'on',
    },
  ];
}

export function gradientDitherToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Dither gradient ramp',
      label: 'Dither',
      tooltip: 'Add subtle noise to reduce visible banding in smooth gradients.',
      value: 'on',
    },
    {
      ariaLabel: 'Use clean gradient ramp',
      label: 'Clean',
      tooltip: 'Disable dithering for an untextured gradient ramp.',
      value: 'off',
    },
  ];
}

export function cloneAlignmentToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Use fixed clone source',
      label: 'Fixed',
      tooltip: 'Each clone stroke starts from the original Alt-click source point.',
      value: 'fixed',
    },
    {
      ariaLabel: 'Use aligned clone source',
      label: 'Aligned',
      tooltip: 'Keep the clone source offset aligned as you paint across strokes.',
      value: 'aligned',
    },
  ];
}

export function cloneSampleSourceToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Clone from the active layer',
      label: 'Layer',
      tooltip: 'Sample clone pixels from the active raster layer only.',
      value: 'layer',
    },
    {
      ariaLabel: 'Clone from the merged visible image',
      label: 'Merged',
      tooltip: 'Sample clone pixels from the visible merged composite.',
      value: 'merged',
    },
  ];
}

export function textAlignToggleItems(): ToolToggleOptionMeta[] {
  return [
    {
      ariaLabel: 'Align text left',
      label: 'Left',
      tooltip: 'Align text to the left edge of the text box.',
      value: 'left',
    },
    {
      ariaLabel: 'Center text',
      label: 'Center',
      tooltip: 'Center text within the text box.',
      value: 'center',
    },
    {
      ariaLabel: 'Align text right',
      label: 'Right',
      tooltip: 'Align text to the right edge of the text box.',
      value: 'right',
    },
    {
      ariaLabel: 'Justify text',
      label: 'Justify',
      tooltip: 'Spread each line to both edges of the text box by widening its word spaces. Needs a fixed text box; the last line of a paragraph stays ragged.',
      value: 'justify',
    },
  ];
}

export function textStyleToggleMeta(field: TextStyleToggleField, active: boolean): TextStyleToggleMeta {
  if (field === 'bold') {
    return active
      ? {
          ariaLabel: 'Turn bold text off',
          tooltip: 'Bold is enabled; click to return text to regular weight.',
        }
      : {
          ariaLabel: 'Turn bold text on',
          tooltip: 'Apply bold weight to new text.',
        };
  }

  if (field === 'underline') {
    return active
      ? {
          ariaLabel: 'Turn underline off',
          tooltip: 'Underline is enabled; click to remove the rule under the text.',
        }
      : {
          ariaLabel: 'Turn underline on',
          tooltip: 'Draw a rule under the text.',
        };
  }

  if (field === 'strikethrough') {
    return active
      ? {
          ariaLabel: 'Turn strikethrough off',
          tooltip: 'Strikethrough is enabled; click to remove the rule through the text.',
        }
      : {
          ariaLabel: 'Turn strikethrough on',
          tooltip: 'Draw a rule through the text.',
        };
  }

  return active
    ? {
        ariaLabel: 'Turn italic text off',
        tooltip: 'Italic is enabled; click to return text to upright style.',
      }
    : {
        ariaLabel: 'Turn italic text on',
        tooltip: 'Apply italic style to new text.',
      };
}

// ── 4. Label Formatters ──────────────────────────────────────────────────────

function roundedPercent(value: number): string {
  return Math.round(value).toString() + '%';
}

function pickerTargetGuideLabel(target: PickerToolOptions['pickerTarget']): string {
  return target === 'foreground' ? 'Foreground swatch' : 'Background swatch';
}

function pickerTargetShortGuideLabel(target: PickerToolOptions['pickerTarget']): 'BG' | 'FG' {
  return target === 'foreground' ? 'FG' : 'BG';
}

function pickerTargetColor(
  target: PickerToolOptions['pickerTarget'],
  foregroundColor: string,
  backgroundColor: string,
): string {
  const color = target === 'foreground' ? foregroundColor : backgroundColor;
  const trimmed = color.trim();
  return trimmed.length > 0 ? trimmed.toUpperCase() : '#000000';
}

function pickerSampleSizeGuideLabel(size: PickerToolOptions['pickerSampleSize']): string {
  return size === 1 ? 'Point sample' : size.toString() + 'x' + size.toString() + ' average';
}

function roundedInteger(value: number): string {
  return Math.round(value).toString();
}

function sampleSourceLabel(sampleMerged: boolean): string {
  return sampleMerged ? 'Merged' : 'Layer';
}

function edgeLabel(antialias: boolean): string {
  return antialias ? 'Smooth' : 'Hard';
}

function selectionModeLabel(mode: SelectionToolOptions['selectionMode']): string {
  return SELECTION_MODE_STATUS_LABELS[mode];
}

function similarityLabel(criterion: SelectCriterion, threshold: number): string {
  return CRITERION_STATUS_LABELS[criterion] + ' <= ' + roundedInteger(threshold);
}

function regionScopeLabel(contiguous: boolean, diagonal: boolean): string {
  if (!contiguous) {
    return 'All similar';
  }

  return 'Contiguous ' + (diagonal ? '8-way' : '4-way');
}

function featherLabel(value: number): string {
  return value > 0 ? 'Feather ' + roundedInteger(value) + ' px' : 'Hard edge';
}

function roundedDecimal(value: number): string {
  return (Math.round(value * 100) / 100).toString();
}

function roundedDegrees(value: number): string {
  return (Math.round(value * RAD_TO_DEG * 10) / 10).toString();
}

function geometryLabel(layer: Pick<GeometryGuideLayer, 'offset' | 'rotation' | 'size'>, includeRotation: boolean): string {
  const parts = [
    'x ' + roundedInteger(layer.offset.x) + ', y ' + roundedInteger(layer.offset.y),
    roundedInteger(layer.size.w) + ' x ' + roundedInteger(layer.size.h) + ' px',
  ];

  if (includeRotation) {
    parts.push('Angle ' + roundedDegrees(layer.rotation) + ' deg');
  }

  return parts.join(' · ');
}

function textStyleLabel(bold: boolean, italic: boolean): string {
  if (bold && italic) {
    return 'Bold Italic';
  }

  if (bold) {
    return 'Bold';
  }

  if (italic) {
    return 'Italic';
  }

  return 'Regular';
}

/**
 * The tonal range a Dodge/Burn stroke targets, in the words its own ToggleGroup
 * renders. Kept module-private beside `blendModeLabel`: nothing outside this
 * module prints the range.
 */
const DODGE_BURN_RANGE_LABELS: Record<DodgeBurnRange, string> = {
  shadows: 'Shadows',
  midtones: 'Midtones',
  highlights: 'Highlights',
};

/**
 * The Liquify warp modes, in the words their own ToggleGroup renders. Exported
 * because the guide pill is assembled in `ToolOptionsBar.tsx`, not here.
 */
export const LIQUIFY_MODE_LABELS: Record<LiquifyMode, string> = {
  push: 'Push',
  grow: 'Grow',
  shrink: 'Shrink',
  twirl: 'Twirl',
};

function blendModeLabel(mode: PaintToolOptions['paintBlendMode']): string {
  const legacyPrefix = 'legacy-';
  const legacy = mode.startsWith(legacyPrefix);
  const baseMode = legacy ? mode.slice(legacyPrefix.length) : mode;
  const words = baseMode.split('-').map((word) => word.slice(0, 1).toUpperCase() + word.slice(1));

  return (legacy ? 'Legacy ' : '') + words.join(' ');
}

// ── 5. Paint Status Chips ────────────────────────────────────────────────────

export function paintToolStatusText(activeTool: ToolId, options: PaintToolOptions): string | null {
  if (!toolHasFamily(activeTool, 'paint-dab')) {
    return null;
  }

  const hardness = activeTool === 'pencil' ? 100 : Math.round(options.brushHardness);
  // Heal repairs at most `HEAL_MAX_DIAMETER`, so the chip states the footprint
  // the click reaches rather than the number the Size slider is parked on.
  const statedSize = activeTool === 'heal' ? healEffectiveDiameter(options.brushSize) : options.brushSize;
  const parts = [
    'Size ' + Math.round(statedSize).toString() + ' px',
    (activeTool === 'brush' && options.brushTipId) || (activeTool === 'eraser' && options.eraserTipId) ? 'Image tip' : 'Hard ' + hardness.toString() + '%',
    'Opac ' + roundedPercent(options.brushOpacity),
    'Flow ' + roundedPercent(options.brushFlow),
    'Spc ' + Math.round(options.brushSpacing).toString() + '%',
  ];

  if (activeTool === 'dodgeBurn') parts.unshift(options.dodgeBurnMode === 'burn' ? 'Burn' : 'Dodge', DODGE_BURN_RANGE_LABELS[options.dodgeBurnRange ?? 'midtones'], 'Exp ' + roundedPercent(options.dodgeBurnExposure ?? 50));
  if (activeTool === 'sponge') parts.unshift(options.spongeMode === 'desaturate' ? 'Desaturate' : 'Saturate', 'Rate ' + roundedPercent(options.spongeRate ?? 50));
  if (activeTool === 'blurSharpen') parts.unshift(options.blurSharpenMode === 'sharpen' ? 'Sharpen' : 'Blur', 'Rate ' + roundedPercent(options.blurSharpenRate ?? 50));
  if (activeTool === 'smudge') {
    parts.splice(2, 2);
    parts.unshift('Smudge', 'Rate ' + roundedPercent(options.smudgeRate ?? 50));
  }

  // Heal shared clone's branch and inherited two readouts it does not have: the
  // alignment toggle the Heal bar never renders, and the Flow and Spacing the
  // Heal bar hides. Its own branch keeps the sample source, which heal really
  // reads before it looks for a bounded source.
  if (activeTool === 'heal') {
    parts.splice(3, 2);
    parts.push(options.cloneSampleMerged ? 'Merged' : 'Layer');
  }

  if (activeTool === 'clone') {
    parts.push(options.cloneAligned ? 'Aligned' : 'Fixed');
    parts.push(options.cloneSampleMerged ? 'Merged' : 'Layer');
  }

  return parts.join(' · ');
}

export function paintToolStatusLabel(activeTool: ToolId): string | null {
  return toolPaintChipLabel(activeTool);
}

// ── 6. Status Bar Field Density ──────────────────────────────────────────────

/**
 * Status-bar field density for the Pro workspace.
 *
 * The Pro bar is a single 26 px row (`--statusbar-h`) asked to carry fifteen
 * readouts. Every field used to pick its own breakpoint, field by field, and
 * nothing checked the sum: at 1280 px the fixed-width readouts overran the
 * bar, the document group overflowed its own box and painted over the field
 * beside it (the shipped screenshot reads `Mem 52 MBayer:` — the `L` of
 * `Layer:` is underneath the memory readout), and the Hint, the only field
 * that is a sentence rather than a key/value pair, was cut mid-word.
 *
 * Visibility is therefore data, not a per-field guess:
 *
 * - `rank` is the demotion order. Rank 1 survives the narrowest bar; the
 *   highest rank is the first field to go. Zoom, the document name and the
 *   save state are deliberately absent — they are never gated.
 * - `minWidth` is the viewport width the field appears at. It must never
 *   decrease as rank rises: a more important field can never demand a wider
 *   window than a less important one.
 * - `className` holds the *literal* Tailwind classes. It has to be literal
 *   text in this file, because Tailwind's scanner reads source: a class
 *   assembled at runtime (`'min-[' + width + 'px]:flex'`) emits no CSS and the
 *   field would simply never appear. `toolStatus.test.ts` re-parses the width
 *   back out of the class and requires it to equal `minWidth`, so the two
 *   cannot drift.
 *
 * The budget behind the widths: at each step the fields that cannot shrink
 * (zoom, save state, tool, target, document size, dpi, memory, cursor,
 * selection) plus the Hint's minimum slot and the document name's floor must
 * still fit inside the bar, which leaves the shrinkable key/value fields
 * (layer, stack composition, geometry) to truncate into their tooltips
 * instead of overflowing. 1280 is where that budget first breaks: the colour
 * pipeline and the paint target both arrive there as shrink-0 fields that
 * cannot give way, and the Hint -- the one field with a floor rather than a
 * ceiling -- is what yields, so the sentence is cut mid-word on the commonest
 * laptop width. Both are expert readouts ('RGB/Linear F16', 'Target: Pixels')
 * that the Layers panel and the Hint itself already state, so they wait for
 * 1440 and the sentence finishes. Cursor and geometry rank last on purpose: they are
 * the two readouts the canvas, rulers and Inspector already answer, so they
 * are the cheapest to defer to a wider window. Nothing is removed — every
 * field still renders, with its full text and accessible name, once the bar
 * is wide enough to state it honestly.
 */
export type StatusBarFieldId =
  | 'color-pipeline'
  | 'cursor'
  | 'document-dpi'
  | 'document-size'
  | 'effect-comparison'
  | 'geometry'
  | 'hint'
  | 'layer'
  | 'memory'
  | 'paint'
  | 'picker'
  | 'selection'
  | 'structure'
  | 'target'
  | 'tool';

export interface StatusBarFieldMeta {
  /** Literal Tailwind visibility classes; never build these at runtime. */
  className: string;
  /** Viewport width in px at which the field becomes visible. */
  minWidth: number;
  /** Demotion order; rank 1 is the last field to be hidden. */
  rank: number;
}

const STATUS_BAR_FIELD_META: Record<StatusBarFieldId, StatusBarFieldMeta> = {
  'color-pipeline': { className: 'hidden shrink-0 min-[1440px]:inline', minWidth: 1440, rank: 6 },
  cursor: { className: 'hidden shrink-0 min-[1920px]:inline', minWidth: 1920, rank: 15 },
  'document-dpi': { className: 'hidden shrink-0 min-[1536px]:inline', minWidth: 1536, rank: 9 },
  'document-size': { className: 'hidden shrink-0 min-[1536px]:inline', minWidth: 1536, rank: 8 },
  'effect-comparison': { className: 'hidden shrink-0 min-[700px]:inline', minWidth: 700, rank: 2 },
  geometry: { className: 'hidden min-[1920px]:flex', minWidth: 1920, rank: 14 },
  hint: { className: 'hidden min-[1024px]:flex', minWidth: 1024, rank: 4 },
  layer: { className: 'hidden min-[768px]:flex', minWidth: 768, rank: 3 },
  memory: { className: 'hidden shrink-0 min-[1760px]:inline', minWidth: 1760, rank: 13 },
  paint: { className: 'hidden min-[1536px]:flex', minWidth: 1536, rank: 11 },
  picker: { className: 'hidden min-[1536px]:flex', minWidth: 1536, rank: 10 },
  selection: { className: 'hidden min-[1536px]:flex', minWidth: 1536, rank: 7 },
  structure: { className: 'hidden min-[1760px]:flex', minWidth: 1760, rank: 12 },
  target: { className: 'hidden shrink-0 min-[1440px]:inline', minWidth: 1440, rank: 5 },
  tool: { className: 'hidden shrink-0 min-[540px]:inline', minWidth: 540, rank: 1 },
};

export function statusBarFieldIds(): StatusBarFieldId[] {
  return Object.keys(STATUS_BAR_FIELD_META) as StatusBarFieldId[];
}

export function statusBarFieldMeta(field: StatusBarFieldId): StatusBarFieldMeta {
  return STATUS_BAR_FIELD_META[field];
}

/** Visibility classes for a gated status-bar field; compose sizing classes around it. */
export function statusBarFieldClass(field: StatusBarFieldId): string {
  return STATUS_BAR_FIELD_META[field].className;
}

// ── 7. Paint and Picker Guides ───────────────────────────────────────────────

export function paintToolFixedBehavior(activeTool: ToolId): PaintToolFixedBehavior | null {
  if (activeTool === 'pencil') {
    return {
      label: 'Hard edge',
      tooltip: 'Pencil always paints with a hard edge; hardness is locked at 100%.',
    };
  }

  if (activeTool === 'eraser') {
    return {
      label: 'Erases alpha',
      tooltip: 'Eraser removes layer alpha instead of applying a paint blend mode.',
    };
  }

  if (activeTool === 'smudge') {
    return {
      label: 'Iterative pickup',
      tooltip: 'Smudge uses a persistent pickup buffer; opacity and paint flow do not apply.',
    };
  }

  return null;
}

export function cloneToolGuideText(options: PaintToolOptions): string {
  return [
    CLONE_SOURCE_ROUTES_BRIEF,
    options.cloneAligned ? 'Aligned source' : 'Fixed source',
    options.cloneSampleMerged ? 'Merged sample' : 'Layer sample',
    roundedInteger(options.brushSize) + ' px',
    'Hard ' + roundedPercent(options.brushHardness),
    'Opac ' + roundedPercent(options.brushOpacity),
    'Flow ' + roundedPercent(options.brushFlow),
    'Spc ' + roundedPercent(options.brushSpacing),
  ].join(' · ');
}

/**
 * Heal's guide pill states only what a heal click reads.
 *
 * It used to be a copy of the clone pill: it advertised Aligned/Fixed source —
 * a toggle the Heal bar never renders and the bounded-spot path never reads —
 * plus Flow and Spc, two controls the Heal bar deliberately hides. All three
 * described a drag stroke the tool does not have. What is left is true: whether
 * this brush size finds its own source, the diameter the repair actually
 * reaches, and the three options heal really consumes.
 */
export function healToolGuideText(options: PaintToolOptions): string {
  return [
    options.brushSize <= HEAL_AUTOMATIC_MAX_DIAMETER ? 'Finds its own source' : CLONE_SOURCE_ROUTES_BRIEF,
    options.cloneSampleMerged ? 'Merged sample' : 'Layer sample',
    'Blends texture',
    roundedInteger(healEffectiveDiameter(options.brushSize)) + ' px',
    'Hard ' + roundedPercent(options.brushHardness),
    'Opac ' + roundedPercent(options.brushOpacity),
  ].join(' · ');
}

export function paintToolGuideText(activeTool: ToolId, options: PaintToolOptions): string | null {
  if (activeTool === 'brush') {
    return [
      'Brush pixels',
      blendModeLabel(options.paintBlendMode) + ' mode',
      roundedInteger(options.brushSize) + ' px',
      options.brushTipId ? 'Image tip · ' + (options.brushTipFollowDirection ? 'Follows stroke' : 'Angle ' + roundedInteger(options.brushTipAngle ?? 0) + '°') : 'Hard ' + roundedPercent(options.brushHardness),
      'Opac ' + roundedPercent(options.brushOpacity),
      'Flow ' + roundedPercent(options.brushFlow),
      'Spc ' + roundedPercent(options.brushSpacing),
    ].join(' · ');
  }

  if (activeTool === 'pencil') {
    return [
      'Pencil pixels',
      blendModeLabel(options.paintBlendMode) + ' mode',
      roundedInteger(options.brushSize) + ' px',
      'Hard edge',
      'Opac ' + roundedPercent(options.brushOpacity),
      'Flow ' + roundedPercent(options.brushFlow),
      'Spc ' + roundedPercent(options.brushSpacing),
    ].join(' · ');
  }

  if (activeTool === 'eraser') {
    return [
      'Erase alpha',
      roundedInteger(options.brushSize) + ' px',
      options.eraserTipId ? 'Image tip · ' + (options.eraserTipFollowDirection ? 'Follows stroke' : 'Angle ' + roundedInteger(options.eraserTipAngle ?? 0) + '°') : 'Hard ' + roundedPercent(options.brushHardness),
      'Opac ' + roundedPercent(options.brushOpacity),
      'Flow ' + roundedPercent(options.brushFlow),
      'Spc ' + roundedPercent(options.brushSpacing),
    ].join(' · ');
  }

  if (activeTool === 'dodgeBurn') {
    return [options.dodgeBurnMode === 'burn' ? 'Burn' : 'Dodge', DODGE_BURN_RANGE_LABELS[options.dodgeBurnRange ?? 'midtones'], 'Exp ' + roundedPercent(options.dodgeBurnExposure ?? 50), roundedInteger(options.brushSize) + ' px', 'Hard ' + roundedPercent(options.brushHardness), 'Opac ' + roundedPercent(options.brushOpacity), 'Flow ' + roundedPercent(options.brushFlow), 'Spc ' + roundedPercent(options.brushSpacing)].join(' · ');
  }

  if (activeTool === 'sponge') {
    return [options.spongeMode === 'desaturate' ? 'Desaturate' : 'Saturate', 'Rate ' + roundedPercent(options.spongeRate ?? 50), roundedInteger(options.brushSize) + ' px', 'Hard ' + roundedPercent(options.brushHardness), 'Opac ' + roundedPercent(options.brushOpacity), 'Flow ' + roundedPercent(options.brushFlow), 'Spc ' + roundedPercent(options.brushSpacing)].join(' · ');
  }

  if (activeTool === 'blurSharpen') {
    return [options.blurSharpenMode === 'sharpen' ? 'Sharpen' : 'Blur', 'Rate ' + roundedPercent(options.blurSharpenRate ?? 50), roundedInteger(options.brushSize) + ' px', 'Hard ' + roundedPercent(options.brushHardness), 'Opac ' + roundedPercent(options.brushOpacity), 'Flow ' + roundedPercent(options.brushFlow), 'Spc ' + roundedPercent(options.brushSpacing)].join(' · ');
  }

  if (activeTool === 'smudge') {
    return ['Smudge', 'Rate ' + roundedPercent(options.smudgeRate ?? 50), roundedInteger(options.brushSize) + ' px', 'Hard ' + roundedPercent(options.brushHardness), 'Spc ' + roundedPercent(options.brushSpacing), 'Iterative pickup'].join(' · ');
  }

  return null;
}

export function pickerToolGuideText(options: PickerToolOptions): string {
  const primaryTarget = pickerTargetGuideLabel(options.pickerTarget);
  const alternateTarget = pickerTargetGuideLabel(options.pickerTarget === 'foreground' ? 'background' : 'foreground');
  const source = options.pickerSampleMerged ? 'Merged composite' : 'Active layer';

  return 'Click samples ' + primaryTarget + ' · Alt samples ' + alternateTarget + ' · ' + source + ' · ' + pickerSampleSizeGuideLabel(options.pickerSampleSize);
}

export function pickerIntentMeta(
  options: PickerToolOptions,
  foregroundColor: string,
  backgroundColor: string,
): PickerIntentMeta {
  const alternateTarget = options.pickerTarget === 'foreground' ? 'background' : 'foreground';
  const source = options.pickerSampleMerged ? 'merged composite' : 'active layer';
  const sample = pickerSampleSizeGuideLabel(options.pickerSampleSize).toLowerCase();
  const primary: PickerIntentSwatchMeta = {
    color: pickerTargetColor(options.pickerTarget, foregroundColor, backgroundColor),
    gesture: 'Click',
    label: pickerTargetShortGuideLabel(options.pickerTarget),
    target: options.pickerTarget,
  };
  const alternate: PickerIntentSwatchMeta = {
    color: pickerTargetColor(alternateTarget, foregroundColor, backgroundColor),
    gesture: 'Alt-click',
    label: pickerTargetShortGuideLabel(alternateTarget),
    target: alternateTarget,
  };

  return {
    alternate,
    ariaLabel: 'Color picker intent: Click samples into ' + pickerTargetGuideLabel(primary.target) +
      ' ' + primary.color + '; Alt-click samples into ' + pickerTargetGuideLabel(alternate.target) +
      ' ' + alternate.color + '; using ' + source + ' and ' + sample + '.',
    primary,
    tooltip: 'Click updates ' + pickerTargetGuideLabel(primary.target) + ' (' + primary.color +
      '); Alt-click updates ' + pickerTargetGuideLabel(alternate.target) + ' (' + alternate.color +
      ') using ' + source + ' and ' + sample + '.',
  };
}

export function pickerLayerSampleWarningMeta(
  options: PickerToolOptions,
  availability: PickerLayerSampleAvailability,
): PickerLayerSampleWarningMeta | null {
  if (options.pickerSampleMerged || availability === 'available') {
    return null;
  }

  if (availability === 'locked') {
    return {
      actionAriaLabel: 'Switch Color Picker source to Merged composite',
      actionLabel: 'Use Merged',
      actionTooltip: 'Switch the Color Picker source to the visible merged composite.',
      ariaLabel: 'Color picker layer sampling is unavailable because the active raster layer is locked',
      label: 'Layer sample locked',
      tooltip: 'Unlock the active raster layer, choose another raster layer, or switch the Color Picker source back to Merged.',
    };
  }

  return {
    actionAriaLabel: 'Switch Color Picker source to Merged composite',
    actionLabel: 'Use Merged',
    actionTooltip: 'Switch the Color Picker source to the visible merged composite.',
    ariaLabel: 'Color picker layer sampling is unavailable because no active raster layer is selected',
    label: 'Layer sample unavailable',
    tooltip: 'Select an active raster layer, or switch the Color Picker source back to Merged.',
  };
}

// ── 8. Selection, Fill, and Text Guides ──────────────────────────────────────

export function selectionToolGuideText(activeTool: ToolId, options: SelectionToolOptions): string | null {
  if (activeTool === 'marquee') {
    if (options.marqueeStyle === 'fixed-size') {
      return [
        selectionModeLabel(options.selectionMode),
        MARQUEE_SHAPE_STATUS_LABELS[options.marqueeShape],
        `Fixed ${Math.round(options.marqueeFixedWidth)}×${Math.round(options.marqueeFixedHeight)} px`,
        featherLabel(options.featherRadius),
      ].join(' · ');
    }

    return [
      selectionModeLabel(options.selectionMode),
      MARQUEE_SHAPE_STATUS_LABELS[options.marqueeShape],
      ASPECT_RATIO_STATUS_LABELS[options.marqueeAspectRatio],
      featherLabel(options.featherRadius),
    ].join(' · ');
  }

  if (activeTool === 'lasso') {
    return [
      selectionModeLabel(options.selectionMode),
      LASSO_MODE_STATUS_LABELS[options.lassoMode],
      featherLabel(options.featherRadius),
    ].join(' · ');
  }

  if (activeTool === 'magneticLasso') {
    return [
      selectionModeLabel(options.selectionMode),
      'Edge contrast ' + roundedInteger(options.magneticContrast),
      sampleSourceLabel(options.magneticSampleMerged),
      featherLabel(options.featherRadius),
    ].join(' · ');
  }

  return null;
}

export function wandToolGuideText(options: WandToolOptions): string {
  const parts = [
    selectionModeLabel(options.selectionMode),
    similarityLabel(options.wandCriterion, options.wandThreshold),
    regionScopeLabel(options.wandContiguous, options.wandDiagonal),
    sampleSourceLabel(options.wandSampleMerged),
    edgeLabel(options.wandAntialias),
  ];

  if (options.wandFeather > 0) {
    parts.push(featherLabel(options.wandFeather));
  }

  return parts.join(' · ');
}

export function bucketToolGuideText(options: BucketToolOptions): string {
  return [
    'Fill ' + regionScopeLabel(options.bucketContiguous, options.bucketDiagonal),
    similarityLabel(options.bucketCriterion, options.bucketThreshold),
    sampleSourceLabel(options.bucketSampleMerged),
    edgeLabel(options.bucketAntialias),
  ].join(' · ');
}

export function gradientToolGuideText(options: GradientToolOptions): string {
  return [
    GRADIENT_SHAPE_STATUS_LABELS[options.gradientShape],
    GRADIENT_COLOR_STATUS_LABELS[options.gradientColorMode],
    GRADIENT_BLEND_SPACE_STATUS_LABELS[options.gradientBlendSpace],
    options.gradientReverse ? 'Reverse' : 'Normal',
    options.gradientDither ? 'Dither' : 'Clean',
    'Opac ' + roundedPercent(options.fillOpacity),
  ].join(' · ');
}

export function textToolGuideText(options: TextToolOptions): string {
  return [
    textFontLabel(options.textFontFamily),
    roundedInteger(options.textFontSize) + ' px',
    textStyleLabel(options.textBold, options.textItalic),
    TEXT_ALIGN_STATUS_LABELS[options.textAlign],
    'Line ' + roundedDecimal(options.textLineHeight),
    'Track ' + roundedDecimal(options.textLetterSpacing),
  ].join(' · ');
}

// ── 9. Layer Geometry Guides ─────────────────────────────────────────────────

export function geometryToolGuideText(activeTool: ToolId, layer: GeometryGuideLayer | null): string | null {
  if (activeTool !== 'move' && activeTool !== 'transform') {
    return null;
  }

  const action = activeTool === 'transform' ? 'Transform' : 'Move';

  if (!layer) {
    return action + ' · No active layer';
  }

  if (layer.type !== 'raster') {
    return action + ' · ' + LAYER_TYPE_STATUS_LABELS[layer.type] + ' · numeric controls unavailable';
  }

  // A Smart Object IS `type: 'raster'` carrying a marker, so it reaches both
  // branches below. Widening only the unlocked one would leave the locked pill
  // still calling it a raster layer.
  const kind = isSmartObjectLayer(layer) ? 'Smart Object' : 'raster';

  if (layer.locked) {
    return action + ' · Locked ' + kind + ' layer · ' + layer.name;
  }

  return [
    action + ' ' + kind,
    layer.name,
    geometryLabel(layer, activeTool === 'transform'),
  ].join(' · ');
}

export function geometryControlMeta(field: GeometryControlField, layer: GeometryGuideLayer | null): GeometryControlMeta {
  const target = GEOMETRY_CONTROL_LABELS[field];

  if (!layer) {
    return {
      ariaLabel: 'Select a raster layer to edit ' + target,
      tooltip: 'Select an unlocked raster layer to edit ' + target + '.',
    };
  }

  if (layer.type !== 'raster') {
    return {
      ariaLabel: 'Select a raster layer to edit ' + target,
      tooltip: layer.name + ' cannot use numeric geometry controls; select an unlocked raster layer to edit ' + target + '.',
    };
  }

  if (layer.locked) {
    return {
      ariaLabel: 'Unlock ' + layer.name + ' to edit ' + target,
      tooltip: 'Unlock ' + layer.name + ' to edit ' + target + '.',
    };
  }

  return {
    ariaLabel: 'Set ' + target + ' for ' + layer.name,
    tooltip: 'Set ' + target + ' for ' + layer.name + '.',
  };
}

// ── 10. Vector and Crop Guides ───────────────────────────────────────────────

const SHAPE_KIND_STATUS_LABELS: Record<VectorToolOptions['shapeKind'], string> = {
  ellipse: 'Ellipse',
  line: 'Line',
  polygon: 'Polygon',
  rect: 'Rectangle',
  star: 'Star',
};

export function shapeKindToggleItems(): ToolToggleOptionMeta[] {
  return [
    { value: 'rect', label: 'Rect', ariaLabel: 'Draw rectangle shapes', tooltip: 'Drag a rectangle; Shift constrains it to a square.' },
    { value: 'ellipse', label: 'Ellipse', ariaLabel: 'Draw ellipse shapes', tooltip: 'Drag an ellipse; Shift constrains it to a circle.' },
    { value: 'line', label: 'Line', ariaLabel: 'Draw line shapes', tooltip: 'Drag a straight line from corner to corner of the drag box.' },
    { value: 'polygon', label: 'Polygon', ariaLabel: 'Draw regular polygon shapes', tooltip: 'Drag a regular polygon with the chosen side count.' },
    { value: 'star', label: 'Star', ariaLabel: 'Draw star shapes', tooltip: 'Drag a star with the chosen point count.' },
  ];
}

/** Whether the shape tool's side-count field applies to this kind. */
export function shapeKindUsesSides(kind: VectorToolOptions['shapeKind']): boolean {
  return kind === 'polygon' || kind === 'star';
}

export function vectorFillToggleItems(): ToolToggleOptionMeta[] {
  return [
    { value: 'fill', label: 'Fill', ariaLabel: 'Fill new vector layers with the foreground color', tooltip: 'Fill the new shape or path with the current foreground color.' },
    { value: 'none', label: 'No fill', ariaLabel: 'Leave new vector layers unfilled', tooltip: 'Leave the interior transparent.' },
  ];
}

export function vectorStrokeToggleItems(): ToolToggleOptionMeta[] {
  return [
    { value: 'stroke', label: 'Stroke', ariaLabel: 'Stroke new vector layers with the background color', tooltip: 'Stroke the outline with the current background color.' },
    { value: 'none', label: 'No stroke', ariaLabel: 'Leave new vector layers unstroked', tooltip: 'Draw no outline.' },
  ];
}

/**
 * Honest naming: new vector layers take their fill from the **foreground** swatch
 * and their stroke from the **background** swatch at creation time. Stroke is off
 * by default, so the default layer is fill-only — the chip says that rather than
 * leaving the user to discover it. Editing an existing layer's colors happens in
 * the Inspector, not here.
 */
export function vectorStyleGuideText(options: VectorToolOptions): string {
  if (options.vectorFillEnabled && !options.vectorStrokeEnabled) {
    return 'Fill-only: foreground';
  }

  const parts: string[] = [];

  parts.push(options.vectorFillEnabled ? 'Fill: foreground' : 'No fill');
  parts.push(
    options.vectorStrokeEnabled
      ? 'Stroke: background ' + roundedInteger(options.vectorStrokeWidth) + ' px'
      : 'No stroke',
  );

  return parts.join(' · ');
}

export function shapeToolGuideText(options: VectorToolOptions): string {
  const shape = options.shapeKind === 'polygon'
    ? SHAPE_KIND_STATUS_LABELS.polygon + ' ' + roundedInteger(options.shapeSides) + '-gon'
    : options.shapeKind === 'star'
      ? SHAPE_KIND_STATUS_LABELS.star + ' ' + roundedInteger(options.shapeSides) + '-point'
      : options.shapeKind === 'rect' && options.shapeCornerRadius > 0
        ? SHAPE_KIND_STATUS_LABELS.rect + ' r' + roundedInteger(options.shapeCornerRadius)
        : SHAPE_KIND_STATUS_LABELS[options.shapeKind];

  return [
    shape,
    vectorStyleGuideText(options),
    'Shift constrains',
  ].join(' · ');
}

export function penToolGuideText(options: VectorToolOptions): string {
  return [
    'Click corner · drag smooth',
    'Click first anchor closes',
    vectorStyleGuideText(options),
    'Enter commits · Esc cancels',
  ].join(' · ');
}

/**
 * Direct Selection's guide pill — the tool's only statement of its precondition.
 *
 * Every other tool with a real gesture ships a pill; this one fell through the
 * hand-maintained exclusion list into the bare "Ready" fallback, which is a dead
 * end because every refusal downstream is silent: pointer-down returns without
 * feedback when the active layer has no vector content, the arrow-key nudge
 * returns the same way, and the canvas draws no overlay.
 *
 * Modelled on `geometryToolGuideText`: action, then either the reason it cannot
 * act or the live state it is acting on. Every sentence is one the Inspector's
 * vector gates already ship.
 */
export function directSelectToolGuideText(
  layer: DirectSelectGuideLayer | null,
  selection: VectorAnchorRef | null,
): string {
  const content = layer?.vector ?? null;

  if (!layer || !content || layer.locked) {
    // `rasterizeVectorLayerDisabledReason`, not `vectorSectionDisabledReason`:
    // the latter's locked sentence is about editing fill and stroke, which is
    // not what this tool does. Both are non-null for exactly this shape.
    const reason = rasterizeVectorLayerDisabledReason(layer);

    return reason === null ? DIRECT_SELECT_ACTION : DIRECT_SELECT_ACTION + ' · ' + reason;
  }

  return [
    DIRECT_SELECT_ACTION,
    vectorLayerKindLabel(content),
    layer.name,
    vectorSelectionSummary(content, selection),
  ].join(' · ');
}

export function vectorToolGuideText(activeTool: ToolId, options: VectorToolOptions): string | null {
  if (activeTool === 'shape') {
    return shapeToolGuideText(options);
  }

  if (activeTool === 'pen') {
    return penToolGuideText(options);
  }

  return null;
}

export function cropToolGuideText(options: CropToolOptions): string {
  return [
    'Draw crop',
    ASPECT_RATIO_STATUS_LABELS[options.cropAspectRatio],
    'Resize handles/fields',
    'Enter apply',
    'Esc cancel',
  ].join(' · ');
}
