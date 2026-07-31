/** Shared value-only tool contracts. Tool implementations must not own these UI/state shapes. */
export type SelectCriterion = 'composite' | 'red' | 'green' | 'blue' | 'alpha' | 'hue' | 'saturation' | 'value';

export type LiquifyMode = 'push' | 'grow' | 'shrink' | 'twirl';

export type GradientShape = 'linear' | 'radial' | 'conical' | 'reflected';
export type GradientColorMode = 'fg-bg' | 'fg-transparent' | 'custom';
export type GradientBlendSpace = 'perceptual' | 'linear';

export interface GradientStop {
  id: string;
  /** Normalized position along the ramp. */
  offset: number;
  color: string;
  opacity: number;
}
