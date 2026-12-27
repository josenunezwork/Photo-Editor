/** What Trim and Fill let a person choose. The windows and the commands that carry values read the same lists. */

export type TrimBasis = 'bottom-right' | 'top-left' | 'transparent';
export const TRIM_BASES: readonly TrimBasis[] = ['transparent', 'top-left', 'bottom-right'];
export const TRIM_TOLERANCE = { max: 100, min: 0 } as const;

export type FillWith = 'background' | 'black' | 'color' | 'content-aware' | 'foreground' | 'gray' | 'white';
export type FillBlend = 'multiply' | 'normal' | 'screen';
export const FILL_WITH: readonly FillWith[] = ['content-aware', 'foreground', 'background', 'black', 'white', 'gray', 'color'];
export const FILL_BLENDS: ReadonlyArray<{ label: string; value: FillBlend }> = [
  { label: 'Normal', value: 'normal' }, { label: 'Multiply', value: 'multiply' }, { label: 'Screen', value: 'screen' },
];
export const FILL_OPACITY = { max: 100, min: 1 } as const;
