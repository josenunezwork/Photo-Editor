import { LayerStackSummaryCopyMeta, layerStackStats } from '@/lib/layer/layerStackSummary';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Layer } from '@/model/Layer';

/** What is in the stack, in one line. */
export function layerStackStatusText(layers: readonly Layer[]): string {
  if (layers.length === 0) return 'No layers in this document';
  const stats = layerStackStats(layers);
  return [
    countNoun(layers.length, 'layer'),
    ...(stats.hiddenCount > 0 ? [stats.hiddenCount.toString() + ' hidden'] : []),
    ...(stats.lockedCount > 0 ? [stats.lockedCount.toString() + ' locked'] : []),
    ...(stats.groupCount > 0 ? [countNoun(stats.groupCount, 'group')] : []),
    ...(stats.textCount > 0 ? [countNoun(stats.textCount, 'text layer')] : []),
    ...(stats.adjustmentCount > 0 ? [countNoun(stats.adjustmentCount, 'adjustment layer')] : []),
  ].join(', ');
}

export function layerStackSummaryCopyMeta(hasDocument: boolean, filtered = false): LayerStackSummaryCopyMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to copy layer stack summary',
      tooltip: 'Open or create a document to copy layer stack summary',
    };
  }

  return {
    ariaLabel: filtered ? 'Copy filtered layer stack summary' : 'Copy layer stack summary',
    tooltip: filtered ? 'Copy filtered layer stack summary for handoff notes' : 'Copy layer stack summary for handoff notes',
  };
}
