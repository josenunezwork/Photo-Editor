import { HEAL_AUTOMATIC_MAX_DIAMETER } from '@/lib/shell/healReadout';
import { CLONE_SOURCE_ROUTES } from '@/lib/shell/cloneSourceRoutes';
import { GRADIENT_COLOR_MODES } from '@/lib/shell/gradientChoices';
import { SHORTCUTS, shortcutGlyphLabel, shortcutPlatform } from '@/lib/shell/keymap';

import { CORNER_RADIUS_LABEL } from './focusToolOption';
import { paintStrokeCopy } from './paintStrokeCopy';
import type { ToolOptionsGroupId } from './toolOptionsOverflow';


/**
 * A text action in the options bar is a ghost button: no fill or outline until hover, 12 / 500, 28 px
 * (E2-4). On/off buttons (`aria-pressed`) read as pressed with the accent surface, never a grey slab.
 * Written as a literal because Tailwind scans source text.
 */
export const GHOST_OPTION_BUTTON_CLASS =
  'btn btn-ghost focus-ring mo-press h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary';

/** Inside More, a row whose own control prints its name (`moreRowsWithOwnLabel`) sets it in the row's caption column (w-20 and its gap), under the other captions. */
export const MORE_OWN_LABEL_CLASS = '[[data-options-more-own-label]_&]:-ml-[92px] [[data-options-more-own-label]_&]:w-[84px] [[data-options-more-own-label]_&]:pl-0 [[data-options-more-own-label]_&]:text-left';

/** The Mac keyboard labels the key Option; elsewhere it reads Alt. */
function altModifierWord(platform?: string): 'Option' | 'Alt' {
  return shortcutPlatform(platform) === 'mac' ? 'Option' : 'Alt';
}

