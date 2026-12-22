import { describe, expect, it } from 'vitest';

import {
  navigatorFitRectViewport,
  navigatorViewCopyMeta,
  navigatorViewCopyPayload,
  navigatorViewSummary,
  navigatorVisibleDocumentRect,
} from './navigator';
import { navigatorThumb, navigatorRecenterPan, navigatorViewBox, navigatorViewRect, navigatorCenterPan, navigatorNudgePan } from './navigatorPanelView';

describe('navigatorThumb', () => {
  it('fits a landscape document into the minimap, centered, preserving aspect', () => {
    const thumb = navigatorThumb(1600, 1000, 200, 150);
    expect(thumb.scale).toBeCloseTo(0.125, 5); // limited by width: 200/1600
    expect(thumb.w).toBeCloseTo(200, 5);
    expect(thumb.h).toBeCloseTo(125, 5);
    expect(thumb.x).toBeCloseTo(0, 5);
    expect(thumb.y).toBeCloseTo(12.5, 5); // (150 - 125) / 2
  });

  it('returns an empty thumb for degenerate dimensions', () => {
    expect(navigatorThumb(0, 100, 200, 150)).toEqual({ x: 0, y: 0, w: 0, h: 0, scale: 0 });
  });
});

describe('navigatorViewRect', () => {
  const thumb = navigatorThumb(1000, 1000, 100, 100); // scale 0.1, full box

  it('covers the whole thumbnail when the entire document is visible', () => {
    const rect = navigatorViewRect(thumb, 500, 500, { zoom: 0.5, panX: 0, panY: 0 });
    expect(rect).toEqual({ x: 0, y: 0, w: 100, h: 100 });
  });

  it('shows a sub-rectangle when zoomed in', () => {
    // zoom 1, pan 0: only the top-left 500×500 of the 1000×1000 doc is visible.
    const rect = navigatorViewRect(thumb, 500, 500, { zoom: 1, panX: 0, panY: 0 });
    expect(rect.x).toBeCloseTo(0, 5);
    expect(rect.w).toBeCloseTo(50, 5);
    expect(rect.h).toBeCloseTo(50, 5);
  });

  it('clamps the rectangle to the thumbnail when the view extends past the document', () => {
    const rect = navigatorViewRect(thumb, 2000, 2000, { zoom: 0.5, panX: 0, panY: 0 });
    expect(rect.x).toBeCloseTo(0, 5);
    expect(rect.w).toBeCloseTo(100, 5);
    expect(rect.h).toBeCloseTo(100, 5);
  });
});

describe('navigatorViewRect off the document', () => {
  const thumb = navigatorThumb(1000, 1000, 100, 100);

  it('keeps an empty rectangle on the thumbnail edge when the view is past the right or bottom', () => {
    // The document sits wholly off the top-left of a 500px canvas: nothing of it is visible.
    const rect = navigatorViewRect(thumb, 500, 500, { zoom: 1, panX: -3000, panY: -3000 });
    expect(rect).toEqual({ x: thumb.x + thumb.w, y: thumb.y + thumb.h, w: 0, h: 0 });
  });

  it('keeps an empty rectangle on the thumbnail edge when the view is past the left or top', () => {
    const rect = navigatorViewRect(thumb, 500, 500, { zoom: 1, panX: 3000, panY: 3000 });
    expect(rect).toEqual({ x: thumb.x, y: thumb.y, w: 0, h: 0 });
  });
});

