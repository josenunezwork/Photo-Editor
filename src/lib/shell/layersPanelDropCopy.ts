import { countNoun } from '@/lib/shell/copyFormat';

/**
 * Notice shown when multiple openable files are dropped onto the Layers list,
 * which places or opens only the first one.
 */
export function layersPanelExtraDroppedFilesMessage(
  openableCount: number,
  mode: 'place' | 'open' = 'place'
): string {
  const total = Number.isFinite(openableCount) ? Math.max(2, Math.floor(openableCount)) : 2;
  const leftOut = total - 1;
  const verb = mode === 'place' ? 'Placed' : 'Opened';
  const retry = leftOut === 1
    ? 'Drop it on its own, or onto the canvas.'
    : 'Drop them one at a time, or onto the canvas.';
  return `${verb} 1 of ${total.toString()} — ${countNoun(leftOut, 'file')} left out. ${retry}`;
}
