import { SHORTCUTS } from '@/lib/shell/keymap';

export const viewOptionsCopy = {
  zoomTo: 'Zoom to',
  fit: 'Fit',
  fitTooltip: `Show the whole photo (${SHORTCUTS.fit})`,
  actual: '100%',
  actualTooltip: `One photo pixel on each screen pixel (${SHORTCUTS.actualSize})`,
  double: '200%',
  doubleTooltip: 'Look closer, twice actual size',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
} as const;
