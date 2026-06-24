import { getLayerAndDescendantIds, type Document } from '@/model/Document';

export interface LayerDeleteSummary {
  body: string;
  confirmLabel: string;
  layerId: string;
  layerName: string;
  title: string;
  totalLayerCount: number;
}

export interface LayerMaskDeleteSummary {
  body: string;
  confirmLabel: string;
  layerId: string;
  layerName: string;
  title: string;
}

export interface LayerMaskApplySummary {
  body: string;
  confirmLabel: string;
  layerId: string;
  layerName: string;
  title: string;
}

function layerWord(count: number): string {
  return count === 1 ? 'layer' : 'layers';
}

export function layerDeleteSummary(document: Document | null, layerId: string | null): LayerDeleteSummary | null {
  if (!document || !layerId) {
    return null;
  }

  const layer = document.layers.find((candidate) => candidate.id === layerId);

  if (!layer) {
    return null;
  }

  const descendantIds = getLayerAndDescendantIds(document, layerId);
  const totalLayerCount = document.layers.filter((candidate) => descendantIds.has(candidate.id)).length;
  const nestedCount = Math.max(0, totalLayerCount - 1);
  const quotedName = '"' + layer.name + '"';

  if (nestedCount > 0) {
    return {
      body:
        'Delete ' +
        quotedName +
        ' and its ' +
        nestedCount.toString() +
        ' nested ' +
        layerWord(nestedCount) +
        '? This can be undone from History.',
      confirmLabel: 'Delete Layers',
      layerId,
      layerName: layer.name,
      title: 'Delete Layer Group',
      totalLayerCount,
    };
  }

  return {
    body: 'Delete ' + quotedName + '? This can be undone from History.',
    confirmLabel: 'Delete Layer',
    layerId,
    layerName: layer.name,
    title: 'Delete Layer',
    totalLayerCount,
  };
}

export function layerMaskDeleteSummary(document: Document | null, layerId: string | null): LayerMaskDeleteSummary | null {
  if (!document || !layerId) {
    return null;
  }

  const layer = document.layers.find((candidate) => candidate.id === layerId);

  if (!layer?.hasMask) {
    return null;
  }

  const quotedName = '"' + layer.name + '"';

  return {
    body: 'Delete the layer mask on ' + quotedName + '? Mask pixels can be restored with Undo from History.',
    confirmLabel: 'Delete Mask',
    layerId,
    layerName: layer.name,
    title: 'Delete Layer Mask',
  };
}

export function layerMaskApplySummary(document: Document | null, layerId: string | null): LayerMaskApplySummary | null {
  if (!document || !layerId) {
    return null;
  }

  const layer = document.layers.find((candidate) => candidate.id === layerId);

  if (!layer?.hasMask || layer.type !== 'raster') {
    return null;
  }

  const quotedName = '"' + layer.name + '"';

  return {
    body: 'Apply the layer mask on ' + quotedName + ' to the layer pixels? This removes the editable mask, but can be undone from History.',
    confirmLabel: 'Apply Mask',
    layerId,
    layerName: layer.name,
    title: 'Apply Layer Mask',
  };
}
