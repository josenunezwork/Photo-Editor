import { countNoun } from '@/lib/shell/copyFormat';

/** Copy for the Color panel's Essentials "More" disclosure and the one-line empty sections inside it. */
export const COLOR_PANEL_MORE_COPY = {
  label: 'More',
  regionLabel: 'More color controls',
  contents: 'RGB and HSV fields, contrast, captured-color comparison, pinned readouts, and palettes',
  pinnedEmpty: 'Use the Color Picker on the canvas, then pin its last readout here.',
  pinnedSnapshotNote: 'Pinned readouts are saved snapshots. They do not resample when the canvas changes.',
} as const;

export interface ColorPanelMoreSummaryInput {
  readonly lastPickHex: string | null;
  readonly pinnedCount: number;
  readonly savedCount: number;
}

/**
 * The closed disclosure's one-line summary: what is waiting inside, so a canvas pick or a saved
 * palette is never hidden without a trace. Empty when there is nothing to report.
 */
export function colorPanelMoreSummary({ lastPickHex, pinnedCount, savedCount }: ColorPanelMoreSummaryInput): string {
  const parts: string[] = [];
  if (lastPickHex) parts.push('Last pick ' + lastPickHex.toUpperCase());
  if (pinnedCount > 0) parts.push(countNoun(pinnedCount, 'pinned readout'));
  if (savedCount > 0) parts.push(countNoun(savedCount, 'saved color'));
  return parts.join(' · ');
}
