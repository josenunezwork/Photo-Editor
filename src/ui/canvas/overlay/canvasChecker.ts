/** The canvas's own transparency squares (`checker` in `common.ts`): cells of these two greys, counted from its top left. */
export const CHECKER_CELL = 8;
export const CHECKER_DARK = 46;
export const CHECKER_LIGHT = 58;

const grey = (value: number): string => `rgb(${value.toString()} ${value.toString()} ${value.toString()})`;

/** The same squares as a CSS background, for a see-through picture that stands at this place where a canvas does or could. */
export const canvasCheckerAt = (left: number, top: number) => ({
  backgroundImage: `repeating-conic-gradient(${grey(CHECKER_LIGHT)} 0 25%, ${grey(CHECKER_DARK)} 0 50%)`,
  backgroundPosition: `${(-left).toString()}px ${(-top).toString()}px`,
  backgroundSize: `${(CHECKER_CELL * 2).toString()}px ${(CHECKER_CELL * 2).toString()}px`,
});
