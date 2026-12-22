import { HEAL_AUTOMATIC_MAX_DIAMETER } from '@/lib/shell/healReadout';
import { CLONE_SOURCE_ROUTES } from '@/lib/shell/cloneSourceRoutes';
import { SHORTCUTS, shortcutPlatform } from '@/lib/shell/keymap';

import type { ToolOptionsGroupId } from './toolOptionsOverflow';


/**
 * A text action in the options bar is a ghost button: no fill or outline until hover, 12 / 500, 28 px
 * (E2-4). On/off buttons (`aria-pressed`) read as pressed with the accent surface, never a grey slab.
 * Written as a literal because Tailwind scans source text.
 */
export const GHOST_OPTION_BUTTON_CLASS =
  'focus-ring h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-pressed:bg-accent-surface aria-pressed:text-primary';

/** The Mac keyboard labels the key Option; elsewhere it reads Alt. */
function altModifierWord(platform?: string): 'Option' | 'Alt' {
  return shortcutPlatform(platform) === 'mac' ? 'Option' : 'Alt';
}

export const toolOptionsBarCopy = {
  /** While Ask's Point or Brush has the canvas, the bar names Ask's mode instead of the tool's. */
  askModeLabel: (mode: 'point' | 'brush') => (mode === 'point' ? 'Ask · Point' : 'Ask · Brush'),
  askModeRegion: (mode: 'point' | 'brush') => (mode === 'point' ? 'Ask Point marking' : 'Ask Brush marking'),
  /** Point ends itself on a click, so its button only cancels; Brush ends and keeps what was brushed. */
  askModeEnd: (mode: 'point' | 'brush') => (mode === 'point' ? 'Cancel' : 'Done'),
  /** Shown once when a brush stroke, bucket click or gradient drag runs at 0% opacity and paints nothing. */
  zeroOpacityNoPaint: 'Opacity is 0%, so nothing was painted. Raise Opacity in the options bar.',
  maskPaint: 'Mask paint',
  maskHide: 'Hide',
  maskReveal: 'Reveal',
  maskPaintTooltip: (choice: 'Hide' | 'Reveal', black: boolean) => choice + ': paint ' + (black ? 'black' : 'white') + ' (' + SHORTCUTS.swapColors + ' swaps)',
  symmetrySegments: 'Segments',
  controlsLabel: (toolLabel: string) => `${toolLabel} tool options`,
  /** The More button's name; it starts with the visible word (WCAG 2.5.3). */
  more: 'More tool options',
  moreVisible: 'More',
  moreLabel: (toolLabel: string) => `More ${toolLabel} tool options`,
  brushPressure: 'Pen pressure',
  brushPressureModes: [
    { value: 'size-and-flow', label: 'Size & flow' },
    { value: 'size', label: 'Size only' },
    { value: 'flow', label: 'Flow only' },
    { value: 'off', label: 'Off' },
  ],
  /**
   * More rows whose control prints its own name (a SliderField, a CompactNumber, or the Reverse and Dither
   * buttons): the left caption stays as an empty column so the controls stay aligned (the row keeps its aria-label).
   */
  moreRowsWithOwnLabel: new Set<ToolOptionsGroupId>([
    'paint-smoothing', 'paint-spacing', 'paint-flow', 'paint-opacity', 'paint-hardness',
    'selection-feather', 'wand-feather', 'text-tracking', 'text-line-height',
    'gradient-reverse', 'gradient-dither',
  ]),
  /** The caption and group name each movable group carries inside More. */
  moreGroupLabels: {
    'paint-guide': 'Summary',
    'paint-pressure': 'Pen pressure',
    'paint-source-guide': 'Source',
    'paint-smoothing': 'Smoothing',
    'paint-spacing': 'Spacing',
    'paint-symmetry': 'Symmetry',
    'paint-blend-mode': 'Mode',
    'paint-flow': 'Flow',
    'paint-opacity': 'Opacity',
    'paint-hardness': 'Hardness',
    'text-guide': 'Summary',
    'text-placeholder': 'Placeholder text',
    'text-tracking': 'Letter spacing',
    'text-line-height': 'Line height',
    'text-style-preset': 'Style',
    'text-alignment': 'Alignment',
    'text-emphasis': 'Bold, italic',
    'text-font': 'Font',
    'text-color': 'Color',
    'selection-guide': 'Summary',
    'wand-guide': 'Summary',
    'wand-preview': 'Preview',
    'wand-edge': 'Edge',
    'wand-feather': 'Feather',
    'wand-sample-source': 'Sample',
    'wand-connectivity': 'Touching by',
    'wand-contiguous': 'Area',
    'wand-criterion': 'Select by',
    'selection-feather': 'Feather',
    'magnetic-edge-source': 'Sample',
    'marquee-size': 'Size',
    'bucket-guide': 'Summary',
    'bucket-edge': 'Edge',
    'bucket-sample-source': 'Sample',
    'bucket-connectivity': 'Touching by',
    'bucket-contiguous': 'Area',
    'bucket-criterion': 'Fill by',
    'gradient-dither': 'Dither',
    'gradient-reverse': 'Reverse',
    'gradient-blend-space': 'Space',
    'vector-guide': 'Summary',
    'vector-colors': 'Colors',
    'picker-guide': 'Summary',
    'picker-sample-size': 'Sample size',
  } satisfies Record<ToolOptionsGroupId, string>,
  quickMaskPaintState: 'Quick Mask · Selection mask',
  quickMaskPausedState: 'Quick Mask · Paused · ' + SHORTCUTS.quickMask,
  exitQuickMask: 'Exit Quick Mask',
  gradientReverseLabel: 'Reverse',
  gradientReverseAria: 'Reverse gradient',
  gradientReverseTooltip: 'Swap the gradient start and end colors for the next drag',
  gradientDitherLabel: 'Dither',
  gradientDitherTooltip: 'Add subtle noise to reduce visible banding in smooth gradients',
  cropAspectRatio: 'Crop aspect ratio',
  cropStartCaption: 'Start from',
  cropStartCanvas: 'Whole photo',
  cropStartCanvasAria: 'Start from whole photo',
  cropStartSelection: 'Selection',
  cropStartSelectionAria: 'Start from selection',
  cropStartCanvasHint: 'Start a crop preview from the whole photo, or return to the existing preview',
  cropStartSelectionHint: 'Start a crop preview from the current selection’s rectangular bounds; selection stays unchanged until Apply',
  cropSelectionUnavailableHint: 'Make a selection to start from its rectangular bounds',
  cropEntryUnavailableHint: 'Return to an available canvas to start a crop preview',

  /**
   * The brush-tip picker's accessible name.
   *
   * The visible label is the chosen tip; the accessible name used to be the
   * bare category, so a voice-control user saying what they could read could
   * not activate the control (WCAG 2.5.3 Label in Name). Keeping “Brush tip”
   * as the prefix leaves every existing name match a prefix match.
   */
  brushTipTrigger: (tipName: string) => `Brush tip: ${tipName}`,
  brushTipLibraryFull: (limit: number) => `${limit} custom brush tips saved. Delete one above to free a slot for another import.`,
  brushTipDeleteFailed: 'Could not delete the brush tip from local storage.',

  /** The arming toggle: its label is the name the refusals quote. */
  cloneSourceArm: 'Set source',
  cloneSourceArmTooltip: 'Set the clone source with the next canvas press',
  healSourceArmTooltip: 'Set the healing source with the next canvas press',
  cloneSourceNeeded: 'No source yet',
  healSourceNeeded: 'No source yet',
  /** The Healing hint that used to be the status line; it names the platform's own key. */
  healSourceHint: (platform?: string) => `${altModifierWord(platform)}+click to set source`,
  cloneSourcePicking: 'Click the photo to sample',
  cloneSourceReady: 'Source set',
  healSourceReady: 'Source set',
  cloneSourceInvalid: 'Choose a new source',
  cloneTargetNeeded: 'Choose an unlocked pixel layer',
  cloneMaskTarget: 'Select the layer’s pixels to clone',
  cloneSourceSet: 'Clone source set',
  healSourceSet: 'Heal source set',
  cloneSourceOutside: (sampleMerged: boolean) => sampleMerged
    ? 'Clone source is outside the document.'
    : 'Clone source is outside the active layer.',


  gradientStopColor: (ordinal: number) => `Gradient stop ${ordinal} color`,
  gradientStopPosition: (ordinal: number) => `Gradient stop ${ordinal} position`,
  gradientStopOpacity: (ordinal: number) => `Gradient stop ${ordinal} opacity`,
  deleteGradientStop: (ordinal: number) => `Delete gradient stop ${ordinal}`,
  deleteGradientStopTooltip: 'Delete stop',
  gradientMinimumStops: 'A gradient needs at least 2 stops',
  resetGradient: 'Reset gradient',
  gradientColorModes: [
    { value: 'fg-bg', label: 'Foreground to background' },
    { value: 'fg-transparent', label: 'Foreground to transparent' },
    { value: 'custom', label: 'Custom colors' },
  ],
  /** Select by (Magic Wand) and Fill by (Bucket): the values are stored tool options, only the labels are copy. */
  selectCriteria: [
    { value: 'composite', label: 'Composite' },
    { value: 'red', label: 'Red' },
    { value: 'green', label: 'Green' },
    { value: 'blue', label: 'Blue' },
    { value: 'alpha', label: 'Transparency' },
    { value: 'hue', label: 'Hue' },
    { value: 'saturation', label: 'Saturation' },
    { value: 'value', label: 'Brightness' },
  ],
  blurSharpenModes: [
    { value: 'blur', label: 'Blur', tooltip: 'Soften detail' },
    { value: 'sharpen', label: 'Sharpen', tooltip: 'Bring out detail' },
  ],
  spongeModes: [
    { value: 'saturate', label: 'Saturate', tooltip: 'Add color' },
    { value: 'desaturate', label: 'Desaturate', tooltip: 'Remove color' },
  ],
  /** Alt is read at the press (`liquifyStrokeOptions`), so each mode that has an opposite names it here. */
  liquifyModes: (platform?: string) => [
    { value: 'push', label: 'Push', tooltip: 'Push pixels along the drag' },
    { value: 'grow', label: 'Grow', tooltip: `Swell pixels out from the brush center; hold ${altModifierWord(platform)} to shrink` },
    { value: 'shrink', label: 'Shrink', tooltip: `Pinch pixels in to the brush center; hold ${altModifierWord(platform)} to grow` },
    { value: 'twirl', label: 'Twirl', tooltip: `Turn pixels counterclockwise; hold ${altModifierWord(platform)} to turn clockwise` },
  ],
  /** Holds the Hardness slot while an image tip is chosen. */
  tipEdgePill: { label: 'Edge comes from the tip', tooltip: 'Image tips have their own edge; Hardness applies to the round tip only' },
  pickerGuide: 'Color Picker: click fills the selected swatch; Alt fills the opposite swatch, using the selected source and sample area.',

  /** Why a Clone drag painted nothing: no source point is set yet. */
  cloneSourceRefusal: `Set the clone source first — ${CLONE_SOURCE_ROUTES}.`,
  /** Above the automatic diameter, healing needs a source the user checked. */
  healCheckedSourceRefusal: `Healing brushes above ${HEAL_AUTOMATIC_MAX_DIAMETER} px need a checked source — ${CLONE_SOURCE_ROUTES}.`,
  healBoundedSourceRefusal: `Spot Healing couldn’t find a source here. Try a smaller brush, or ${CLONE_SOURCE_ROUTES}.`,
  healNoSourceRoom: `There’s no room for an automatic source here. Try another spot, or ${CLONE_SOURCE_ROUTES}.`,
  healOpaqueSourceRefusal: 'Choose a source with solid pixels around the brush.',
  healEdgeCapacity: (diameter: number) => `Up to ${diameter} px here`,
  healEdgeTooClose: 'Move inward',
  healEdgeRefusal: 'Healing needs more room at this edge. Move inward or use a smaller brush.',
  healEdgeNoRoom: 'Healing needs more room at this edge. Move the brush inward.',
  healEdgeSampledNoRoom: 'Healing needs more room. Move inward or set a source farther from the edge.',
  healUseFittingSize: (diameter: number) => `Use ${diameter} px`,

  healModeLabel: 'Healing mode',
  healAutomaticLabel: 'Spot Healing',
  healSampledLabel: 'Sampled',
  healSourceRequired: `Choose a source — ${CLONE_SOURCE_ROUTES}.`,
  healRecipeTooltip: `Drag to heal with overlapping dabs in one undoable stroke. Spot Healing finds surrounding texture automatically up to ${HEAL_AUTOMATIC_MAX_DIAMETER} px; ${CLONE_SOURCE_ROUTES} to pin a source that follows the stroke. The brush copies source texture but blends its tone into the surrounding pixels for a seamless repair.`,

  /**
   * Inline tooltips follow one rule: a single phrase in plain words, no final period, no engine names.
   * Longer guide text (several sentences) keeps its periods.
   */
  blurSharpenRateTooltip: 'How much each stroke blurs or sharpens',
  smudgeRateTooltip: 'How far each stroke drags color',
  liquifySizeTooltip: 'Diameter of the liquify brush, in pixels',
  liquifyStrengthTooltip: 'How strongly each pass warps the pixels',
  /** Stands where the color swatches would be, so the refusal is on screen before the drag. */
  shapeNeedsPaint: 'Turn on Fill or Stroke to draw',
  shapeCornerRadiusTooltip: 'Corner radius in pixels, up to half the shape’s shorter side',
  vectorStrokeWidthTooltip: 'Stroke width in pixels, centered on the path',
  brushTipsHeading: 'Brush tips',
  noDocumentRegion: 'Tool options unavailable without a document',
  ready: 'Ready',
  /** Caption before the bare width × height figure Move and Free Transform show after their position fields. */
  geometrySizeCaption: 'Size',
  altModifier: altModifierWord,
  directSelectGuide: (platform?: string) =>
    `Drag an anchor or its handles on the active shape or path layer. ${altModifierWord(platform)}-drag breaks a tangent, Arrows nudge the selected anchor and Shift+Arrows nudge by 10 px. Select a shape or path layer to begin.`,
} as const;
