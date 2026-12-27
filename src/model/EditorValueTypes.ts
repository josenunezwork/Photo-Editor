import type { Document } from '@/model/Document';
import type { BlendMode, Point } from '@/model/types';
import type { TextContent } from '@/model/Layer';
import type { SelectionCombineMode } from '@/model/Selection';
import type { VectorLineHeads, VectorShapeKind } from '@/model/VectorContent';
import type { GradientBlendSpace, GradientColorMode, GradientShape, GradientStop, LiquifyMode, SelectCriterion } from '@/model/ToolValueTypes';

export type { GradientBlendSpace, GradientColorMode, GradientShape, GradientStop, LiquifyMode, SelectCriterion } from '@/model/ToolValueTypes';

/**
 * Re-exported from the tool registry, which is the single source of truth for every per-tool fact.
 * Kept here so the ~16 existing `import type { ToolId } from '@/model/EditorValueTypes'` sites and
 * the `ToolOptionsState` shape below stay together.
 */
export type { ToolId } from '@/model/toolRegistry';

export interface Viewport {
  zoom: number;
  panX: number;
  panY: number;
}

/** A view as a project file or recovery copy keeps it. `fit` means the photo was at Fit, so it opens at Fit in any window. */
export interface SavedViewport extends Viewport {
  fit?: true;
}

export interface CanvasSize {
  width: number;
  height: number;
  dpr: number;
}

export interface CursorPosition {
  x: number;
  y: number;
}

export type NewDocumentFill = 'transparent' | 'white' | 'foreground' | 'background';
export type LayerFill = NewDocumentFill;
export type CanvasAnchor =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'center'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right';
export type MaskFill = 'white' | 'black' | 'selection' | 'selection-inverted';
export type LayerDropPosition = 'above' | 'below' | 'inside';
export type EffectDropPosition = 'above' | 'below';
export type MarqueeShape = 'rectangle' | 'ellipse';
export type MarqueeStyle = 'normal' | 'fixed-size';
export type SymmetryMode = 'off' | 'vertical' | 'horizontal' | 'both' | 'radial';
/**
 * `ring-assist` is Circle It's ring (cr7 § 3.4, north-star § 11.39). It draws
 * with the freehand path and differs in exactly one place: pointer-up STAGES
 * the ring for review instead of publishing a selection, and only the candidate
 * review's own labelled press accepts one.
 */
export type LassoMode = 'freehand' | 'polygon' | 'ring-assist';
export type AspectRatioPreset = 'free' | '1:1' | '4:3' | '3:2' | '16:9';
/** The Marquee has no Flip, so each photo ratio is listed both ways round. */
export type MarqueeAspectRatioPreset = AspectRatioPreset | '3:4' | '2:3' | '4:5' | '9:16';
export type CropAspectRatioPreset = AspectRatioPreset | 'original' | '4:5' | '9:16' | '18:13';
export type PickerTarget = 'foreground' | 'background';
export type MoveAutoSelect = 'off' | 'layer' | 'group';
export type PickerSampleSource = 'merged' | 'layer';
export type PickerSampleSize = 1 | 3 | 5;
export type DodgeBurnMode = 'dodge' | 'burn';
export type DodgeBurnRange = 'shadows' | 'midtones' | 'highlights';
export type SpongeMode = 'saturate' | 'desaturate';
export type BlurSharpenMode = 'blur' | 'sharpen';
export type ShapeKind = VectorShapeKind;
/** The ends of the next line that carry an arrowhead. */
export type ShapeLineHeads = VectorLineHeads | 'none';

export type PaintCoverageEffect =
  | { type: 'dodge-burn'; exposure: number; range: DodgeBurnRange }
  | { type: 'sponge'; mode: SpongeMode; rate: number }
  | { type: 'convolve'; mode: BlurSharpenMode; sigma: number; gain: number; radius: number };

export interface NewLayerOptions {
  name?: string;
  fill?: LayerFill | `#${string}`;
  blendMode?: BlendMode;
  /** 0 to 1. */
  opacity?: number;
  /** Just below the current layer instead of above it. */
  below?: boolean;
  /** The step's name in History, for a layer that is made by something else than New Layer. */
  step?: string;
}

export interface NewGroupOptions {
  name?: string;
}

export interface TextLayerOptions {
  align?: TextContent['align'];
  bold?: boolean;
  caps?: TextContent['caps'];
  color?: string;
  content?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  fontStretch?: number;
  italic?: boolean;
  letterSpacing?: number;
  lineHeight?: number;
  boxWidth?: number;
  boxHeight?: number;
  overflow?: TextContent['overflow'];
  /** Styles of single letters and words; read only together with `content`, whose offsets they use. */
  runs?: TextContent['runs'];
  /** Text on a curve or Pen path; see `TextBend`. */
  bend?: TextContent['bend'];
  /** The shadow that keeps the words readable; see `lib/text/readableText`. */
  readable?: import('@/lib/text/readableText').ReadableText;
  name?: string;
  position?: Point;
}

