import { describe, expect, it } from 'vitest';

import {
  clampViewportPan,
  clampZoomPercent,
  formatZoomPercent,
  isZoomPercentOutOfRange,
  nextZoomPercent,
  parseZoomPercentInput,
  parseZoomPercentRaw,
  ZOOM_PERCENT_MAX,
  ZOOM_PERCENT_MIN,
  viewportActualSizeButtonLabel,
  viewportZoomActionLabel,
  viewportZoomActionTooltip,
  viewportZoomInputMeta,
} from './viewportZoom';

describe('clampZoomPercent', () => {
  it('clamps typed percentages to the editor zoom bounds', () => {
    expect(clampZoomPercent(1)).toBe(2);
    expect(clampZoomPercent(250)).toBe(250);
    expect(clampZoomPercent(9000)).toBe(6400);
  });

  it('falls back to actual size for non-finite percentages', () => {
    expect(clampZoomPercent(Number.NaN)).toBe(100);
    expect(clampZoomPercent(Number.POSITIVE_INFINITY)).toBe(100);
  });
});

describe('formatZoomPercent', () => {
  it('formats zoom scale as a rounded percent string', () => {
    expect(formatZoomPercent(1)).toBe('100');
    expect(formatZoomPercent(1.256)).toBe('126');
  });
});

describe('parseZoomPercentRaw', () => {
  it('returns the typed percent without clamping or rounding', () => {
    expect(parseZoomPercentRaw('10000')).toBe(10000);
    expect(parseZoomPercentRaw(' 0% ')).toBe(0);
    expect(parseZoomPercentRaw('150.4')).toBe(150.4);
  });

  it('rejects blank and non-numeric text like the clamping parser', () => {
    expect(parseZoomPercentRaw('')).toBeNull();
    expect(parseZoomPercentRaw('abc')).toBeNull();
    expect(parseZoomPercentRaw('Infinity')).toBeNull();
  });
});

describe('isZoomPercentOutOfRange', () => {
  it('flags only percents the camera range cuts, not rounding', () => {
    expect([ZOOM_PERCENT_MIN, ZOOM_PERCENT_MAX]).toEqual([2, 6400]);
    expect(isZoomPercentOutOfRange(10000)).toBe(true);
    expect(isZoomPercentOutOfRange(0)).toBe(true);
    expect(isZoomPercentOutOfRange(1.5)).toBe(true);
    expect(isZoomPercentOutOfRange(2)).toBe(false);
    expect(isZoomPercentOutOfRange(6400)).toBe(false);
    expect(isZoomPercentOutOfRange(150.4)).toBe(false);
  });
});

describe('parseZoomPercentInput', () => {
  it('accepts plain percent numbers and optional percent signs', () => {
    expect(parseZoomPercentInput('200')).toBe(200);
    expect(parseZoomPercentInput('  83% ')).toBe(83);
  });

  it('rejects blank and non-numeric zoom input', () => {
    expect(parseZoomPercentInput('')).toBeNull();
    expect(parseZoomPercentInput('zoom')).toBeNull();
  });

  it('clamps parsed zoom input to editor bounds', () => {
    expect(parseZoomPercentInput('1')).toBe(2);
    expect(parseZoomPercentInput('9000')).toBe(6400);
  });
});

describe('nextZoomPercent', () => {
  it('steps zoom percentages by the editor zoom factor', () => {
    expect(nextZoomPercent(1, 'in')).toBe(120);
    expect(nextZoomPercent(1, 'out')).toBe(83);
  });

  it('clamps to the editor zoom bounds', () => {
    expect(nextZoomPercent(64, 'in')).toBe(6400);
    expect(nextZoomPercent(0.02, 'out')).toBe(2);
  });

  it('always moves at least one whole percent while there is range left', () => {
    // 2% × 1.2 rounds back to 2%, and 3% ÷ 1.2 rounds back to 3%: the keys and the
    // steppers went dead at the bottom of the range.
    expect(nextZoomPercent(0.02, 'in')).toBe(3);
    expect(nextZoomPercent(0.03, 'out')).toBe(2);
    expect(nextZoomPercent(0.024, 'in')).toBe(3);
    expect(nextZoomPercent(0.026, 'out')).toBe(2);
  });

  it('reaches both limits by repeated steps from 100%', () => {
    let down = 100;
    let up = 100;
    for (let step = 0; step < 60; step += 1) {
      down = nextZoomPercent(down / 100, 'out');
      up = nextZoomPercent(up / 100, 'in');
    }
    expect(down).toBe(2);
    expect(up).toBe(6400);
  });

  it('falls back to actual size when the current zoom is not finite', () => {
    expect(nextZoomPercent(Number.NaN, 'in')).toBe(120);
    expect(nextZoomPercent(Number.POSITIVE_INFINITY, 'out')).toBe(83);
  });
});

