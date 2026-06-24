export function panelDockRestoreLabel(): string {
  return 'Show panels';
}

export function panelDockRestoreTooltip(): string {
  return 'Show Layers, Properties, History, and Color panels';
}

export type PanelDockPanelId = 'layers' | 'properties' | 'history' | 'color' | 'scopes' | 'navigator';

export interface PanelDockBadgeInput {
  activeLayerName: string | null;
  effectCount: number;
  hasDocument: boolean;
  historyRedoCount: number;
  historyUndoCount: number;
  layerCount: number;
  recentColorCount: number;
  savedColorCount: number;
}

export interface PanelDockBadgeMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

function countLabel(count: number, singular: string, plural = singular + 's'): string {
  return count.toString() + ' ' + (count === 1 ? singular : plural);
}

export function panelDockBadgeMeta(panel: PanelDockPanelId, input: PanelDockBadgeInput): PanelDockBadgeMeta {
  if (panel === 'layers') {
    if (!input.hasDocument) {
      return {
        ariaLabel: 'No document open',
        label: '0',
        tooltip: 'No document open',
      };
    }

    const label = countLabel(input.layerCount, 'layer');

    return {
      ariaLabel: label + ' in the document',
      label: input.layerCount.toString(),
      tooltip: label + ' in the document',
    };
  }

  if (panel === 'properties') {
    if (!input.activeLayerName) {
      return {
        ariaLabel: 'No active layer',
        label: '0 fx',
        tooltip: 'No active layer selected',
      };
    }

    const label = countLabel(input.effectCount, 'live effect');

    return {
      ariaLabel: label + ' on ' + input.activeLayerName,
      label: input.effectCount.toString() + ' fx',
      tooltip: label + ' on ' + input.activeLayerName,
    };
  }

  if (panel === 'history') {
    const undoLabel = countLabel(input.historyUndoCount, 'undo state');
    const redoLabel = countLabel(input.historyRedoCount, 'redo state');

    return {
      ariaLabel: undoLabel + ' and ' + redoLabel,
      label: input.historyUndoCount.toString() + '/' + input.historyRedoCount.toString(),
      tooltip: undoLabel + ' and ' + redoLabel,
    };
  }

  if (panel === 'scopes') {
    if (!input.hasDocument) {
      return {
        ariaLabel: 'No document open',
        label: '—',
        tooltip: 'Waveform, RGB parade, and vectorscope of the composite',
      };
    }

    return {
      ariaLabel: 'Live scopes for the composite',
      label: 'RGB',
      tooltip: 'Waveform, RGB parade, and vectorscope of the composite',
    };
  }

  if (panel === 'navigator') {
    if (!input.hasDocument) {
      return {
        ariaLabel: 'No document open',
        label: '—',
        tooltip: 'Minimap of the composite; click or drag to recenter the view',
      };
    }

    return {
      ariaLabel: 'Navigate the document from a minimap',
      label: 'Map',
      tooltip: 'Minimap of the composite; click or drag to recenter the view',
    };
  }

  const savedLabel = countLabel(input.savedColorCount, 'saved color');
  const recentLabel = countLabel(input.recentColorCount, 'recent color');

  return {
    ariaLabel: savedLabel + ' and ' + recentLabel,
    label: input.savedColorCount.toString(),
    tooltip: savedLabel + ' and ' + recentLabel,
  };
}
