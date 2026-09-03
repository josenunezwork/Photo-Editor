import { normalizeHexColor } from '@/lib/color/color';
import { experienceModeOption, type ExperienceMode } from '@/lib/shell/experienceMode';

export interface PreferencesSummaryInput {
  backgroundColor: string;
  canResetWorkspace: boolean;
  experienceMode: ExperienceMode;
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
  experienceMode,
  foregroundColor,
  showPanels,
  showPixelGrid,
  showRulers,
}: PreferencesSummaryInput): string {
  return [
    experienceModeOption(experienceMode).label + ' workspace',
    'Rulers ' + (showRulers ? 'on' : 'off'),
    'Pixel grid ' + (showPixelGrid ? 'on' : 'off'),
    'Panels ' + (showPanels ? 'shown' : 'hidden'),
    colorPart('FG', foregroundColor) + ' / ' + colorPart('BG', backgroundColor),
    canResetWorkspace ? 'Reset available' : 'Workspace default',
  ].join(' · ');
}
