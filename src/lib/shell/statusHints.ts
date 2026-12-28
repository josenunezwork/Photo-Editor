import type { LassoMode, MarqueeStyle, ToolId, TransformMode } from '@/model/EditorValueTypes';
import type { SelectionCombineMode } from '@/model/Selection';
import type { BlendMode } from '@/model/types';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';

type StatusHintLayerType = 'adjustment' | 'group' | 'raster';

export interface StatusHintLayer {
  locked: boolean;
  /** Its clear areas are locked: what would erase paints the background color. */
  transparencyLocked?: boolean;
  type: StatusHintLayerType;
  /**
   * Whether the layer carries vector content. `type` cannot answer this: a text
   * or shape layer is `type: 'raster'` with a sidecar, so the Direct Selection
   * hint promised its gesture on every layer in the document. Optional and
   * false by default, which keeps every caller that predates it byte-identical.
   */
  vector?: boolean;
  /** Whether the layer is words the Text tool frames; optional like `vector`. */
  text?: boolean;
}

export interface StatusHintContext {
  activeLayer: StatusHintLayer | null;
  editingMask: boolean;
  /** `off` when the mask being painted is disabled. Optional so callers without a mask to describe keep the plain mask hint. */
  maskState?: 'off';
  hasDocument: boolean;
  hasSelection: boolean;
  /**
   * Quick mask reroutes brush, pencil and eraser to the selection mask and
   * refuses nine other raster tools. Optional and false by default so every
   * caller that has not been taught about it keeps its exact hint.
   */
  quickMaskActive?: boolean;
  /**
   * The reason the canvas would refuse a press with this tool, as its cursor
   * and pointer readout say it (`toolPressBlock`), or null. A hint must never
   * promise a stroke the press refuses. Optional so callers without a document
   * view keep their exact hint.
   */
  pressRefusal?: (tool: ToolId) => string | null;
  transformMode?: TransformMode;
  /** Free Transform holds a group or several selected layers; `pressRefusal` answers when none of them can move. */
  transformsSet?: boolean;
  /** The active layer is a photo in a frame, or the frame around one. */
  photoInFrame?: boolean;
  /** Select > Transform Selection has the canvas, whatever the tool. */
  transformingSelection?: boolean;
  findingSpecks?: boolean;
  findingCables?: boolean;
  changingWords?: 'closed' | 'picking' | 'editing';
  /** True while a rotate drag is held: the idle hint would still tell the person to drag a corner. */
  transformRotating?: boolean;
  /**
   * Lasso's active mode. Polygon mode builds points by clicking rather than
   * dragging; optional so callers that do not track lasso mode keep the
   * generic selection hint.
   */
  lassoMode?: LassoMode;
  /** True when Steady is on for the active tool. */
  steady?: boolean;
  /** Brush blend mode; Color mode tints within an edge when Steady is on. */
  paintBlendMode?: BlendMode;
  /** Marquee's style (Fixed size places instead of drawing); optional like `lassoMode`. */
  marqueeStyle?: MarqueeStyle;
  /** The options bar's stored combine mode; only New lets a drag inside move the outline. */
  selectionMode?: SelectionCombineMode;
  /** Healing is on Sampled, so it needs a source. Absent describes Spot Healing, the default. */
  healSampled?: boolean;
  /** This document has a Clone and Healing source. Absent describes how to set one. */
  retouchSourceSet?: boolean;
  /** The step marked for the History Brush. Absent describes the photo as it was opened, the default. */
  historyStep?: string | null;
  /**
   * Ask's Point or Brush marking mode, as the Ask area state names it. While it
   * is armed the canvas sends every click or drag to Ask whatever the active
   * tool, so the hint says what Ask will do instead of describing the tool.
   * Optional and idle by default so every caller that predates it keeps its
   * exact hint.
   */
  askAreaToolMode?: AskAreaHintMode;
  /**
   * What Ask's object finder is doing: downloading its model (the first mark
   * on this device), starting it, finding the object a Point click named, or
   * none of these.
   */
  askAreaFinder?: AskAreaFinderState;
  /** An Ask area is already marked on this photo, so a modifier drag in Brush takes away from it. */
  askAreaHasMark?: boolean;
}

/** Ask's area marking mode; the same union as the Ask area state's tool mode. */
export type AskAreaHintMode = 'idle' | 'point' | 'brush';

/** Ask's object finder: `downloading` only while bytes come over the net, `preparing` while it starts from this device. */
export type AskAreaFinderState = 'ready' | 'finding' | 'downloading' | 'preparing';

export interface ToolTooltipMeta {
  ariaLabel: string;
  hint: string;
  label: string;
  shortcut: string;
}

export interface StatusHintMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export { altKeyName } from '@/lib/shell/shortcutLabels';

/**
 * The one sentence that explains a refused quick-mask gesture.
 *
 * The canvas shows it as a toast, once per session. The hint and every tool
 * tooltip now say the same thing for as long as the mode is on, which is the
 * only persistent naming of quick mask below 1440 px: the status bar's
 * `Target: Quick Mask` field is gated there, and quick mask replaces the
 * marching ants with a tint, so nothing else on screen says the stroke will
 * land on the selection.
 */
export const QUICK_MASK_REFUSAL_HINT =
  'Quick mask is on: brush, pencil, and eraser paint the selection mask. Leave quick mask ('
  + shortcutGlyphLabel(SHORTCUTS.quickMask)
  + ') to use this tool.';

/**
 * Refuses a layer pixel edit (Delete, the fill keys, Cut, menu fills and baked
 * filters) while quick mask is on. Shown on every refusal, unlike the once-per-session
 * tool hint, because each press is a deliberate command that would otherwise do nothing.
 */
export const QUICK_MASK_LAYER_EDIT_REFUSAL =
  'Quick mask is on, so this would change the layer instead of the selection. Leave quick mask ('
  + shortcutGlyphLabel(SHORTCUTS.quickMask)
  + ') first.';

/** The Gradient target requirement, shared by the persistent hint and refusal toast. */
export const GRADIENT_TARGET_REQUIRED_HINT = 'Select an unlocked pixel layer or its mask before using Gradient.';
export const GRADIENT_TARGET_REQUIRED_TOAST = GRADIENT_TARGET_REQUIRED_HINT;

