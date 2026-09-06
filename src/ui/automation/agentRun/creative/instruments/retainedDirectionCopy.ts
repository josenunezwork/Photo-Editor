import type { CreativeDirectionIdV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

export const CREATIVE_DIRECTION_LABELS: Readonly<Record<CreativeDirectionIdV1, string>> = Object.freeze({
  'warm-color': 'Warmer Color',
  'tonal-contrast': 'Tonal Contrast',
  'soft-detail': 'Softer Detail',
});
export const CREATIVE_RETAINED_DIRECTION_COPY = Object.freeze({
  title: 'Explore Directions',
  reference: 'Original Reference',
  returnToPreview: 'Return to Preview',
  findDirections: 'Find Local Directions',
  screening: 'Checking which directions visibly change this photo…',
  previewing: 'Showing the selected view…',
  screeningUnavailable: 'Not all directions could be checked. Try again when this preview is ready.',
  partialScreen: 'Only directions with completed image checks are shown.',
  unavailable: 'This direction could not be shown. Try another direction or return to the reference.',
  stale: 'The photo or reference changed. Open directions again from the current view.',
  scope: 'These directions treat the whole photo. Previewing a direction leaves your edits unchanged. Use as New Reference prepares a direction for correction or Keep.',
  retainedTitle: 'Saved in This Session',
  retain: 'Retain Direction',
  remove: 'Remove Direction',
  useReference: 'Use as New Reference',
  capacity: 'Three directions are retained. Remove one to retain another.',
  waiting: 'Preview a direction before retaining it or choosing a new reference.',
  empty: 'No distinct directions are available for this photo.',
  retainedName: (label: string) => `Preview retained ${label.toLowerCase()}`,
  removeName: (label: string) => `Remove ${label.toLowerCase()}`,
});
