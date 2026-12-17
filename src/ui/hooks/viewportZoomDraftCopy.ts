import { ZOOM_PERCENT_MAX, ZOOM_PERCENT_MIN } from '@/lib/shell/viewportZoom';

export const viewportZoomDraftCopy = {
  retired: 'View changed. Enter a new zoom value.',
  refused: 'Could not confirm zoom. Enter a new value.',
  invalid: 'Enter a complete zoom percentage.',
  clamped: (appliedPercent: number) => `Zoom is ${ZOOM_PERCENT_MIN}–${ZOOM_PERCENT_MAX}%; set to ${appliedPercent}%.`,
} as const;