describe('navigatorRecenterPan', () => {
  const thumb = navigatorThumb(1000, 1000, 100, 100);

  it('centers the view on the clicked document point', () => {
    const pan = navigatorRecenterPan(thumb, 50, 50, 500, 500, { zoom: 1, panX: 0, panY: 0 });
    // Click at thumb center → doc (500,500); pan so it lands at canvas center (250,250).
    expect(pan.panX).toBe(-250);
    expect(pan.panY).toBe(-250);
  });

  it('keeps the prior pan for a degenerate thumb', () => {
    const pan = navigatorRecenterPan({ x: 0, y: 0, w: 0, h: 0, scale: 0 }, 10, 10, 500, 500, { zoom: 1, panX: 7, panY: 9 });
    expect(pan).toEqual({ panX: 7, panY: 9 });
  });

  // The minimap box is a fixed 240 × 150 and the thumbnail is letterboxed inside it, so every
  // document that is not 1.6:1 leaves dead bands on two sides. A click there must read as the
  // nearest document edge rather than panning off the document and stranding the drawn rectangle
  // (which navigatorViewRect clamps) against an edge it no longer matches.
  describe('letterbox bands', () => {
    const viewport = { zoom: 1, panX: 0, panY: 0 };

    it('leaves a click inside the thumbnail exactly where it was', () => {
      // Portrait: thumb is x 82.5..157.5, full height. An interior point converts unclamped.
      const portrait = navigatorThumb(500, 1000, 240, 150);
      expect(portrait).toEqual({ x: 82.5, y: 0, w: 75, h: 150, scale: 0.15 });
      // Minimap (120, 30) → doc (250, 200) → pan (250 - 250, 250 - 200).
      expect(navigatorRecenterPan(portrait, 120, 30, 500, 500, viewport)).toEqual({ panX: 0, panY: 50 });
    });

    it('reads a click in the left or right band as the nearest document edge', () => {
      const portrait = navigatorThumb(500, 1000, 240, 150);
      // Left band: doc x clamps to 0, so the document's left edge lands at canvas center.
      expect(navigatorRecenterPan(portrait, 10, 75, 500, 500, viewport)).toEqual({ panX: 250, panY: -250 });
      // Right band: doc x clamps to 500, the document width.
      expect(navigatorRecenterPan(portrait, 235, 75, 500, 500, viewport)).toEqual({ panX: -250, panY: -250 });
    });

    it('reads a click in the top or bottom band as the nearest document edge', () => {
      // Landscape: thumb is y 37.5..112.5, full width.
      const landscape = navigatorThumb(1600, 500, 240, 150);
      expect(landscape).toEqual({ x: 0, y: 37.5, w: 240, h: 75, scale: 0.15 });
      expect(navigatorRecenterPan(landscape, 120, 5, 500, 500, viewport)).toEqual({ panX: -550, panY: 250 });
      expect(navigatorRecenterPan(landscape, 120, 145, 500, 500, viewport)).toEqual({ panX: -550, panY: -250 });
    });

    it('holds the corner of a captured drag pushed past both axes at once', () => {
      const portrait = navigatorThumb(500, 1000, 240, 150);
      expect(navigatorRecenterPan(portrait, -400, 900, 500, 500, viewport)).toEqual({ panX: 250, panY: -750 });
    });
  });
});

describe('navigatorNudgePan', () => {
  it('shifts the viewport center one small step along the arrow axis', () => {
    // zoom 1, centered on doc (250,250); step = 10% of the 500px visible span = 50px.
    const pan = navigatorNudgePan(1000, 1000, 500, 500, { zoom: 1, panX: 0, panY: 0 }, 'right', 0.1);
    expect(pan).toEqual({ panX: -50, panY: 0 });
  });

  it('takes a larger stride for the shift step', () => {
    const pan = navigatorNudgePan(1000, 1000, 500, 500, { zoom: 1, panX: 0, panY: 0 }, 'down', 0.5);
    expect(pan).toEqual({ panX: 0, panY: -250 });
  });

  it('clamps the recentered point to the document bounds', () => {
    // panX 250 → center already at doc x=0; nudging left cannot pan past the edge.
    const pan = navigatorNudgePan(1000, 1000, 500, 500, { zoom: 1, panX: 250, panY: 250 }, 'left', 0.1);
    expect(pan).toEqual({ panX: 250, panY: 250 });
  });

  it('scales the step with zoom so it feels consistent', () => {
    // zoom 2: visible span is 250 doc px, so a 10% step is 25 doc px = 50 screen px.
    const pan = navigatorNudgePan(1000, 1000, 500, 500, { zoom: 2, panX: 0, panY: 0 }, 'right', 0.1);
    expect(pan).toEqual({ panX: -50, panY: 0 });
  });

  it('keeps the prior pan for degenerate inputs', () => {
    expect(navigatorNudgePan(0, 1000, 500, 500, { zoom: 1, panX: 7, panY: 9 }, 'right', 0.1)).toEqual({ panX: 7, panY: 9 });
    expect(navigatorNudgePan(1000, 1000, 500, 500, { zoom: 0, panX: 7, panY: 9 }, 'right', 0.1)).toEqual({ panX: 7, panY: 9 });
  });
});

