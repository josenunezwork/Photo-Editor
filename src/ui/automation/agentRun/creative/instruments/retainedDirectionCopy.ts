import type { CreativeDirectionIdV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

export const CREATIVE_DIRECTION_LABELS: Readonly<Record<CreativeDirectionIdV1, string>> = Object.freeze({
  'warm-color': 'Warmer Color',
  'tonal-contrast': 'Tonal Contrast',
  'soft-detail': 'Softer Detail',
});
export const CREATIVE_RETAINED_DIRECTION_COPY = Object.freeze({
  title: 'Explore Directions',
  reference: 'Original Reference',
  scope: 'These directions treat the whole photo. Choosing a new reference starts a new session.',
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
