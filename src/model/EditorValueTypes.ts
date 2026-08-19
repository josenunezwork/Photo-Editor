import type { BlendMode, Point } from '@/model/types';
import type { TextContent } from '@/model/Layer';
import type { SelectionCombineMode } from '@/model/Selection';
import type { VectorShapeKind } from '@/model/VectorContent';
import type { GradientBlendSpace, GradientColorMode, GradientShape, GradientStop, LiquifyMode, SelectCriterion } from '@/model/ToolValueTypes';

export type { GradientBlendSpace, GradientColorMode, GradientShape, GradientStop, LiquifyMode, SelectCriterion } from '@/model/ToolValueTypes';

export type ToolId =
  | 'move'
  | 'transform'
  | 'marquee'
  | 'lasso'
  | 'magneticLasso'
  | 'wand'
  | 'crop'
  | 'brush'
  | 'pencil'
  | 'eraser'
  | 'bucket'
  | 'gradient'
  | 'clone'
  | 'heal'
  | 'dodgeBurn'
  | 'sponge'
  | 'blurSharpen'
  | 'smudge'
  | 'liquify'
  | 'text'
  | 'pen'
  | 'directSelect'
  | 'shape'
  | 'picker'
  | 'zoom'
  | 'hand';

export interface Viewport {
  zoom: number;
  panX: number;
  panY: number;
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
export type MaskFill = 'white' | 'black' | 'selection';
export type LayerDropPosition = 'above' | 'below' | 'inside';
export type EffectDropPosition = 'above' | 'below';
export type MarqueeShape = 'rectangle' | 'ellipse';
export type MarqueeStyle = 'normal' | 'fixed-size';
export type SymmetryMode = 'off' | 'vertical' | 'horizontal' | 'both' | 'radial';
export type LassoMode = 'freehand' | 'polygon';
export type AspectRatioPreset = 'free' | '1:1' | '4:3' | '3:2' | '16:9';
export type PickerTarget = 'foreground' | 'background';
export type MoveAutoSelect = 'off' | 'layer' | 'group';
export type PickerSampleSource = 'merged' | 'layer';
export type PickerSampleSize = 1 | 3 | 5;
export type DodgeBurnMode = 'dodge' | 'burn';
export type DodgeBurnRange = 'shadows' | 'midtones' | 'highlights';
export type SpongeMode = 'saturate' | 'desaturate';
export type BlurSharpenMode = 'blur' | 'sharpen';
export type ShapeKind = VectorShapeKind;

export type PaintCoverageEffect =
  | { type: 'dodge-burn'; exposure: number; range: DodgeBurnRange }
  | { type: 'sponge'; mode: SpongeMode; rate: number };

export interface NewLayerOptions {
  name?: string;
  fill?: LayerFill;
}

export interface NewGroupOptions {
  name?: string;
}

export interface TextLayerOptions {
  align?: TextContent['align'];
  bold?: boolean;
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
  name?: string;
  position?: Point;
}

export interface DuplicateLayerOptions {
  name?: string;
}

export interface PickedColorReadout {
  hex: string;
  target: PickerTarget;
  source: PickerSampleSource;
  sampleSize: PickerSampleSize;
  x: number;
  y: number;
}

export interface ToolOptionsState {
  moveAutoSelect: MoveAutoSelect;
  selectionMode: SelectionCombineMode;
  marqueeShape: MarqueeShape;
  marqueeAspectRatio: AspectRatioPreset;
  marqueeStyle: MarqueeStyle;
  marqueeFixedWidth: number;
  marqueeFixedHeight: number;
  lassoMode: LassoMode;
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
  brushSize: number;
  brushHardness: number;
  brushOpacity: number;
  brushFlow: number;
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
  /** Shape/Pen tools: fill the new vector layer with the foreground color at creation. */
  vectorFillEnabled: boolean;
  /** Shape/Pen tools: stroke the new vector layer with the background color at creation. */
  vectorStrokeEnabled: boolean;
  /** Shape/Pen tools: stroke width in document pixels. */
  vectorStrokeWidth: number;
  cropAspectRatio: AspectRatioPreset;
}
