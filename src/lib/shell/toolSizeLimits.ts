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
 * `toolStatus.ts` re-exports these beside the slider's meta; the start-up keymap
 * imports them from here so it does not carry the tool bar's copy.
 */
export const BRUSH_SIZE_MIN = 1;
export const BRUSH_SIZE_MAX = 1000;

/** Liquify's own brush range, shared by its Size slider and the `[`/`]` keys. */
export const LIQUIFY_SIZE_MIN = 10;
export const LIQUIFY_SIZE_MAX = 512;