describe('navigatorCenterPan', () => {
  it('centers the viewport on the whole document at the current zoom', () => {
    expect(navigatorCenterPan(1000, 1000, 500, 500, { zoom: 1, panX: 999, panY: -12 })).toEqual({ panX: -250, panY: -250 });
    expect(navigatorCenterPan(1000, 1000, 500, 500, { zoom: 2, panX: 0, panY: 0 })).toEqual({ panX: -750, panY: -750 });
  });

  it('keeps the prior pan for a degenerate document', () => {
    expect(navigatorCenterPan(0, 1000, 500, 500, { zoom: 1, panX: 7, panY: 9 })).toEqual({ panX: 7, panY: 9 });
  });
});

describe('navigatorVisibleDocumentRect', () => {
  it('rounds partially visible document pixels outwards', () => {
    const rect = navigatorVisibleDocumentRect(1600, 1000, 800, 500, {
      zoom: 2,
      panX: -101.2,
      panY: -50.4,
    });

    expect(rect).toEqual({ x: 50, y: 25, w: 401, h: 251 });
  });

  it('clamps the visible span to the document bounds', () => {
    const rect = navigatorVisibleDocumentRect(1600, 1000, 800, 500, {
      zoom: 1,
      panX: 100,
      panY: -900,
    });

    expect(rect).toEqual({ x: 0, y: 900, w: 700, h: 100 });
  });

  it('returns an empty visible span for invalid inputs', () => {
    expect(navigatorVisibleDocumentRect(0, 1000, 800, 500, { zoom: 1, panX: 0, panY: 0 })).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(navigatorVisibleDocumentRect(1600, 1000, 800, 500, { zoom: 0, panX: 0, panY: 0 })).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });
});

describe('navigatorViewSummary', () => {
  it('formats zoom, document, visible span, and coordinate labels', () => {
    expect(navigatorViewSummary(1600, 1000, 800, 500, {
      zoom: 2,
      panX: -200,
      panY: -100,
    })).toEqual({
      ariaLabel: 'Navigator view at 200%, showing 400 × 250 px, 6.3% of the document, from 100, 50 to 500, 300, in a 1600 × 1000 px document',
      coverageLabel: '6.3% visible',
      coveragePercentLabel: '6.3%',
      documentLabel: '1600 × 1000 px',
      positionLabel: 'From 100, 50 to 500, 300',
      visibleLabel: '400 × 250 px',
      zoomLabel: '200%',
    });
  });

  it('explains the no-document state', () => {
    expect(navigatorViewSummary(0, 1000, 800, 500, { zoom: 1, panX: 0, panY: 0 })).toEqual({
      ariaLabel: 'Open or create a document to use Navigator view details',
      coverageLabel: 'No coverage',
      coveragePercentLabel: 'None',
      documentLabel: 'No document',
      positionLabel: 'Nothing visible',
      visibleLabel: 'Unavailable',
      zoomLabel: 'No zoom',
    });
  });

  it('formats full and tiny visible coverage', () => {
    expect(navigatorViewSummary(1000, 1000, 1000, 1000, {
      zoom: 1,
      panX: 0,
      panY: 0,
    }).coverageLabel).toBe('100% visible');
    expect(navigatorViewSummary(1000, 1000, 1, 1, {
      zoom: 2,
      panX: 0,
      panY: 0,
    }).coverageLabel).toBe('<0.1% visible');
    expect(navigatorViewSummary(1000, 1000, 1000, 1000, { zoom: 1, panX: 0, panY: 0 }).coveragePercentLabel).toBe('100%');
    expect(navigatorViewSummary(1000, 1000, 1, 1, { zoom: 2, panX: 0, panY: 0 }).coveragePercentLabel).toBe('<0.1%');
  });

  it('keeps the panel labels plain: bare size, bare percent, no "View " prefix or raw range', () => {
    const summary = navigatorViewSummary(2000, 1000, 1200, 800, { zoom: 1, panX: 0, panY: 0 });
    expect(summary.visibleLabel).toBe('1200 × 800 px');
    expect(summary.coveragePercentLabel).toBe('48%');
    expect(summary.positionLabel).toBe('From 0, 0 to 1200, 800');
    expect(summary.visibleLabel.startsWith('View ')).toBe(false);
    expect(summary.positionLabel).not.toMatch(/x \d+-\d+/);
  });
});