export const toolOptionsBarCopy = {
  badges: { label: 'Badges', detail: 'Put a price, a discount or a "New" on the photo' },
  ...paintStrokeCopy,
  /** While Ask's Point or Brush has the canvas, the bar names Ask's mode instead of the tool's. */
  askModeLabel: (mode: 'point' | 'brush') => (mode === 'point' ? 'Ask · Point' : 'Ask · Brush'),
  askModeRegion: (mode: 'point' | 'brush') => (mode === 'point' ? 'Ask Point marking' : 'Ask Brush marking'),
  /** Point ends itself on a click, so its button only cancels; Brush ends and keeps what was brushed. */
  askModeEnd: (mode: 'point' | 'brush') => (mode === 'point' ? 'Cancel' : 'Done'),
  maskPaint: 'Mask paint',
  maskHide: 'Hide',
  maskReveal: 'Reveal',
  maskPaintTooltip: (choice: 'Hide' | 'Reveal', black: boolean) => choice + ': paint ' + (black ? 'black' : 'white') + ' (' + SHORTCUTS.swapColors + ' swaps)',
  quickMaskPaint: 'Quick Mask paint',
  quickMaskSelect: 'Select',
  quickMaskRemove: 'Remove',
  quickMaskPaintTooltip: (choice: 'Select' | 'Remove', black: boolean) => (choice === 'Select' ? 'Add to the selection' : 'Take away from the selection')
    + ': paint ' + (black ? 'black' : 'white') + ' (' + SHORTCUTS.swapColors + ' swaps)',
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
   * More rows whose control prints its own name (a SliderField, a CompactNumber or an on/off switch): the left caption stays as an empty column so the controls stay aligned (the row keeps its aria-label).
   */
  moreRowsWithOwnLabel: new Set<ToolOptionsGroupId>([
    'paint-smoothing', 'paint-spacing', 'paint-tip-angle', 'paint-flow', 'paint-opacity', 'paint-hardness',
    'selection-feather', 'wand-feather', 'text-tracking', 'text-line-height', 'text-bend',
    'gradient-reverse', 'gradient-dither', 'wand-edge', 'wand-preview', 'bucket-edge', 'move-align', 'move-size', 'paint-steady', 'selection-steady',
  ]),
  /** For a path drawn with the Pen, and for a shape. */
  textOnPath: {
    label: 'Put Text on This Path',
    tooltip: 'Add words that follow this line',
    notLoaded: 'Put Text on This Path did not load. Check your connection, then try again.',
  },
  /** The colors of the next shape or path. */
  vectorColors: {
    fill: { label: 'Fill color', tooltip: 'Fill of the next shape or path' },
    line: { label: 'Stroke color', tooltip: 'Color of the next line or arrow' },
    stroke: { label: 'Stroke color', tooltip: 'Stroke of the next shape or path' },
  },
  /** With a shape in its frame the same controls change that shape. The steps read as the Adjust panel's do. */
  framedShape: {
    fill: { label: 'Fill', tooltip: 'Fill this shape' },
    fillColor: 'Fill for this shape and the next one',
    radiusTooltip: 'Corner radius of this shape, in pixels',
    stroke: { label: 'Stroke', tooltip: 'Outline this shape' },
    strokeColor: 'Stroke for this shape and the next one',
    widthTooltip: 'Stroke width of this shape, in pixels',
    steps: {
      cornerRadius: 'Edit corner radius',
      fillColor: 'Edit vector fill color',
      fillOff: 'Disable vector fill',
      fillOn: 'Enable vector fill',
      heads: 'Edit arrowheads',
      ready: 'Edit shape',
      strokeColor: 'Edit vector stroke color',
      strokeOff: 'Disable vector stroke',
      strokeOn: 'Enable vector stroke',
      strokeWidth: 'Edit vector stroke width',
    },
  },
  /** The caption and group name each movable group carries inside More. */
  moreGroupLabels: {
    'paint-guide': 'Summary',
    'paint-pressure': 'Pen pressure',
    'paint-source-guide': 'Source',
    'paint-smoothing': 'Smoothing',
    'paint-spacing': 'Spacing',
    'paint-symmetry': 'Symmetry',
    'paint-tip-angle': 'Angle',
    'paint-source-alignment': 'Source',
    'paint-sample-source': 'Sample',
    'paint-retouch-layer': 'Retouch',
    'paint-blend-mode': 'Mode',
    'paint-flow': 'Flow',
    'paint-opacity': 'Opacity',
    'paint-hardness': 'Hardness',
    'paint-steady': 'Steady',
    'text-guide': 'Summary',
    'text-placeholder': 'Placeholder',
    'text-tracking': 'Letter spacing',
    'text-line-height': 'Line height',
    'text-style-preset': 'Style',
    'text-readable': 'Readable',
    'text-bend': 'Bend',
    'text-alignment': 'Alignment',
    'text-emphasis': 'Bold, italic',
    'text-weight': 'Weight',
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
    'quick-select-sample-source': 'Sample',
    'selection-feather': 'Feather',
    'selection-steady': 'Steady',
    'selection-subject': 'Select',
    'magnetic-edge-source': 'Sample',
    'marquee-exact': 'By numbers',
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
    'picker-guide': 'Summary',
    'picker-sample-size': 'Sample size',
    'move-align': 'Align to',
    'move-distribute': 'Distribute',
    'move-size': 'Size of each',
  } satisfies Record<ToolOptionsGroupId, string>,
  quickMaskPaintState: 'Quick Mask · Selection mask',
  quickMaskPausedState: 'Quick Mask · Paused · ' + shortcutGlyphLabel(SHORTCUTS.quickMask),
  exitQuickMask: 'Exit Quick Mask',
  gradientReverseLabel: 'Reverse',
  gradientReverseAria: 'Reverse gradient',
  gradientAddStopHere: 'Click to add a color stop',
  gradientReverseTooltip: 'Swap the start and end colors',
  gradientDitherLabel: 'Dither',
  gradientDitherTooltip: 'Add subtle noise to reduce visible banding in smooth gradients',
  moveAutoSelect: {
    caption: 'Auto-select',
    label: 'Move auto-select',
    turnOn: 'A drag moves the selected layer, wherever it starts',
    turnOff: 'A drag picks up what is under the pointer',
    targets: [
      { value: 'layer', label: 'Layer', tooltip: 'Pick up the layer under the pointer' },
      { value: 'group', label: 'Group', tooltip: 'Pick up the whole group under the pointer' },
    ],
  },
  marqueeSizeCaption: 'Size',
  marqueeSizeLabel: 'Marquee size or ratio',
  marqueeFixedSize: 'Fixed size',
  gradientShapes: [
    { value: 'linear', label: 'Linear' },
    { value: 'radial', label: 'Radial' },
    { value: 'conical', label: 'Conical' },
    { value: 'reflected', label: 'Reflected' },
  ],
  cropStartCanvasAria: 'Reset the crop frame',
  cropStartSelectionAria: 'Start from selection',
  cropStartCanvasHint: 'Back to the whole photo, or as much as the ratio allows, and straight',
  cropStartSelectionHint: 'Frame the box around the selection; the selection itself stays unchanged until Apply',
  cropSelectionUnavailableHint: 'Make a selection to frame the box around it',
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
  cloneSourceArmTooltip: 'The next canvas press sets the source',
  healSourceArmTooltip: 'The next canvas press sets the source',
  cloneSourceNeeded: 'No source yet',
  healSourceNeeded: 'No source yet',
  /** The Healing hint that used to be the status line; it names the platform's own key. */
  healSourceHint: (platform?: string) => `${altModifierWord(platform)}+click to set source`,
  cloneSourcePicking: 'Click to set the source',
  cloneSourceReady: 'Source set',
  healSourceReady: 'Source set',
  cloneSourceInvalid: 'Choose a new source',
  cloneTargetNeeded: 'Choose an unlocked pixel layer',
  retouchLayerName: 'Retouch',
  retouchLayerAction: 'New layer',
  retouchLayerTooltip: 'Retouch on a new empty layer, so the photo stays untouched',
  cloneMaskTarget: 'Select the layer’s pixels to clone',


  gradientStopColor: (ordinal: number) => `Gradient stop ${ordinal} color`,
  gradientStopPosition: (ordinal: number) => `Gradient stop ${ordinal} position`,
  gradientStopOpacity: (ordinal: number) => `Gradient stop ${ordinal} opacity`,
  deleteGradientStop: (ordinal: number) => `Delete gradient stop ${ordinal}`,
  deleteGradientStopTooltip: 'Delete stop',
  gradientMinimumStops: 'A gradient needs at least 2 stops',
  resetGradient: 'Reset gradient',
  gradientColorModes: GRADIENT_COLOR_MODES,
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
  tipEdgePill: { label: 'From the tip', tooltip: 'Image tips have their own edge; Hardness applies to the round tip only' },
  pickerGuide: `Color Picker: click fills the selected swatch; ${altModifierWord()} fills the opposite swatch, using the selected source and sample area.`,


  healModeLabel: 'Healing mode',
  healEdge: { label: 'Always firm', tooltip: 'Spot Healing keeps a firm edge; switch to Sampled to set Hardness' },
  findSpecksLabel: 'Find Specks',
  findSpecksTooltip: 'Rings the dust, lint and small scratches on the photo, to clean in one go',
  healAutomaticShort: 'Spot',
  healAutomaticLabel: 'Spot Healing',
  healAutomaticTooltip: 'Finds matching texture around the spot by itself',
  healSampledLabel: 'Sampled',
  healSampledTooltip: 'Copies texture from a source you set',
  healRecipeTooltip: `Drag to heal with overlapping dabs in one undoable stroke. Spot Healing finds surrounding texture automatically up to ${HEAL_AUTOMATIC_MAX_DIAMETER} px; ${CLONE_SOURCE_ROUTES} to set a source that follows the stroke. The brush copies source texture but blends its tone into the surrounding pixels for a seamless repair.`,

  /**
   * Inline tooltips follow one rule: a single phrase in plain words, no final period, no engine names.
   * Longer guide text (several sentences) keeps its periods.
   */
  blurSharpenRateTooltip: 'How much each stroke blurs or sharpens',
  smudgeRateTooltip: 'How far each stroke drags color',
  liquifySizeTooltip: 'Diameter of the liquify brush, in pixels',
  liquifyStrengthTooltip: 'How strongly each pass warps the pixels',
  quickSelectSizeTooltip: 'Diameter of the selection brush, in pixels',
  /** Stands where the color swatches would be, so the refusal is on screen before the drag. */
  shapeNeedsPaint: 'Needs Fill or Stroke',
  cornerRadiusLabel: CORNER_RADIUS_LABEL,
  shapeCornerRadiusTooltip: 'Corner radius in pixels, up to half the shape’s shorter side',
  vectorStrokeWidthTooltip: 'Stroke width in pixels, centered on the path',
  brushTipsHeading: 'Brush tips',
  brushTipSize: (pixels: number) => `${pixels.toString()} px, as on the photo`,
  noDocumentRegion: 'Tool options unavailable without a document',
  ready: 'Ready',
  /** Caption before the bare width × height figure Move and Free Transform show after their position fields. */
  geometrySizeCaption: 'Size',
  altModifier: altModifierWord,
  directSelectGuide: (platform?: string) =>
    `Drag an anchor or its handles on the active shape or path layer. ${altModifierWord(platform)}-drag breaks a tangent, Arrows nudge the selected anchor and ${shortcutGlyphLabel('Shift+Arrows', platform)} nudge by 10 px. Select a shape or path layer to begin.`,
} as const;
