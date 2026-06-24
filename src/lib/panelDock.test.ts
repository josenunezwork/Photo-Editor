import { describe, expect, it } from 'vitest';

import { panelDockBadgeMeta, panelDockRestoreLabel, panelDockRestoreTooltip, type PanelDockBadgeInput } from './panelDock';

describe('panel dock restore copy', () => {
  it('labels the hidden-panel restore action clearly', () => {
    expect(panelDockRestoreLabel()).toBe('Show panels');
    expect(panelDockRestoreTooltip()).toBe('Show Layers, Properties, History, and Color panels');
  });
});

describe('panelDockBadgeMeta', () => {
  const baseInput: PanelDockBadgeInput = {
    activeLayerName: 'Retouch',
    effectCount: 2,
    hasDocument: true,
    historyRedoCount: 1,
    historyUndoCount: 3,
    layerCount: 5,
    recentColorCount: 4,
    savedColorCount: 8,
  };

  it('summarizes layer count and no-document state', () => {
    expect(panelDockBadgeMeta('layers', baseInput)).toEqual({
      ariaLabel: '5 layers in the document',
      label: '5',
      tooltip: '5 layers in the document',
    });
    expect(panelDockBadgeMeta('layers', { ...baseInput, hasDocument: false, layerCount: 0 })).toEqual({
      ariaLabel: 'No document open',
      label: '0',
      tooltip: 'No document open',
    });
  });

  it('summarizes the active layer effect stack', () => {
    expect(panelDockBadgeMeta('properties', baseInput)).toEqual({
      ariaLabel: '2 live effects on Retouch',
      label: '2 fx',
      tooltip: '2 live effects on Retouch',
    });
    expect(panelDockBadgeMeta('properties', { ...baseInput, activeLayerName: null, effectCount: 0 })).toEqual({
      ariaLabel: 'No active layer',
      label: '0 fx',
      tooltip: 'No active layer selected',
    });
  });

  it('summarizes history and color panel counts', () => {
    expect(panelDockBadgeMeta('history', baseInput)).toEqual({
      ariaLabel: '3 undo states and 1 redo state',
      label: '3/1',
      tooltip: '3 undo states and 1 redo state',
    });
    expect(panelDockBadgeMeta('color', baseInput)).toEqual({
      ariaLabel: '8 saved colors and 4 recent colors',
      label: '8',
      tooltip: '8 saved colors and 4 recent colors',
    });
  });

  it('summarizes the scopes panel availability', () => {
    expect(panelDockBadgeMeta('scopes', baseInput)).toEqual({
      ariaLabel: 'Live scopes for the composite',
      label: 'RGB',
      tooltip: 'Waveform, RGB parade, and vectorscope of the composite',
    });
    expect(panelDockBadgeMeta('scopes', { ...baseInput, hasDocument: false })).toEqual({
      ariaLabel: 'No document open',
      label: '—',
      tooltip: 'Waveform, RGB parade, and vectorscope of the composite',
    });
  });

  it('summarizes the navigator panel availability', () => {
    expect(panelDockBadgeMeta('navigator', baseInput)).toEqual({
      ariaLabel: 'Navigate the document from a minimap',
      label: 'Map',
      tooltip: 'Minimap of the composite; click or drag to recenter the view',
    });
    expect(panelDockBadgeMeta('navigator', { ...baseInput, hasDocument: false })).toEqual({
      ariaLabel: 'No document open',
      label: '—',
      tooltip: 'Minimap of the composite; click or drag to recenter the view',
    });
  });
});
