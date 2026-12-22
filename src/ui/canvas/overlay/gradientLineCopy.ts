import type { GradientShape } from '@/model/ToolValueTypes';

export const gradientLineCopy = {
  region: 'Gradient on the canvas',
  instructions: 'Arrow keys move the focused handle. Enter opens its color, if it has one. Delete removes a color stop. Esc finishes.',
  start: (shape: GradientShape) => shape === 'linear' ? 'Gradient start' : 'Gradient center',
  end: (shape: GradientShape) => shape === 'radial' || shape === 'reflected' ? 'Gradient edge' : 'Gradient end',
  stop: (ordinal: number, offset: number) => `Color stop ${ordinal.toString()}, ${Math.round(offset * 100).toString()}%`,
  addStop: 'Add a color stop',
  colorPicker: (label: string) => `${label} color`,
} as const;
