import type { ToolOptionsState } from '@/model/EditorValueTypes';
import type { GradientStop } from '@/model/ToolValueTypes';
import { GRADIENT_PRESETS, instantiateGradientPreset } from '@/tools/paint/gradientPresets';

/** The three makings of a gradient, as the options row and the menus call them. */
export const GRADIENT_COLOR_MODES = [
  { value: 'fg-bg', label: 'Foreground to background' },
  { value: 'fg-transparent', label: 'Foreground to transparent' },
  { value: 'custom', label: 'Custom colors' },
] as const;

/** A gradient that one press takes: the two made of the front and back color, the person's own, then the ready ones. */
export interface GradientChoice {
  readonly id: string;
  readonly name: string;
  readonly mode: ToolOptionsState['gradientColorMode'];
  readonly stops?: readonly Omit<GradientStop, 'id'>[];
}
type GradientOptions = Pick<ToolOptionsState, 'gradientColorMode' | 'gradientStops'>;
type Ramp = NonNullable<GradientChoice['stops']>;

/** Stop ids differ on every apply, so a ready gradient is recognized by what it paints. */
export function sameRamp(a: Ramp, b: Ramp): boolean {
  return a.length === b.length && a.every((stop, index) => {
    const other = b[index]!;
    return stop.offset === other.offset && stop.opacity === other.opacity && stop.color.toLowerCase() === other.color.toLowerCase();
  });
}

/** The colors a person set by hand, kept while ready gradients are tried on: those take the same place in the options. */
let ownStops: readonly GradientStop[] | null = null;

export function gradientChoices({ gradientStops }: GradientOptions): GradientChoice[] {
  if (!GRADIENT_PRESETS.some(({ stops }) => sameRamp(stops, gradientStops))) ownStops = gradientStops;
  return [
    ...GRADIENT_COLOR_MODES.flatMap(({ label, value }) => value === 'custom' && !ownStops ? [] : [{ id: value, name: label, mode: value, ...(value === 'custom' && ownStops ? { stops: ownStops } : {}) }]),
    ...GRADIENT_PRESETS.map(({ id, label, stops }) => ({ id, name: label, mode: 'custom' as const, stops })),
  ];
}

export function currentGradient(choices: readonly GradientChoice[], { gradientColorMode, gradientStops }: GradientOptions): string {
  return gradientColorMode === 'custom' ? choices.find(({ stops }) => stops && sameRamp(stops, gradientStops))?.id ?? '' : gradientColorMode;
}

export function chooseGradient({ id, mode, stops }: GradientChoice): Partial<GradientOptions> {
  const ready = GRADIENT_PRESETS.find((preset) => preset.id === id);
  if (ready) return { gradientColorMode: mode, gradientStops: instantiateGradientPreset(ready) };
  return stops ? { gradientColorMode: mode, gradientStops: stops.map((stop, index) => ({ id: 'gradient-own-' + index.toString(), ...stop })) } : { gradientColorMode: mode };
}

/** Photoshop's comma and period with the Gradient tool: the one before or after, round again at the ends; with Shift the first or last. */
export function steppedGradient(options: GradientOptions, direction: -1 | 1, toEnd: boolean): Partial<GradientOptions> {
  const choices = gradientChoices(options);
  const at = choices.findIndex(({ id }) => id === currentGradient(choices, options));
  const next = toEnd ? (direction < 0 ? 0 : choices.length - 1) : (Math.max(0, at) + direction + choices.length) % choices.length;
  return chooseGradient(choices[next]!);
}