export interface DuplicateLayerOptions {
  name?: string;
  /** Layer via Copy: with a selection on one raster layer, copy only the selected pixels. */
  fromSelection?: boolean;
  /** With `fromSelection`: also take those pixels out of the layer they came from, in the same History step. */
  cut?: boolean;
  /** With `cut`: squares of the new layer whose edge has lost the old background's color. */
  edge?: readonly import('@/lib/selection/cutoutEdgeColor').CutoutEdgeTile[];
  /** Put the copies here, as a drop would, instead of above their sources. */
  dropAt?: { readonly targetId: string; readonly position: LayerDropPosition };
  /** Copy exactly these layers, and let `place` move the copies, name them and change their words, in the same History step. `copyIds` leads from a layer to its copy. */
  moved?: { readonly layerIds: readonly string[]; readonly place: (withCopies: Document, copyIds: ReadonlyMap<string, string>) => Document };
  /** The step's name in History, for a copy made by something else than Duplicate Layer. */
  step?: string;
}

export interface PickedColorReadout {
  hex: string;
  target: PickerTarget;
  source: PickerSampleSource;
  sampleSize: PickerSampleSize;
  x: number;
  y: number;
}

export type BrushPressureMode = 'size-and-flow' | 'size' | 'flow' | 'off';

/** What a corner of the Free Transform frame does: resize, go its own way, or take the corner beside it the other way. */
export type TransformMode = 'scale' | 'distort' | 'perspective';

export interface ToolOptionsState {
  transformMode?: TransformMode;
  moveAutoSelect: MoveAutoSelect;
  selectionMode: SelectionCombineMode;
  marqueeShape: MarqueeShape;
  marqueeAspectRatio: MarqueeAspectRatioPreset;
  marqueeStyle: MarqueeStyle;
  marqueeFixedWidth: number;
  marqueeFixedHeight: number;
  lassoMode: LassoMode;
  lassoSteady?: boolean;
  brushSteady?: boolean;
  eraserSteady?: boolean;
  dodgeBurnSteady?: boolean;
  spongeSteady?: boolean;
  blurSharpenSteady?: boolean;
  magneticContrast: number;
  magneticSampleMerged: boolean;
  featherRadius: number;
  wandThreshold: number;
  wandCriterion: SelectCriterion;
  wandContiguous: boolean;
  wandDiagonal: boolean;
  wandSampleMerged: boolean;
  wandAntialias: boolean;
  wandFeather: number;
  wandPreview: boolean;
  /** Diameter in document pixels; its own, so painting never resizes the selection brush. */
  quickSelectSize: number;
  quickSelectMode: 'add' | 'subtract';
  quickSelectSampleMerged: boolean;
  brushSize: number;
  brushHardness: number;
  /** Heal keeps its own hardness so moving one slider never changes the other tool. */
  healHardness: number;
  brushOpacity: number;
  brushFlow: number;
  brushPressure?: BrushPressureMode;
  brushSpacing: number;
  brushSmoothing: number;
  brushTipId: string | null;
  brushTipAngle: number;
  brushTipFollowDirection: boolean;
  eraserTipId: string | null;
  eraserTipAngle: number;
  eraserTipFollowDirection: boolean;
  symmetryMode: SymmetryMode;
  symmetrySegments: number;
  symmetryMirror: boolean;
  cloneAligned: boolean;
  cloneSampleMerged: boolean;
  /**
   * Armed by the Tool Options “Set source” toggle: the next clone or healing
   * press on the canvas sets the source point instead of painting, and the
   * flag is cleared by that press. It is the pointer route to a gesture that
   * was Alt-click only, which no tablet can produce.
   */
  cloneSourceArmed: boolean;
  /** Automatic surrounding-texture sampling; absent legacy options use Spot Heal. */
  healAutomatic?: boolean;
  dodgeBurnMode: DodgeBurnMode;
  dodgeBurnRange: DodgeBurnRange;
  dodgeBurnExposure: number;
  spongeMode: SpongeMode;
  spongeRate: number;
  blurSharpenMode: BlurSharpenMode;
  blurSharpenRate: number;
  smudgeRate: number;
  liquifyMode: LiquifyMode;
  liquifySize: number;
  liquifyStrength: number;
  paintBlendMode: BlendMode;
  bucketThreshold: number;
  bucketCriterion: SelectCriterion;
  bucketContiguous: boolean;
  bucketDiagonal: boolean;
  bucketSampleMerged: boolean;
  bucketAntialias: boolean;
  fillOpacity: number;
  gradientShape: GradientShape;
  gradientColorMode: GradientColorMode;
  gradientBlendSpace: GradientBlendSpace;
  gradientDither: boolean;
  gradientReverse: boolean;
  gradientStops: GradientStop[];
  pickerTarget: PickerTarget;
  pickerSampleMerged: boolean;
  pickerSampleSize: PickerSampleSize;
  textAlign: TextContent['align'];
  textBold: boolean;
  textContent: string;
  textFontFamily: string;
  textFontSize: number;
  textItalic: boolean;
  textLetterSpacing: number;
  textLineHeight: number;
  /** Shape tool: which primitive one drag produces. */
  shapeKind: ShapeKind;
  /**
   * Shape tool: regular-polygon side count / star point count, 3..12. Only read
   * when `shapeKind` is 'polygon' or 'star'.
   */
  shapeSides: number;
  /**
   * Shape tool: rectangle corner radius in document pixels, `>= 0`. Only read
   * when `shapeKind` is 'rect'; the geometry clamps it to half the drag's short
   * edge, so a large value gives a stadium rather than a broken path.
   */
  shapeCornerRadius: number;
  /** Shape tool: only read when `shapeKind` is 'line'. The list calls a line with a head an Arrow. */
  shapeLineHeads: ShapeLineHeads;
  /** Shape/Pen tools: whether the new vector layer is filled. */
  vectorFillEnabled: boolean;
  /** Shape/Pen tools: the last fill used, `#rrggbb`; null before there was one, when the foreground color is taken. */
  vectorFillColor: string | null;
  /** Shape/Pen tools: whether the new vector layer has an outline. */
  vectorStrokeEnabled: boolean;
  /** Shape/Pen tools: the last outline used, `#rrggbb`; null before there was one (`nextShapeColors`). */
  vectorStrokeColor: string | null;
  /** Shape/Pen tools: stroke width in document pixels. */
  vectorStrokeWidth: number;
  cropAspectRatio: CropAspectRatioPreset;
}

