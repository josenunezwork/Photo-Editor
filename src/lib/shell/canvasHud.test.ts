import { describe, expect, it } from 'vitest';

import {
  canvasHudToggleLabel,
  canvasHudToggleTooltip,
  canvasHudZoomActionLabel,
  canvasHudZoomActionTooltip,
  canvasHudZoomInputMeta,
} from './canvasHud';

describe('canvas HUD toggle labels', () => {
  it('uses active state to describe ruler toggle actions', () => {
    expect(canvasHudToggleLabel('rulers', false)).toBe('Show rulers');
    expect(canvasHudToggleLabel('rulers', true)).toBe('Hide rulers');
  });

  it('includes the ruler shortcut when available', () => {
    expect(canvasHudToggleTooltip('rulers', false, 'Cmd+R')).toBe('Show rulers (Cmd+R)');
  });

  it('explains disabled ruler and pixel-grid toggles honestly', () => {
    expect(canvasHudToggleLabel('rulers', false, false)).toBe('Open or create a document to use rulers');
    expect(canvasHudToggleTooltip('rulers', true, 'Cmd+R', false)).toBe('Open or create a document to use rulers');
    expect(canvasHudToggleLabel('pixel-grid', false, false)).toBe('Open or create a document to use pixel grid');
    expect(canvasHudToggleTooltip('pixel-grid', true, "Cmd+'", false)).toBe('Open or create a document to use pixel grid');
  });

  it('explains the pixel grid zoom threshold', () => {
    expect(canvasHudToggleTooltip('pixel-grid', false)).toBe('Show pixel grid - visible at 800% and above');
    expect(canvasHudToggleTooltip('pixel-grid', true)).toBe('Hide pixel grid - visible at 800% and above');
    expect(canvasHudToggleTooltip('pixel-grid', false, "Cmd+'")).toBe("Show pixel grid (Cmd+') - visible at 800% and above");
  });
});

describe('canvas HUD zoom metadata', () => {
  it('includes shortcuts for enabled zoom actions', () => {
    expect(canvasHudZoomActionLabel('zoom-out', true)).toBe('Zoom out');
    expect(canvasHudZoomActionTooltip('zoom-out', true, 'Cmd+-')).toBe('Zoom out (Cmd+-)');
    expect(canvasHudZoomActionTooltip('fit', true, 'Cmd+0')).toBe('Fit on screen (Cmd+0)');
    expect(canvasHudZoomActionTooltip('actual-size', true, 'Cmd+1')).toBe('Actual size (Cmd+1)');
  });

  it('explains disabled zoom actions without advertising shortcuts', () => {
    expect(canvasHudZoomActionLabel('zoom-out', false)).toBe('Open or create a document to zoom out');
    expect(canvasHudZoomActionTooltip('zoom-out', false, 'Cmd+-')).toBe('Open or create a document to zoom out');
    expect(canvasHudZoomActionLabel('zoom-in', false)).toBe('Open or create a document to zoom in');
    expect(canvasHudZoomActionTooltip('fit', false, 'Cmd+0')).toBe('Open or create a document to fit on screen');
    expect(canvasHudZoomActionTooltip('actual-size', false, 'Cmd+1')).toBe('Open or create a document to view actual size');
  });

  it('builds zoom input metadata for enabled and disabled states', () => {
    expect(canvasHudZoomInputMeta(true)).toEqual({
      ariaLabel: 'Canvas zoom percentage',
      tooltip: 'Type a zoom percentage, then press Enter',
    });
    expect(canvasHudZoomInputMeta(false)).toEqual({
      ariaLabel: 'Open or create a document to edit canvas zoom',
      tooltip: 'Open or create a document to edit zoom',
    });
  });
});
