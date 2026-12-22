import { describe, expect, it } from 'vitest';

import {
  clampZoomPercent,
  formatZoomPercent,
  isZoomPercentOutOfRange,
  nextZoomPercent,
  parseZoomPercentInput,
  parseZoomPercentRaw,
  snapZoomStep,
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
  it('walks even stops, and a step out undoes a step in', () => {
    const stops = [100];
    while (stops.at(-1)! < 6400) stops.push(nextZoomPercent(stops.at(-1)! / 100, 'in'));
    expect(stops).toEqual([100, 150, 200, 300, 400, 600, 800, 1200, 1600, 2400, 3200, 4800, 6400]);
    for (let index = stops.length - 1; index > 0; index -= 1) {
      expect(nextZoomPercent(stops[index]! / 100, 'out')).toBe(stops[index - 1]);
    }
    expect(nextZoomPercent(1, 'out')).toBe(67);
  });

  it('skips a stop too close to feel, but never 100%', () => {
    expect(nextZoomPercent(0.48, 'in')).toBe(67);
    expect(nextZoomPercent(0.52, 'out')).toBe(33);
    expect(nextZoomPercent(0.98, 'in')).toBe(100);
    expect(nextZoomPercent(1.02, 'out')).toBe(100);
  });

  it('stops on 100% instead of stepping over it', () => {
    expect(nextZoomPercent(0.84, 'in')).toBe(100);
    expect(nextZoomPercent(1.15, 'out')).toBe(100);
  });

  it('clamps to the editor zoom bounds', () => {
    expect(nextZoomPercent(64, 'in')).toBe(6400);
    expect(nextZoomPercent(0.02, 'out')).toBe(2);
  });

  it('always moves at least one whole percent while there is range left', () => {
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
    expect(nextZoomPercent(Number.NaN, 'in')).toBe(150);
    expect(nextZoomPercent(Number.POSITIVE_INFINITY, 'out')).toBe(67);
  });
});

describe('snapZoomStep', () => {
  it('lands on 100% or Fit when a step would pass it, the nearer one first', () => {
    expect(snapZoomStep(0.9, 1.045)).toBe(1);
    expect(snapZoomStep(1.1, 0.95)).toBe(1);
    expect(snapZoomStep(0.5, 0.4, 0.43)).toBe(0.43);
    expect(snapZoomStep(1.2, 0.4, 0.5)).toBe(1);
    expect(snapZoomStep(0.4, 1.2, 0.5)).toBe(0.5);
  });

  it('lands on a mark when a step stops a hair short of it', () => {
    expect(snapZoomStep(0.858, 0.9968)).toBe(1);
    expect(snapZoomStep(0.858, 0.99)).toBe(0.99);
  });

  it('never holds a slow pinch on the mark', () => {
    expect(snapZoomStep(1, 1.001)).toBe(1.001);
    expect(snapZoomStep(1.001, 1.002)).toBe(1.002);
    expect(snapZoomStep(0.43, 0.4299, 0.43)).toBe(0.4299);
  });

  it('leaves other steps alone', () => {
    expect(snapZoomStep(2, 2.3, 0.4)).toBe(2.3);
    expect(snapZoomStep(0.5, 0.45, null)).toBe(0.45);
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
    expect(viewportZoomActionLabel('zoom-out', false)).toBe('Open or create a document to zoom out');
    expect(viewportZoomActionTooltip('zoom-out', false, 'Cmd+-')).toBe('Open or create a document to zoom out');
    expect(viewportZoomActionLabel('zoom-in', false)).toBe('Open or create a document to zoom in');
    expect(viewportZoomActionTooltip('fit', false, 'Cmd+0')).toBe('Open or create a document to fit on screen');
    expect(viewportZoomActionTooltip('actual-size', false, 'Cmd+1')).toBe('Open or create a document to view actual size');
  });

  it('carries the Actual size button\'s visible 100% into its accessible name', () => {
    // WCAG 2.5.3 Label in Name: the control prints `100%` and nothing else, so
    // the name has to contain that string whether or not a document is open.
    expect(viewportActualSizeButtonLabel(true)).toBe('Actual size, 100%');
    expect(viewportActualSizeButtonLabel(true)).toContain('100%');
    expect(viewportActualSizeButtonLabel(false)).toBe('Open or create a document to view actual size, 100%');
    expect(viewportActualSizeButtonLabel(false)).toContain('100%');
  });

  it('builds input metadata for enabled and disabled zoom fields', () => {
    expect(viewportZoomInputMeta(true)).toEqual({
      ariaLabel: 'Canvas zoom percentage',
      tooltip: 'Type a zoom percentage, then press Enter',
    });
    expect(viewportZoomInputMeta(false)).toEqual({
      ariaLabel: 'Open or create a document to edit canvas zoom',
      tooltip: 'Open or create a document to edit zoom',
    });
  });
});
