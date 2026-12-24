import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';

/**
 * The one brush-size range, shared by the `[`/`]` keys and the Size slider.
 *
 * The two must not disagree. Give the keyboard a wider clamp than the Size
 * control and holding `]` — advertised in the hint for every basic-paint and
 * effect-brush tool — walks the store past the slider's end in 10 px steps: the
 * bar then shows a slider pinned at its maximum beside a readout printing a
 * number outside its own range, and one ArrowDown on that readout clamps and
 * silently halves the brush. 1000 is the shared value so 24–50 MP photographs
 * can be painted with 1000 px brushes while keeping the keys and slider aligned.
 * `toolOptionControls.ts` re-exports these beside the slider's meta; the start-up keymap
 * imports them from here so it does not carry the tool bar's copy.
 */
export const BRUSH_SIZE_MIN = 1;
export const BRUSH_SIZE_MAX = 1000;

/** Liquify's own brush range, shared by its Size slider and the `[`/`]` keys. */
export const LIQUIFY_SIZE_MIN = 10;
export const LIQUIFY_SIZE_MAX = 512;

export const QUICK_SELECT_SIZE_MIN = 5;
export const QUICK_SELECT_SIZE_MAX = 1000;

export interface OwnBrushSize {
  readonly option: 'liquifySize' | 'quickSelectSize';
  readonly min: number;
  readonly max: number;
}

/** The brushes that keep a size of their own instead of sharing `brushSize`. */
export function ownBrushSize(activeTool: ToolId): OwnBrushSize | null {
  if (activeTool === 'liquify') return { option: 'liquifySize', min: LIQUIFY_SIZE_MIN, max: LIQUIFY_SIZE_MAX };
  if (activeTool === 'quickSelect') return { option: 'quickSelectSize', min: QUICK_SELECT_SIZE_MIN, max: QUICK_SELECT_SIZE_MAX };
  return null;
}

/** Only where the options bar shows a hardness slider: Liquify and Quick Selection have none, Pencil's edge is locked hard, and an image tip brings its own edge. */
export function brushHasHardness(
  activeTool: ToolId,
  options: Partial<Pick<ToolOptionsState, 'brushTipId' | 'eraserTipId'>>,
): boolean {
  return !(ownBrushSize(activeTool) !== null || activeTool === 'pencil'
    || (activeTool === 'brush' && Boolean(options.brushTipId)) || (activeTool === 'eraser' && Boolean(options.eraserTipId)));
}