/**
 * Which colour channels the canvas is showing, and which a paint stroke may write.
 *
 * Deliberately its own type rather than a reuse of `CurveChannel` / `BlendIfChannel`: those name a
 * channel to *read* for an adjustment, and both carry members ('value', 'gray') that make no sense
 * as a visibility flag. This is a set of independent booleans because Photoshop lets you view two
 * channels at once.
 *
 * View state, not document state: it is not persisted, not undoable, and resets with the document —
 * the same treatment the viewport gets. Nothing here changes a pixel, an export, or a histogram.
 */
export interface ChannelView {
  red: boolean;
  green: boolean;
  blue: boolean;
  /**
   * Viewing alpha shows it as greyscale and supersedes the colour channels. This is the DOCUMENT
   * composite's alpha, which is what the present pass has in hand — not the active layer's alpha,
   * which differs the moment a second layer is visible and would need its own layer-scoped render.
   */
  alpha: boolean;
}

/**
 * Which channels a paint stroke may write. Photoshop keeps this SEPARATE from the eyeball column:
 * selecting the Red row targets red, and turning the composite eyeball back on lets you keep
 * watching the full-colour image while you paint into red alone. Deriving the write mask from
 * visibility instead would mean hiding a channel silently stopped you painting it.
 */
export type ChannelTarget = ChannelView & {
  /** The layer's transparent pixels are locked: colors are written, coverage is not. */
  readonly keepAlpha?: boolean;
};

export const ALL_CHANNELS_TARGETED: ChannelTarget = Object.freeze({
  red: true,
  green: true,
  blue: true,
  alpha: false,
});

export const ALL_CHANNELS_VISIBLE: ChannelView = Object.freeze({
  red: true,
  green: true,
  blue: true,
  alpha: false,
});

export type ColorChannelId = 'red' | 'green' | 'blue' | 'alpha';

/** True when the view is the ordinary composite and no channel work is needed. */
export function isCompositeChannelView(view: ChannelView): boolean {
  return view.red && view.green && view.blue && !view.alpha;
}

/**
 * The per-component paint write mask. Alpha is never a paint target here — the alpha row is an
 * inspection of the composite, not an editable channel — so a colour selection leaves coverage
 * alone and an all-colour selection is the ordinary unrestricted stroke.
 */
export function channelWriteMask(target: ChannelTarget): [number, number, number, number] {
  if (target.red && target.green && target.blue) {
    return [1, 1, 1, target.keepAlpha ? 0 : 1];
  }

  return [target.red ? 1 : 0, target.green ? 1 : 0, target.blue ? 1 : 0, 0];
}

/**
 * The `(mode, mask)` pair the present shader takes.
 *
 * mode 0 = ordinary composite · 1 = a single colour channel as grey · 2 = a colour subset with the
 * hidden components zeroed · 3 = alpha as grey. Alpha wins outright, matching Photoshop, where
 * selecting the alpha channel replaces the colour view rather than tinting it.
 */
export function channelViewUniforms(view: ChannelView): { mode: number; mask: [number, number, number] } {
  if (view.alpha) {
    return { mode: 3, mask: [0, 0, 0] };
  }

  const mask: [number, number, number] = [
    view.red ? 1 : 0,
    view.green ? 1 : 0,
    view.blue ? 1 : 0,
  ];
  const visible = mask[0] + mask[1] + mask[2];

  if (visible === 3) {
    return { mode: 0, mask };
  }

  // Nothing visible is still a legal state to pass through; it presents as black rather than
  // falling back to the composite, which would silently contradict the panel's own checkboxes.
  return { mode: visible === 1 ? 1 : 2, mask };
}
