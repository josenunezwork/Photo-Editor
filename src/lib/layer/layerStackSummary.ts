import { getLayerChildren, getLayerDepth, flattenLayerTreeTopDown, type Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';

import { layerRowMetaText, layerTypeLabel } from './layerMeta';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export interface LayerStackSummaryPayload {
  layerCount: number;
  rowCount: number;
  successMessage: string;
  text: string;
}

export type LayerStackStatusChipId = 'visible' | 'hidden' | 'groups' | 'text';

export interface LayerStackStatusChip {
  id: LayerStackStatusChipId;
  label: string;
  tooltip: string;
  value: string;
}

export interface LayerStackStatusMeta {
  ariaLabel: string;
  chips: readonly LayerStackStatusChip[];
  tooltip: string;
}

export interface LayerStackSummaryScope {
  label: string;
  layers: readonly Layer[];
}

export interface LayerStackSummaryOptions {
  scope?: LayerStackSummaryScope;
}

export interface LayerStackSummaryCopyMeta {
  ariaLabel: string;
  tooltip: string;
}

export function layerStackSummaryPayload(document: Document, options: LayerStackSummaryOptions = {}): LayerStackSummaryPayload {
  const rows = options.scope?.layers ?? flattenLayerTreeTopDown(document);
  const scopeLabel = options.scope?.label.trim();
  const activeLayer = activeLayerOf(document);
  const rowLines = rows.length > 0
    ? rows.map((layer, index) => layerStackSummaryRow(document, layer, index))
    : ['No layer rows match the active filters.'];
  const stats = layerStackStats(document.layers);

  return {
    layerCount: document.layers.length,
    rowCount: rows.length,
    successMessage: layerStackSummarySuccessMessage(document.layers.length, options.scope?.layers.length),
    text: [
      'Layer stack summary',
      'Document: ' + document.name,
      'Canvas: ' + dimensionText(document.width, document.height),
      'Total layers: ' + document.layers.length.toString(),
      'Visible layers: ' + stats.visibleCount.toString(),
      'Hidden layers: ' + stats.hiddenCount.toString(),
      'Locked layers: ' + stats.lockedCount.toString(),
      'Groups: ' + stats.groupCount.toString(),
      'Collapsed groups: ' + stats.collapsedGroupCount.toString(),
      'Text layers: ' + stats.textCount.toString(),
      'Adjustment layers: ' + stats.adjustmentCount.toString(),
      'Active layer: ' + (activeLayer?.name ?? 'None'),
      ...(scopeLabel ? ['Stack scope: ' + scopeLabel] : []),
      '',
      'Layers',
      ...rowLines,
    ].join('\n'),
  };
}

function layerStackSummaryRow(document: Document, layer: Layer, index: number): string {
  const depth = getLayerDepth(document, layer);
  const indent = '  '.repeat(depth);
  const groupChildCount = layer.type === 'group' ? getLayerChildren(document, layer.id).length : undefined;
  const state = [
    layer.visible ? 'Visible' : 'Hidden',
    layer.locked ? 'Locked' : 'Unlocked',
    layer.type === 'group' ? (layer.collapsed ? 'Collapsed' : 'Expanded') : '',
    layer.id === document.activeLayerId ? 'Active' : '',
  ].filter(Boolean).join(', ');

  return (
    (index + 1).toString() + '. ' +
    indent +
    layer.name +
    ' (' + layerTypeLabel(layer) + ') - ' +
    state +
    ' - ' +
    layerRowMetaText(layer, groupChildCount)
  );
}

export function layerStackStats(layers: readonly Layer[]): {
  adjustmentCount: number;
  collapsedGroupCount: number;
  groupCount: number;
  hiddenCount: number;
  lockedCount: number;
  textCount: number;
  visibleCount: number;
} {
  let adjustmentCount = 0;
  let collapsedGroupCount = 0;
  let groupCount = 0;
  let hiddenCount = 0;
  let lockedCount = 0;
  let textCount = 0;
  let visibleCount = 0;

  for (const layer of layers) {
    if (layer.type === 'adjustment') adjustmentCount += 1;
    if (layer.type === 'group') {
      groupCount += 1;
      if (layer.collapsed) collapsedGroupCount += 1;
    }
    if (layer.locked) lockedCount += 1;
    if (layer.text) textCount += 1;
    if (layer.visible) {
      visibleCount += 1;
    } else {
      hiddenCount += 1;
    }
  }

  return { adjustmentCount, collapsedGroupCount, groupCount, hiddenCount, lockedCount, textCount, visibleCount };
}

function layerStackSummarySuccessMessage(layerCount: number, scopedRowCount?: number): string {
  if (typeof scopedRowCount === 'number') {
    return 'Copied filtered layer stack summary (' + countNoun(scopedRowCount, 'row') + ').';
  }

  return 'Copied layer stack summary (' + countNoun(layerCount, 'layer') + ').';
}
