/** The canvas's own transparency squares (`checker` in `common.ts`): cells of two greys of the appearance, counted from its top left. */
export const CHECKER_CELL = 8;
export const CHECKER_DARK = 'var(--canvas-checker-dark)';
export const CHECKER_LIGHT = 'var(--canvas-checker-light)';

/** The same squares as a CSS background, for a see-through picture that stands at this place where a canvas does or could. */
export const canvasCheckerAt = (left: number, top: number) => ({
  backgroundImage: `repeating-conic-gradient(${CHECKER_LIGHT} 0 25%, ${CHECKER_DARK} 0 50%)`,
  backgroundPosition: `${(-left).toString()}px ${(-top).toString()}px`,
  backgroundSize: `${(CHECKER_CELL * 2).toString()}px ${(CHECKER_CELL * 2).toString()}px`,
});
