import { normalizeHexColor } from './color';

export interface PreferencesSummaryInput {
  backgroundColor: string;
  canResetWorkspace: boolean;
  foregroundColor: string;
  showPanels: boolean;
  showPixelGrid: boolean;
  showRulers: boolean;
}

function colorPart(label: string, color: string): string {
  const normalized = normalizeHexColor(color);

  return label + ' ' + (normalized ? normalized.toUpperCase() : 'Invalid');
}

export function preferencesSummary({
  backgroundColor,
  canResetWorkspace,
  foregroundColor,
  showPanels,
  showPixelGrid,
  showRulers,
}: PreferencesSummaryInput): string {
  return [
    'Rulers ' + (showRulers ? 'on' : 'off'),
    'Pixel grid ' + (showPixelGrid ? 'on' : 'off'),
    'Panels ' + (showPanels ? 'shown' : 'hidden'),
    colorPart('FG', foregroundColor) + ' / ' + colorPart('BG', backgroundColor),
    canResetWorkspace ? 'Reset available' : 'Workspace default',
  ].join(' · ');
}
