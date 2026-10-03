import { countNoun } from '@/lib/shell/copyFormat';

export const RAMP_EDITOR_COPY = {
  title: 'Edit Gradient Map Ramp',
  description: 'Compose a detached ramp, then apply it as one edit. These strips preview the ramp, not the edited image. Opacity changes output coverage.',
  original: 'Original Ramp',
  candidate: 'Candidate Ramp',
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
  cancel: 'Close Ramp Review',
  invalid: 'Enter positions and opacity from 0 to 1, and a six-digit hex color beginning with #.',
  addHelp: 'Add Stop copies the selected stop’s color and opacity at the entered position. Stops at the same position keep their order.',
  limits: 'Keep at least two stops and at most thirty-two.',
  unavailable: 'This review has finished or is no longer current. Close it before starting another review.',
} as const;

export function rampStopLabel(index: number): string { return `Stop ${index + 1}`; }
export function rampStopCount(count: number): string { return countNoun(count, 'stop'); }