describe('navigator view copy helpers', () => {
  it('describes disabled and enabled copy states', () => {
    expect(navigatorViewCopyMeta(false)).toEqual({
      ariaLabel: 'Open or create a document to copy Navigator view summary',
      tooltip: 'Open or create a document to copy Navigator view summary',
    });
    expect(navigatorViewCopyMeta(true)).toEqual({
      ariaLabel: 'Copy Navigator view summary',
      tooltip: 'Copy Navigator view summary for handoff notes',
    });
  });

  it('formats a copyable view handoff block with document identity', () => {
    const payload = navigatorViewCopyPayload(1600, 1000, 800, 500, {
      zoom: 2,
      panX: -200,
      panY: -100,
    }, { documentName: 'Campaign poster.gimpshop' });

    expect(payload.successMessage).toBe('Copied Navigator view summary.');
    expect(payload.text).toBe([
      'Navigator view summary',
      'Document: Campaign poster.gimpshop',
      'Document size: 1600 × 1000 px',
      'Canvas viewport: 800 × 500 px',
      'Zoom: 200%',
      'Visible document: 400 × 250 px',
      'Visible coverage: 6.3% visible',
      'Visible range: x 100-500, y 50-300',
      'Visible origin: x 100, y 50',
      'Viewport pan: x -200, y -100',
    ].join('\n'));
  });

  it('keeps invalid document summaries explicit', () => {
    expect(navigatorViewCopyPayload(0, 1000, 800, 500, { zoom: 1, panX: 0, panY: 0 }).text).toBe([
      'Navigator view summary',
      'Document size: No document',
      'Canvas viewport: 800 × 500 px',
      'Zoom: No zoom',
      'Visible document: unavailable',
      'Visible coverage: No coverage',
      'Visible range: No visible document range',
      'Visible origin: x 0, y 0',
      'Viewport pan: x 0, y 0',
    ].join('\n'));
  });
});

describe('navigatorFitRectViewport', () => {
  it('fits a target rectangle with the default margin and centers it', () => {
    const viewport = navigatorFitRectViewport({ x: 400, y: 200, w: 200, h: 100 }, 1600, 1000, 800, 500);

    expect(viewport).toEqual({ zoom: 3.68, panX: -1440, panY: -670 });
  });

  it('clamps targets that extend outside the document before fitting', () => {
    const viewport = navigatorFitRectViewport({ x: -100, y: 900, w: 300, h: 300 }, 1600, 1000, 800, 500, 0);

    expect(viewport).toEqual({ zoom: 4, panX: 0, panY: -3550 });
  });

  it('returns null for invalid or fully off-document targets', () => {
    expect(navigatorFitRectViewport({ x: 0, y: 0, w: 0, h: 20 }, 1600, 1000, 800, 500)).toBeNull();
    expect(navigatorFitRectViewport({ x: 1700, y: 0, w: 10, h: 10 }, 1600, 1000, 800, 500)).toBeNull();
  });

  it('clamps tiny target zoom to the editor maximum', () => {
    const viewport = navigatorFitRectViewport({ x: 10, y: 10, w: 1, h: 1 }, 1600, 1000, 800, 500);

    expect(viewport?.zoom).toBe(64);
  });
});

describe('navigatorViewBox', () => {
  const thumb = navigatorThumb(4000, 2500, 240, 150);

  it('keeps a far-in view big enough to grab, about the same center and inside the map', () => {
    const at = (panX: number, panY: number) => navigatorViewBox(thumb, 800, 600, { zoom: 32, panX, panY });
    // Centered on document point (2000, 1250), the middle of the map.
    expect(at(400 - 2000 * 32, 300 - 1250 * 32)).toEqual({ x: 115, y: 70, w: 10, h: 10 });
    expect(at(0, 0)).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });

  it('leaves a box that is big enough exactly as it is', () => {
    const view = { zoom: 0.5, panX: -200, panY: -100 };
    expect(navigatorViewBox(thumb, 800, 600, view)).toEqual(navigatorViewRect(thumb, 800, 600, view));
  });
});
