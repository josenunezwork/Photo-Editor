import { countNoun } from '@/lib/shell/copyFormat';

export const RAMP_EDITOR_COPY = {
  title: 'Edit Gradient Map Ramp',
  description: 'Edit the ramp, then Apply. The strips show the ramp, not your photo.',
  original: 'Original Ramp',
  candidate: 'New Ramp',
  stopChooser: 'Ramp stops',
  stopLabel: rampStopLabel,
  stopCount: rampStopCount,
  position: 'Position (0–1)',
  opacity: 'Opacity (0–1)',
  hex: 'Hex color',
  color: 'Stop color',
  addPosition: 'New stop position (0–1)',
  add: 'Add Stop',
  remove: 'Remove Stop',
  apply: 'Apply Ramp',
  cancel: 'Cancel',
  invalid: 'Enter positions and opacity from 0 to 1, and a six-digit hex color beginning with #.',
  addHelp: 'Add Stop copies the selected stop’s color and opacity at the entered position. Stops at the same position keep their order.',
  limits: 'Keep at least two stops and at most thirty-two.',
  unavailable: 'This ramp was applied or the effect changed. Cancel, then open it again from Properties.',
} as const;

export function rampStopLabel(index: number): string { return `Stop ${index + 1}`; }
export function rampStopCount(count: number): string { return countNoun(count, 'stop'); }
