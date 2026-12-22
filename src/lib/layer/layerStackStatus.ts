import { LayerStackStatusMeta, LayerStackSummaryCopyMeta, layerStackStats } from '@/lib/layer/layerStackSummary';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Layer } from '@/model/Layer';


export function layerStackStatusMeta(layers: readonly Layer[]): LayerStackStatusMeta {
  const stats = layerStackStats(layers);
  const totalCount = Math.max(0, layers.length);

  if (totalCount === 0) {
    return {
      ariaLabel: 'Layer stack status: no layers',
      chips: [
        { id: 'visible', label: 'Visible', tooltip: 'No visible layers', value: '0/0' },
        { id: 'hidden', label: 'Hidden', tooltip: 'No hidden layers', value: '0' },
        { id: 'groups', label: 'Groups', tooltip: 'No groups', value: '0' },
        { id: 'text', label: 'Text', tooltip: 'No text layers', value: '0' },
      ],
      tooltip: 'No layers in this document',
    };
  }

  const visibleValue = stats.visibleCount.toString() + '/' + totalCount.toString();
  const tooltipParts = [
    countNoun(totalCount, 'layer'),
    countNoun(stats.visibleCount, 'visible layer'),
    countNoun(stats.hiddenCount, 'hidden layer'),
    countNoun(stats.lockedCount, 'locked layer'),
    countNoun(stats.groupCount, 'group'),
    countNoun(stats.collapsedGroupCount, 'collapsed group'),
    countNoun(stats.textCount, 'text layer'),
    countNoun(stats.adjustmentCount, 'adjustment layer'),
  ];

  return {
    ariaLabel: 'Layer stack status: ' + visibleValue + ' visible, ' +
      stats.hiddenCount.toString() + ' hidden, ' +
      countNoun(stats.groupCount, 'group') + ', ' +
      countNoun(stats.textCount, 'text layer'),
    chips: [
      {
        id: 'visible',
        label: 'Visible',
        tooltip: countNoun(stats.visibleCount, 'visible layer') + ' out of ' + countNoun(totalCount, 'layer') + '.',
        value: visibleValue,
      },
      {
        id: 'hidden',
        label: 'Hidden',
        tooltip: countNoun(stats.hiddenCount, 'hidden layer') + '.',
        value: stats.hiddenCount.toString(),
      },
      {
        id: 'groups',
        label: 'Groups',
        tooltip: countNoun(stats.groupCount, 'group') + ', ' + countNoun(stats.collapsedGroupCount, 'collapsed group') + '.',
        value: stats.groupCount.toString(),
      },
      {
        id: 'text',
        label: 'Text',
        tooltip: countNoun(stats.textCount, 'text layer') + '.',
        value: stats.textCount.toString(),
      },
    ],
    tooltip: 'Layer stack: ' + tooltipParts.join(', ') + '.',
  };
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
