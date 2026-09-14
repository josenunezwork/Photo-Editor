import { getLayerChildren, getLayerDepth, flattenLayerTreeTopDown, type Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { vectorLayerKindLabel } from '@/lib/vector/vectorLayer';

import { layerRowMetaText } from './layerMeta';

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
      'Canvas: ' + document.width.toString() + ' x ' + document.height.toString() + ' px',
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

export function layerStackStatusMeta(layers: readonly Layer[]): LayerStackStatusMeta {
  const stats = layerStackStats(layers);
  const totalCount = Math.max(0, layers.length);

  if (totalCount === 0) {
    return {
      ariaLabel: 'Layer stack status: no layers',
      chips: [
        { id: 'visible', label: 'Visible', tooltip: 'No visible layers.', value: '0/0' },
        { id: 'hidden', label: 'Hidden', tooltip: 'No hidden layers.', value: '0' },
        { id: 'groups', label: 'Groups', tooltip: 'No groups.', value: '0' },
        { id: 'text', label: 'Text', tooltip: 'No text layers.', value: '0' },
      ],
      tooltip: 'No layers in this document.',
    };
  }

  const visibleValue = stats.visibleCount.toString() + '/' + totalCount.toString();
  const tooltipParts = [
    layerCountText(totalCount, 'layer'),
    layerCountText(stats.visibleCount, 'visible layer'),
    layerCountText(stats.hiddenCount, 'hidden layer'),
    layerCountText(stats.lockedCount, 'locked layer'),
    layerCountText(stats.groupCount, 'group'),
    layerCountText(stats.collapsedGroupCount, 'collapsed group'),
    layerCountText(stats.textCount, 'text layer'),
    layerCountText(stats.adjustmentCount, 'adjustment layer'),
  ];

  return {
    ariaLabel: 'Layer stack status: ' + visibleValue + ' visible, ' +
      stats.hiddenCount.toString() + ' hidden, ' +
      stats.groupCount.toString() + ' groups, ' +
      stats.textCount.toString() + ' text layers',
    chips: [
      {
        id: 'visible',
        label: 'Visible',
        tooltip: layerCountText(stats.visibleCount, 'visible layer') + ' out of ' + layerCountText(totalCount, 'layer') + '.',
        value: visibleValue,
      },
      {
        id: 'hidden',
        label: 'Hidden',
        tooltip: layerCountText(stats.hiddenCount, 'hidden layer') + '.',
        value: stats.hiddenCount.toString(),
      },
      {
        id: 'groups',
        label: 'Groups',
        tooltip: layerCountText(stats.groupCount, 'group') + ', ' + layerCountText(stats.collapsedGroupCount, 'collapsed group') + '.',
        value: stats.groupCount.toString(),
      },
      {
        id: 'text',
        label: 'Text',
        tooltip: layerCountText(stats.textCount, 'text layer') + '.',
        value: stats.textCount.toString(),
      },
    ],
    tooltip: 'Layer stack: ' + tooltipParts.join(', ') + '.',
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
    ' (' + layerStackLayerTypeLabel(layer) + ') - ' +
    state +
    ' - ' +
    layerRowMetaText(layer, groupChildCount)
  );
}

function layerStackLayerTypeLabel(layer: Layer): string {
  if (layer.text) {
    return 'Text layer';
  }

  if (layer.vector) {
    return vectorLayerKindLabel(layer.vector);
  }

  if (layer.type === 'group') {
    return 'Group layer';
  }

  if (layer.type === 'adjustment') {
    return 'Adjustment layer';
  }

  return 'Raster layer';
}

function layerStackStats(layers: readonly Layer[]): {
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

function layerCountText(count: number, singular: string): string {
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return safeCount.toString() + ' ' + (safeCount === 1 ? singular : singular + 's');
}

function layerStackSummarySuccessMessage(layerCount: number, scopedRowCount?: number): string {
  if (typeof scopedRowCount === 'number') {
    return 'Copied filtered layer stack summary (' + scopedRowCount.toString() + ' ' + (scopedRowCount === 1 ? 'row' : 'rows') + ').';
  }

  return 'Copied layer stack summary (' + layerCount.toString() + ' ' + (layerCount === 1 ? 'layer' : 'layers') + ').';
}
