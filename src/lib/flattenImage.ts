import { countNoun } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';

export interface FlattenImageSummary {
  body: string;
  confirmLabel: string;
  effectCount: number;
  hasSelection: boolean;
  hiddenLayerCount: number;
  maskCount: number;
  styleCount: number;
  title: string;
  totalLayerCount: number;
  visibleLayerCount: number;
}

function formatList(items: string[]): string {
  if (items.length === 0) {
    return '';
  }

  if (items.length === 1) {
    return items[0];
  }

  if (items.length === 2) {
    return items[0] + ' and ' + items[1];
  }

  return items.slice(0, -1).join(', ') + ', and ' + items[items.length - 1];
}

function layerStackLabel(count: number): string {
  return count === 0 ? 'the empty document' : countNoun(count, 'layer');
}

export function flattenImageSummary(document: Document | null): FlattenImageSummary | null {
  if (!document) {
    return null;
  }

  const visibleLayers = document.layers.filter((layer) => layer.visible);
  const totalLayerCount = document.layers.length;
  const visibleLayerCount = visibleLayers.length;
  const hiddenLayerCount = totalLayerCount - visibleLayerCount;
  const maskCount = visibleLayers.filter((layer) => layer.hasMask).length;
  const effectCount = visibleLayers.reduce((count, layer) => count + layer.effects.length, 0);
  const styleCount = visibleLayers.reduce((count, layer) => count + layer.styles.length, 0);
  const hasSelection = Boolean(document.selection?.bounds);
  const flattenedParts = [
    maskCount > 0 ? countNoun(maskCount, 'mask') : null,
    effectCount > 0 ? countNoun(effectCount, 'live effect') : null,
    styleCount > 0 ? countNoun(styleCount, 'layer style') : null,
  ].filter((part): part is string => part !== null);
  const sourceSentence = visibleLayerCount > 0
    ? 'This captures the current composite from ' +
      countNoun(visibleLayerCount, 'visible layer') +
      (flattenedParts.length > 0 ? ', including ' + formatList(flattenedParts) + ',' : '') +
      ' as pixels.'
    : 'This captures the current transparent composite as pixels.';
  const hiddenSentence = hiddenLayerCount > 0
    ? ' ' + countNoun(hiddenLayerCount, 'hidden layer') + ' will be discarded.'
    : '';
  const selectionSentence = hasSelection ? ' The active selection will be cleared.' : '';

  return {
    body:
      'Flatten ' +
      layerStackLabel(totalLayerCount) +
      ' into one Background layer? ' +
      sourceSentence +
      hiddenSentence +
      selectionSentence +
      ' This can be undone from History.',
    confirmLabel: 'Flatten Image',
    effectCount,
    hasSelection,
    hiddenLayerCount,
    maskCount,
    styleCount,
    title: 'Flatten Image',
    totalLayerCount,
    visibleLayerCount,
  };
}