describe('viewport zoom control metadata', () => {
  it('uses direct action labels when a document is open', () => {
    expect(viewportZoomActionLabel('zoom-out', true)).toBe('Zoom out');
    expect(viewportZoomActionTooltip('zoom-out', true, 'Cmd+-')).toBe('Zoom out (Cmd+-)');
    expect(viewportZoomActionTooltip('fit', true, 'Cmd+0')).toBe('Fit on screen (Cmd+0)');
    expect(viewportZoomActionTooltip('actual-size', true, 'Cmd+1')).toBe('Actual size (Cmd+1)');
  });

  it('explains no-document disabled zoom actions without advertising shortcuts', () => {
    expect(viewportZoomActionLabel('zoom-out', false)).toBe('Open a document to zoom out');
    expect(viewportZoomActionTooltip('zoom-out', false, 'Cmd+-')).toBe('Open a document to zoom out');
    expect(viewportZoomActionLabel('zoom-in', false)).toBe('Open a document to zoom in');
    expect(viewportZoomActionTooltip('fit', false, 'Cmd+0')).toBe('Open a document to fit on screen');
    expect(viewportZoomActionTooltip('actual-size', false, 'Cmd+1')).toBe('Open a document to view actual size');
  });

  it('carries the Actual size button\'s visible 100% into its accessible name', () => {
    // WCAG 2.5.3 Label in Name: the control prints `100%` and nothing else, so
    // the name has to contain that string whether or not a document is open.
    expect(viewportActualSizeButtonLabel(true)).toBe('Actual size, 100%');
    expect(viewportActualSizeButtonLabel(true)).toContain('100%');
    expect(viewportActualSizeButtonLabel(false)).toBe('Open a document to view actual size, 100%');
    expect(viewportActualSizeButtonLabel(false)).toContain('100%');
  });

  it('builds input metadata for enabled and disabled zoom fields', () => {
    expect(viewportZoomInputMeta(true)).toEqual({
      ariaLabel: 'Canvas zoom percentage',
      tooltip: 'Type a zoom percentage, then press Enter',
    });
    expect(viewportZoomInputMeta(false)).toEqual({
      ariaLabel: 'Open a document to edit canvas zoom',
      tooltip: 'Open a document to edit zoom',
    });
  });
});

describe('clampViewportPan', () => {
  const canvas = { width: 800, height: 600 };

  it('keeps 64 px of a large photo on the canvas at every side', () => {
    const photo = { width: 6000, height: 4000 };
    expect(clampViewportPan({ panX: -99999, panY: -99999 }, photo, canvas, 1)).toEqual({ panX: -5936, panY: -3936 });
    expect(clampViewportPan({ panX: 99999, panY: 99999 }, photo, canvas, 1)).toEqual({ panX: 736, panY: 536 });
    expect(clampViewportPan({ panX: -1200, panY: 40 }, photo, canvas, 1)).toEqual({ panX: -1200, panY: 40 });
  });

  it('keeps all of a photo smaller than that, and still lets it cross the canvas', () => {
    const photo = { width: 1000, height: 500 };
    expect(clampViewportPan({ panX: -500, panY: 9999 }, photo, canvas, 0.02)).toEqual({ panX: 0, panY: 590 });
    expect(clampViewportPan({ panX: 780, panY: 0 }, photo, canvas, 0.02)).toEqual({ panX: 780, panY: 0 });
  });

  it('leaves the pan alone before the canvas is measured or for an unusable zoom', () => {
    const pan = { panX: 5000, panY: -5000 };
    expect(clampViewportPan(pan, { width: 100, height: 100 }, { width: 1, height: 1 }, 1)).toEqual(pan);
    expect(clampViewportPan(pan, { width: 100, height: 100 }, canvas, 0)).toEqual(pan);
    expect(clampViewportPan(pan, { width: 0, height: 100 }, canvas, 1)).toEqual(pan);
  });
});
